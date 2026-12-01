-- Cellblock database, migration 7: fishing (rods, bait, fish tank), roulette, and Discord IDs for a future bot merger.

-- ---------- Discord IDs ----------

-- The Discord user id, so this game's players can later be matched to the clan bot's users.
alter table public.players add column discord_id text;
create unique index players_discord_idx on public.players (discord_id);
update public.players p set discord_id = u.raw_user_meta_data ->> 'provider_id'
  from auth.users u where u.id = p.id;

create or replace function private.create_player() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.players (id, name, avatar_url, discord_id)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data -> 'custom_claims' ->> 'global_name',
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      'Inmate'
    ),
    new.raw_user_meta_data ->> 'avatar_url',
    new.raw_user_meta_data ->> 'provider_id'
  );
  return new;
end $$;

-- ---------- rods and bait in the commissary ----------

alter table public.items drop constraint items_kind_check;
alter table public.items add constraint items_kind_check check (kind in ('weapon', 'armor', 'food', 'medical', 'rod', 'bait'));
-- Luck (percent) improves the chance of a bite and of rarer fish.
alter table public.items add column luck int not null default 0;
alter table public.players add column rod_id text references public.items (id);

insert into public.items (id, name, description, kind, price, min_level, luck, sort) values
  ('stick-rod', 'Stick and string', 'A broom handle and dental floss. It works, mostly.', 'rod', 100, 1, 0, 20),
  ('bamboo-rod', 'Bamboo rod', 'Pulled out of the chapel garden.', 'rod', 1200, 3, 10, 21),
  ('carbon-rod', 'Smuggled carbon rod', 'Came in through visiting hours in three pieces.', 'rod', 8000, 7, 25, 22),
  ('trophy-rod', 'Warden''s trophy rod', 'Taken off the wall of the warden''s office.', 'rod', 40000, 12, 50, 23),
  ('bread', 'Bread crumbs', 'Saved from breakfast. One per cast.', 'bait', 5, 1, 0, 30),
  ('worms', 'Worms', 'Dug up behind the gym. Better bites. One per cast.', 'bait', 20, 1, 15, 31),
  ('glow-lure', 'Glowing lure', 'Made from a broken watch face. Rare fish love it. One per cast.', 'bait', 120, 5, 40, 32);

-- ---------- fish ----------

create table public.fish (
  id text primary key,
  name text not null,
  rarity int not null, -- 0 common, 1 uncommon, 2 rare, 3 legendary
  base_value int not null,
  min_kg numeric not null,
  max_kg numeric not null,
  spawn_weight numeric not null,
  sort int not null
);
insert into public.fish values
  ('minnow', 'Sewer minnow', 0, 15, 0.05, 0.2, 40, 1),
  ('carp', 'Drain carp', 0, 40, 0.5, 2, 25, 2),
  ('catfish', 'Muddy catfish', 0, 70, 1, 4, 15, 3),
  ('bass', 'Yard bass', 1, 150, 0.8, 3, 9, 4),
  ('pike', 'Rusty pike', 1, 260, 2, 6, 5, 5),
  ('koi', 'Golden koi', 2, 350, 1, 3, 3, 6),
  ('eel', 'Ghost eel', 2, 600, 2, 5, 1.6, 7),
  ('turtle', 'The Old Warden', 3, 2500, 20, 60, 0.3, 8),
  ('trout', 'Diamond trout', 3, 5000, 1, 2, 0.1, 9);

create table public.catches (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players (id) on delete cascade,
  fish_id text not null references public.fish (id),
  kg numeric not null,
  value bigint not null,
  caught_at timestamptz not null default now()
);
create index catches_player_idx on public.catches (player_id);
create index catches_fish_kg_idx on public.catches (fish_id, kg desc);

-- Record catches stay on the board after the fish are sold.
create table public.fish_records (
  fish_id text primary key references public.fish (id),
  player_id uuid not null references public.players (id) on delete cascade,
  kg numeric not null,
  caught_at timestamptz not null default now()
);

alter table public.fish enable row level security;
alter table public.catches enable row level security;
alter table public.fish_records enable row level security;
create policy "fish are visible to signed-in users" on public.fish for select to authenticated using (true);
create policy "players see their own catches" on public.catches for select to authenticated using (player_id = (select auth.uid()));
create policy "records are visible to signed-in users" on public.fish_records for select to authenticated using (true);

-- ---------- fishing ----------

-- Costs 10 energy and one bait (the best you own). Rod and bait luck raise the bite chance and favor rarer fish.
create function public.go_fishing() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  rod public.items;
  bait public.items;
  luck int;
  f public.fish;
  kg numeric;
  value bigint;
  record_kg numeric;
begin
  perform private.require_free(p);
  if p.rod_id is null then raise exception 'Equip a fishing rod first (the commissary sells them)'; end if;
  if p.energy < 10 then raise exception 'Not enough energy (fishing costs 10)'; end if;
  select * into rod from public.items where id = p.rod_id;
  select i.* into bait from public.inventory inv join public.items i on i.id = inv.item_id
    where inv.player_id = p.id and inv.qty > 0 and i.kind = 'bait' order by i.luck desc limit 1;
  if not found then raise exception 'You''re out of bait (the commissary sells it)'; end if;

  update public.inventory inv set qty = qty - 1 where inv.player_id = p.id and inv.item_id = bait.id;
  update public.players set energy = energy - 10 where id = p.id;
  luck := rod.luck + bait.luck;

  if random() >= least(0.85, 0.55 + luck / 200.0) then
    return json_build_object('caught', false, 'bait', bait.name, 'message', format('Nothing bit. You lost your %s.', lower(bait.name)));
  end if;

  -- Weighted pick: luck multiplies the odds of rarer fish.
  select fx.* into f from (
    select fi.*, sum(fi.spawn_weight * (1 + luck / 100.0 * fi.rarity)) over (order by fi.sort) as upto,
      sum(fi.spawn_weight * (1 + luck / 100.0 * fi.rarity)) over () as total
    from public.fish fi
  ) fx, (select random() as r) roll
  where fx.upto >= roll.r * fx.total
  order by fx.sort limit 1;

  kg := round((f.min_kg + random() * (f.max_kg - f.min_kg))::numeric, 2);
  value := round(f.base_value * (0.5 + (kg - f.min_kg) / (f.max_kg - f.min_kg)));
  insert into public.catches (player_id, fish_id, kg, value) values (p.id, f.id, kg, value);
  perform private.add_xp(p.id, 5 + f.rarity * 15);

  select r.kg into record_kg from public.fish_records r where r.fish_id = f.id for update;
  if record_kg is null or kg > record_kg then
    insert into public.fish_records (fish_id, player_id, kg) values (f.id, p.id, kg)
      on conflict (fish_id) do update set player_id = excluded.player_id, kg = excluded.kg, caught_at = now();
    perform private.log(p.id, format('New record: a %s kg %s!', kg, f.name));
  end if;
  if f.rarity >= 2 then perform private.log(p.id, format('You caught a %s (%s kg).', f.name, kg)); end if;

  return json_build_object('caught', true, 'fish', f.name, 'rarity', f.rarity, 'kg', kg, 'value', value,
    'record', record_kg is null or kg > record_kg, 'bait', bait.name,
    'message', format('You caught a %s! %s kg, worth $%s.', f.name, kg, value));
end $$;

-- Sells every fish in your tank, or only one kind when fish_id is given.
create function public.sell_fish(fish_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  total bigint;
  n int;
begin
  with sold as (
    delete from public.catches c where c.player_id = p.id and (sell_fish.fish_id is null or c.fish_id = sell_fish.fish_id)
    returning c.value
  )
  select coalesce(sum(value), 0), count(*) into total, n from sold;
  if n = 0 then raise exception 'No fish to sell'; end if;
  update public.players set cash = cash + total where id = p.id;
  perform private.log(p.id, format('Sold %s fish for $%s.', n, total));
  return json_build_object('message', format('Sold %s fish for $%s.', n, total));
end $$;

-- ---------- rods work like gear: buy one, equip it, sell it on the market when it's off ----------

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
  if i.kind in ('weapon', 'armor', 'rod') then
    select coalesce(sum(inv.qty), 0) into owned from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id;
    if owned > 0 or qty > 1 then raise exception 'You can only own one %', i.name; end if;
  end if;
  if p.cash < i.price::bigint * qty then raise exception 'You need % for this', '$' || (i.price::bigint * qty); end if;

  update public.players set cash = cash - i.price::bigint * qty where id = p.id;
  insert into public.inventory (player_id, item_id, qty) values (p.id, i.id, qty)
    on conflict on constraint inventory_pkey do update set qty = public.inventory.qty + excluded.qty;
  perform private.log(p.id, format('Bought %s× %s for $%s.', qty, i.name, i.price::bigint * qty));
  return json_build_object('message', format('Bought %s× %s.', qty, i.name));
end $$;

create or replace function public.equip_item(item_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if i.kind not in ('weapon', 'armor', 'rod') then raise exception '% can''t be equipped', i.name; end if;
  if not exists (select 1 from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id and inv.qty > 0) then
    raise exception 'You don''t own %', i.name;
  end if;
  if i.kind = 'weapon' then
    update public.players set weapon_id = case when weapon_id = i.id then null else i.id end where id = p.id returning * into p;
    return json_build_object('message', case when p.weapon_id is null then format('Put away %s.', i.name) else format('Equipped %s.', i.name) end);
  elsif i.kind = 'rod' then
    update public.players set rod_id = case when rod_id = i.id then null else i.id end where id = p.id returning * into p;
    return json_build_object('message', case when p.rod_id is null then format('Put away %s.', i.name) else format('Equipped %s.', i.name) end);
  end if;
  update public.players set armor_id = case when armor_id = i.id then null else i.id end where id = p.id returning * into p;
  return json_build_object('message', case when p.armor_id is null then format('Took off %s.', i.name) else format('Equipped %s.', i.name) end);
end $$;

create or replace function public.list_item(item_id text, price bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if price is null or price < 1 or price > 100000000 then raise exception 'Price must be between $1 and $100,000,000'; end if;
  if p.weapon_id = i.id or p.armor_id = i.id or p.rod_id = i.id then raise exception 'Take off % before selling it', i.name; end if;
  update public.inventory inv set qty = qty - 1 where inv.player_id = p.id and inv.item_id = i.id and inv.qty > 0;
  if not found then raise exception 'You don''t have any %', i.name; end if;
  delete from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id and inv.qty = 0;
  insert into public.listings (seller_id, item_id, price) values (p.id, i.id, price);
  return json_build_object('message', format('Listed %s for $%s.', i.name, price));
end $$;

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
  if p.level < i.min_level then raise exception 'You need level % for %', i.min_level, i.name; end if;
  if i.kind in ('weapon', 'armor', 'rod') then
    select coalesce(sum(inv.qty), 0) into owned from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id;
    if owned > 0 then raise exception 'You can only own one %', i.name; end if;
  end if;
  if p.cash < l.price then raise exception 'You need % for this', '$' || l.price; end if;

  proceeds := l.price * 95 / 100;
  delete from public.listings where id = l.id;
  update public.players set cash = cash - l.price where id = p.id;
  update public.players set cash = cash + proceeds where id = l.seller_id;
  insert into public.inventory (player_id, item_id, qty) values (p.id, i.id, 1)
    on conflict on constraint inventory_pkey do update set qty = public.inventory.qty + 1;
  perform private.log(p.id, format('Bought %s on the market for $%s.', i.name, l.price));
  perform private.log(l.seller_id, format('Sold %s on the market for $%s (you got $%s after the 5%% cut).', i.name, l.price, proceeds));
  return json_build_object('message', format('Bought %s for $%s.', i.name, l.price));
end $$;

-- ---------- roulette ----------

-- European wheel, single zero. bet_kind: red, black, odd, even, low, high, dozen (pick 1-3), number (pick 0-36).
create function public.play_roulette(bet bigint, bet_kind text, pick int) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  spin int := floor(random() * 37)::int;
  reds int[] := array[1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
  color text;
  won boolean;
  mult int;
  payout bigint := 0;
begin
  perform private.require_free(p);
  perform private.require_bet(p, bet);
  if bet_kind = 'dozen' and (pick is null or pick not between 1 and 3) then raise exception 'Pick a dozen: 1, 2 or 3'; end if;
  if bet_kind = 'number' and (pick is null or pick not between 0 and 36) then raise exception 'Pick a number from 0 to 36'; end if;
  color := case when spin = 0 then 'green' when spin = any(reds) then 'red' else 'black' end;
  won := case bet_kind
    when 'red' then color = 'red'
    when 'black' then color = 'black'
    when 'odd' then spin > 0 and spin % 2 = 1
    when 'even' then spin > 0 and spin % 2 = 0
    when 'low' then spin between 1 and 18
    when 'high' then spin between 19 and 36
    when 'dozen' then spin between (pick - 1) * 12 + 1 and pick * 12
    when 'number' then spin = pick
  end;
  if won is null then raise exception 'Unknown bet'; end if;
  mult := case bet_kind when 'number' then 36 when 'dozen' then 3 else 2 end;
  if won then payout := bet * mult; end if;
  update public.players set cash = cash - bet + payout where id = p.id;
  if payout > bet then perform private.log(p.id, format('Roulette: %s %s, won $%s.', spin, color, payout - bet)); end if;
  return json_build_object('spin', spin, 'color', color, 'won', won, 'payout', payout, 'net', payout - bet);
end $$;

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.go_fishing, public.sell_fish, public.play_roulette from public, anon;
grant execute on function public.go_fishing, public.sell_fish, public.play_roulette to authenticated;
