-- Cellblock database, migration 26: gear as single items, in five slots.
-- Until now a weapon or armor was a count in the inventory, the same for everyone who bought it. From here on
-- every piece of gear is its own row in public.gear, with its own rarity and stats, so the dungeons can drop
-- a better or worse version of the same item. Food, bait, rods, axes and the rest stay counted in the inventory.
--
-- Slots: weapon, armor, head, feet and trinket. A slot is named after the kind of item that goes in it.
-- Shop gear is common and has exactly the item's stats. Players can carry 30 pieces of gear, worn ones included.
-- Gear is traded on the market like everything else; while it's listed it stays with the seller.

alter table public.items drop constraint items_kind_check;
alter table public.items add constraint items_kind_check
  check (kind in ('weapon', 'armor', 'head', 'feet', 'trinket', 'food', 'medical', 'rod', 'bait', 'tool', 'bag', 'axe'));

insert into public.items (id, name, description, kind, price, min_level, strength, defense, speed, sort) values
  ('bandana', 'Bandana', 'Keeps the sweat out of your eyes.', 'head', 150, 1, 0, 2, 0, 50),
  ('hard-hat', 'Hard hat', 'Off a building site. Nobody missed it.', 'head', 1200, 5, 0, 6, 0, 51),
  ('riot-helmet', 'Riot helmet', 'Visor down, chin strap tight.', 'head', 8000, 11, 0, 14, 0, 52),
  ('sneakers', 'Sneakers', 'Light on your feet.', 'feet', 250, 2, 0, 0, 3, 53),
  ('steel-toes', 'Steel-toe boots', 'They hurt the other guy more.', 'feet', 1500, 6, 2, 3, 2, 54),
  ('combat-boots', 'Combat boots', 'Laced up to the shin.', 'feet', 10000, 12, 3, 6, 6, 55),
  ('lucky-dice', 'Lucky dice', 'A pair of fuzzy dice for your belt.', 'trinket', 500, 3, 1, 0, 2, 56),
  ('gold-chain', 'Gold chain', 'Heavy enough to swing.', 'trinket', 4000, 8, 5, 0, 3, 57),
  ('saints-medal', 'Saint''s medal', 'Someone is watching over you.', 'trinket', 20000, 15, 6, 6, 6, 58);

create table public.gear (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.players (id) on delete cascade,
  item_id text not null references public.items (id),
  rarity int not null default 0 check (rarity between 0 and 4), -- common, uncommon, rare, epic, legendary
  strength int not null,
  defense int not null,
  speed int not null,
  slot text check (slot in ('weapon', 'armor', 'head', 'feet', 'trinket')), -- null while it's in the bag
  locked boolean not null default false, -- a locked piece can't be listed or thrown away
  source text not null check (source in ('shop', 'dungeon')),
  created_at timestamptz not null default now()
);
create index gear_owner_idx on public.gear (owner_id);
create unique index gear_slot_idx on public.gear (owner_id, slot) where slot is not null;

alter table public.listings add column gear_id bigint unique references public.gear (id) on delete cascade;

alter table public.gear enable row level security;
-- Your own gear, what other players are wearing, and gear on the market.
create policy "gear is visible to its owner, when worn and when listed" on public.gear
  for select to authenticated
  using (owner_id = auth.uid() or slot is not null or exists (select 1 from public.listings l where l.gear_id = gear.id));

-- ---------- moving the old weapons and armor over ----------

insert into public.gear (owner_id, item_id, strength, defense, speed, slot, source)
select inv.player_id, i.id, i.strength, i.defense, i.speed,
  case when p.weapon_id = i.id or p.armor_id = i.id then i.kind end, 'shop'
from public.inventory inv
join public.items i on i.id = inv.item_id
join public.players p on p.id = inv.player_id
where i.kind in ('weapon', 'armor') and inv.qty > 0;

do $$
declare l public.listings; i public.items; gid bigint;
begin
  for l in select ls.* from public.listings ls join public.items it on it.id = ls.item_id where it.kind in ('weapon', 'armor') loop
    select * into i from public.items where id = l.item_id;
    insert into public.gear (owner_id, item_id, strength, defense, speed, source)
      values (l.seller_id, i.id, i.strength, i.defense, i.speed, 'shop') returning id into gid;
    update public.listings set gear_id = gid where id = l.id;
  end loop;
end $$;

delete from public.inventory inv using public.items i where i.id = inv.item_id and i.kind in ('weapon', 'armor');

alter table public.players drop column weapon_id, drop column armor_id;

-- ---------- helpers ----------

create function private.is_gear(kind text) returns boolean
language sql immutable set search_path = '' as $$
  select kind in ('weapon', 'armor', 'head', 'feet', 'trinket');
$$;

create function private.gear_cap() returns int
language sql immutable set search_path = '' as $$ select 30 $$;

create function private.check_gear_room(pid uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select count(*) from public.gear g where g.owner_id = pid) >= private.gear_cap() then
    raise exception 'Your gear bag is full (% pieces). Sell or throw something away first', private.gear_cap();
  end if;
end $$;

-- A new piece of gear for a player. Common gear has the item's stats; each rarity above that multiplies them
-- (x1.2, x1.45, x1.75, x2.1) with a roll of 10% either way, and always beats common by at least 1.
create function private.give_gear(pid uuid, item_id text, rarity int, source text) returns public.gear
language plpgsql security definer set search_path = '' as $$
declare
  i public.items;
  mult numeric;
  g public.gear;
begin
  select * into i from public.items where id = give_gear.item_id;
  if not found or not private.is_gear(i.kind) then raise exception '% isn''t gear', give_gear.item_id; end if;
  perform private.check_gear_room(pid);
  mult := (array[1.0, 1.2, 1.45, 1.75, 2.1])[rarity + 1];
  insert into public.gear (owner_id, item_id, rarity, strength, defense, speed, source)
  values (pid, i.id, rarity,
    private.roll_stat(i.strength, mult, rarity), private.roll_stat(i.defense, mult, rarity), private.roll_stat(i.speed, mult, rarity),
    source)
  returning * into g;
  return g;
end $$;

create function private.roll_stat(base int, mult numeric, rarity int) returns int
language sql volatile set search_path = '' as $$
  select case when base = 0 or rarity = 0 then base
    else greatest(base + 1, round(base * mult * (0.9 + random() * 0.2))::int) end;
$$;

-- A player's stats with the gear they're wearing added.
create or replace function private.effective(p public.players) returns public.players
language plpgsql stable security definer set search_path = '' as $$
declare worn record;
begin
  select coalesce(sum(g.strength), 0) as strength, coalesce(sum(g.defense), 0) as defense, coalesce(sum(g.speed), 0) as speed
    into worn from public.gear g where g.owner_id = p.id and g.slot is not null;
  p.strength := p.strength + worn.strength;
  p.defense := p.defense + worn.defense;
  p.speed := p.speed + worn.speed;
  return p;
end $$;

create function private.worn_name(pid uuid, slot text) returns text
language sql stable security definer set search_path = '' as $$
  select i.name from public.gear g join public.items i on i.id = g.item_id where g.owner_id = pid and g.slot = worn_name.slot;
$$;

-- ---------- the store ----------

-- Gear is bought one piece at a time and goes into the gear bag. Rods, backpacks and axes stay one of each.
create or replace function public.buy_item(item_id text, qty int) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
  owned int;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if qty is null or qty < 1 then raise exception 'Buy at least one'; end if;
  if p.level < i.min_level then raise exception 'You need level % for this', i.min_level; end if;
  if private.is_gear(i.kind) and qty > 1 then raise exception 'Buy gear one piece at a time'; end if;
  if i.kind in ('rod', 'bag', 'axe') then
    select coalesce(sum(inv.qty), 0) into owned from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id;
    if owned > 0 or qty > 1 then raise exception 'You can only own one %', i.name; end if;
  end if;
  if i.kind = 'food' then perform private.check_food_room(p.id, qty); end if;
  if p.cash < i.price::bigint * qty then raise exception 'You need % for this', '$' || (i.price::bigint * qty); end if;

  update public.players set cash = cash - i.price::bigint * qty where id = p.id;
  if private.is_gear(i.kind) then
    perform private.give_gear(p.id, i.id, 0, 'shop');
  else
    insert into public.inventory (player_id, item_id, qty) values (p.id, i.id, qty)
      on conflict on constraint inventory_pkey do update set qty = public.inventory.qty + excluded.qty;
  end if;
  perform private.log(p.id, format('Bought %s× %s for $%s.', qty, i.name, i.price::bigint * qty));
  return json_build_object('message', format('Bought %s× %s.', qty, i.name));
end $$;

-- Only fishing rods are equipped from the inventory now; gear has equip_gear.
create or replace function public.equip_item(item_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if i.kind <> 'rod' then raise exception '% can''t be equipped', i.name; end if;
  if not exists (select 1 from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id and inv.qty > 0) then
    raise exception 'You don''t own %', i.name;
  end if;
  update public.players set rod_id = case when rod_id = i.id then null else i.id end where id = p.id returning * into p;
  return json_build_object('message', case when p.rod_id is null then format('Put away %s.', i.name) else format('Equipped %s.', i.name) end);
end $$;

-- ---------- your gear ----------

create function private.my_gear(gear_id bigint, pid uuid) returns public.gear
language plpgsql security definer set search_path = '' as $$
declare g public.gear;
begin
  select * into g from public.gear where id = gear_id and owner_id = pid for update;
  if not found then raise exception 'That gear isn''t yours'; end if;
  return g;
end $$;

-- Puts a piece on, swapping out whatever was in its slot, or takes it off when it's already on.
create function public.equip_gear(gear_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gear := private.my_gear(gear_id, p.id);
  i public.items;
begin
  select * into i from public.items where id = g.item_id;
  if g.slot is not null then
    update public.gear set slot = null where id = g.id;
    return json_build_object('message', format('Took off %s.', i.name));
  end if;
  if exists (select 1 from public.listings l where l.gear_id = g.id) then raise exception 'Cancel the listing for % first', i.name; end if;
  if p.level < i.min_level then raise exception 'You need level % for %', i.min_level, i.name; end if;
  update public.gear set slot = null where owner_id = p.id and slot = i.kind;
  update public.gear set slot = i.kind where id = g.id;
  return json_build_object('message', format('Equipped %s.', i.name));
end $$;

create function public.lock_gear(gear_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gear := private.my_gear(gear_id, p.id);
begin
  update public.gear set locked = not locked where id = g.id returning * into g;
  return json_build_object('message', case when g.locked then 'Locked. It can''t be sold or thrown away.' else 'Unlocked.' end);
end $$;

create function public.discard_gear(gear_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gear := private.my_gear(gear_id, p.id);
  i public.items;
begin
  select * into i from public.items where id = g.item_id;
  if g.locked then raise exception 'Unlock % first', i.name; end if;
  if g.slot is not null then raise exception 'Take off % first', i.name; end if;
  if exists (select 1 from public.listings l where l.gear_id = g.id) then raise exception 'Cancel the listing for % first', i.name; end if;
  delete from public.gear where id = g.id;
  return json_build_object('message', format('Threw away %s.', i.name));
end $$;

-- ---------- the market ----------

create or replace function public.list_item(item_id text, price bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if private.is_gear(i.kind) then raise exception 'Sell gear from your gear bag'; end if;
  if price is null or price < 1 or price > 100000000 then raise exception 'Price must be between $1 and $100,000,000'; end if;
  if p.rod_id = i.id then raise exception 'Take off % before selling it', i.name; end if;
  if i.kind = 'bag' and private.food_held(p.id) > 3 then
    raise exception 'Your pockets only hold 3 food. Eat or sell some before selling your %', i.name;
  end if;
  update public.inventory inv set qty = qty - 1 where inv.player_id = p.id and inv.item_id = i.id and inv.qty > 0;
  if not found then raise exception 'You don''t have any %', i.name; end if;
  delete from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id and inv.qty = 0;
  insert into public.listings (seller_id, item_id, price) values (p.id, i.id, price);
  return json_build_object('message', format('Listed %s for $%s.', i.name, price));
end $$;

-- Listed gear stays in the seller's bag (and counts towards it) until it sells or the listing is cancelled.
create function public.list_gear(gear_id bigint, price bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gear := private.my_gear(gear_id, p.id);
  i public.items;
begin
  select * into i from public.items where id = g.item_id;
  if price is null or price < 1 or price > 100000000 then raise exception 'Price must be between $1 and $100,000,000'; end if;
  if g.slot is not null then raise exception 'Take off % before selling it', i.name; end if;
  if g.locked then raise exception 'Unlock % before selling it', i.name; end if;
  if exists (select 1 from public.listings l where l.gear_id = g.id) then raise exception '% is already listed', i.name; end if;
  insert into public.listings (seller_id, item_id, gear_id, price) values (p.id, i.id, g.id, price);
  return json_build_object('message', format('Listed %s for $%s.', i.name, price));
end $$;

create or replace function public.cancel_listing(listing_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  l public.listings;
begin
  delete from public.listings where id = listing_id and seller_id = p.id returning * into l;
  if not found then raise exception 'That listing isn''t yours or is already gone'; end if;
  if l.gear_id is null then
    insert into public.inventory (player_id, item_id, qty) values (p.id, l.item_id, 1)
      on conflict on constraint inventory_pkey do update set qty = public.inventory.qty + 1;
  end if;
  return json_build_object('message', 'Listing cancelled. The item is back in your inventory.');
end $$;

-- The buyer pays the price; the seller gets 95% and the house keeps 5%. Gear needs room in the buyer's bag;
-- the level only matters for wearing it.
create or replace function public.buy_listing(listing_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  l public.listings;
  i public.items;
  owned int;
  proceeds bigint;
begin
  select * into l from public.listings where id = listing_id for update;
  if not found then raise exception 'That listing is already gone'; end if;
  if l.seller_id = p.id then raise exception 'That''s your own listing'; end if;
  select * into i from public.items where id = l.item_id;
  if l.gear_id is null then
    if p.level < i.min_level then raise exception 'You need level % for %', i.min_level, i.name; end if;
    if i.kind in ('rod', 'bag', 'axe') then
      select coalesce(sum(inv.qty), 0) into owned from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id;
      if owned > 0 then raise exception 'You can only own one %', i.name; end if;
    end if;
    if i.kind = 'food' then perform private.check_food_room(p.id, 1); end if;
  else
    perform private.check_gear_room(p.id);
  end if;
  if p.cash < l.price then raise exception 'You need % for this', '$' || l.price; end if;

  proceeds := l.price * 95 / 100;
  delete from public.listings where id = l.id;
  update public.players set cash = cash - l.price where id = p.id;
  update public.players set cash = cash + proceeds where id = l.seller_id;
  if l.gear_id is null then
    insert into public.inventory (player_id, item_id, qty) values (p.id, i.id, 1)
      on conflict on constraint inventory_pkey do update set qty = public.inventory.qty + 1;
  else
    update public.gear set owner_id = p.id, locked = false where id = l.gear_id;
  end if;
  perform private.log(p.id, format('Bought %s on the market for $%s.', i.name, l.price));
  perform private.log(l.seller_id, format('Sold %s on the market for $%s (you got $%s after the 5%% cut).', i.name, l.price, proceeds));
  return json_build_object('message', format('Bought %s for $%s.', i.name, l.price));
end $$;

-- ---------- the clan bot ----------

-- The same profile as migration 20, with the gear read from public.gear: one name per slot.
create or replace function public.bot_profile(discord_id text) returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'name', p.name,
    'discord_id', p.discord_id,
    'avatar_url', p.avatar_url,
    'level', p.level,
    'xp', p.xp,
    'xp_next', p.level * 100,
    'cash', p.cash,
    'hp', p.hp, 'max_hp', p.max_hp,
    'energy', p.energy, 'max_energy', p.max_energy,
    'strength', p.strength, 'defense', p.defense, 'speed', p.speed,
    'weapon', private.worn_name(p.id, 'weapon'), 'armor', private.worn_name(p.id, 'armor'),
    'head', private.worn_name(p.id, 'head'), 'feet', private.worn_name(p.id, 'feet'), 'trinket', private.worn_name(p.id, 'trinket'),
    'rod', r.name,
    'job', j.name,
    'job_rank', case when j.id is null then null
      else (array['Trainee', 'Worker', 'Senior', 'Manager'])[private.job_rank(p.job_shifts) + 1] end,
    'job_shifts', p.job_shifts,
    'gang', g.name, 'gang_tag', g.tag,
    'jail_until', case when p.solitary_until > now() then p.solitary_until end,
    'hospital_until', case when p.infirmary_until > now() then p.infirmary_until end,
    'records', (select count(*) from public.fish_records fr where fr.player_id = p.id),
    'houses', coalesce((select json_agg(json_build_object('address', pl.address, 'kind', pr.name, 'home', h.id = p.home_id) order by pl.sort)
      from public.holdings h join public.plots pl on pl.id = h.plot_id join public.properties pr on pr.id = pl.property_id
      where h.player_id = p.id), '[]'::json),
    'joined', p.created_at)
  from public.players p
  left join public.items r on r.id = p.rod_id
  left join public.jobs j on j.id = p.job_id
  left join public.gangs g on g.id = p.gang_id
  where p.discord_id = bot_profile.discord_id;
$$;

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.equip_gear(bigint), public.lock_gear(bigint), public.discard_gear(bigint),
  public.list_gear(bigint, bigint) from public, anon;
grant execute on function public.equip_gear(bigint), public.lock_gear(bigint), public.discard_gear(bigint),
  public.list_gear(bigint, bigint) to authenticated;
