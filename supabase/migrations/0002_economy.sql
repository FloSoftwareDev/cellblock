-- Cellblock database, migration 2: commissary items, gear, paying to get out, daily ration.

create table public.items (
  id text primary key,
  name text not null,
  description text not null,
  kind text not null check (kind in ('weapon', 'armor', 'food', 'medical')),
  price int not null,
  min_level int not null,
  strength int not null default 0,
  defense int not null default 0,
  speed int not null default 0,
  energy int not null default 0,
  heal int not null default 0,
  sort int not null
);

create table public.inventory (
  player_id uuid not null references public.players (id) on delete cascade,
  item_id text not null references public.items (id),
  qty int not null check (qty >= 0),
  primary key (player_id, item_id)
);

alter table public.players
  add column weapon_id text references public.items (id),
  add column armor_id text references public.items (id),
  add column daily_at timestamptz;

insert into public.items (id, name, description, kind, price, min_level, strength, defense, speed, energy, heal, sort) values
  ('toothbrush', 'Sharpened toothbrush', 'Filed down on the cell floor.', 'weapon', 150, 1, 3, 0, 0, 0, 0, 1),
  ('sock-lock', 'Sock with a padlock', 'Swing it like you mean it.', 'weapon', 600, 3, 7, 0, 0, 0, 0, 2),
  ('shiv', 'Shiv', 'Light, quick and nasty.', 'weapon', 2500, 6, 14, 0, 2, 0, 0, 3),
  ('pipe-wrench', 'Pipe wrench', 'Borrowed from the maintenance cart.', 'weapon', 9000, 10, 25, 0, 0, 0, 0, 4),
  ('brass-knuckles', 'Brass knuckles', 'Smuggled in a birthday cake.', 'weapon', 25000, 14, 40, 0, 5, 0, 0, 5),
  ('magazine-vest', 'Magazine vest', 'Old magazines taped around your chest.', 'armor', 200, 1, 0, 4, 0, 0, 0, 6),
  ('mattress-padding', 'Mattress padding', 'Foam stuffed under your jumpsuit.', 'armor', 900, 4, 0, 9, 0, 0, 0, 7),
  ('riot-vest', 'Riot vest', 'Went missing from the guard room.', 'armor', 5000, 8, 0, 18, 0, 0, 0, 8),
  ('body-armor', 'Guard body armor', 'The real deal. Don''t ask where it came from.', 'armor', 20000, 13, 0, 35, 0, 0, 0, 9),
  ('noodles', 'Instant noodles', 'Restores 15 energy.', 'food', 60, 1, 0, 0, 0, 15, 0, 10),
  ('coffee', 'Black coffee', 'Restores 30 energy.', 'food', 150, 3, 0, 0, 0, 30, 0, 11),
  ('bandages', 'Bandages', 'Restores 25 health.', 'medical', 80, 1, 0, 0, 0, 0, 25, 12),
  ('first-aid', 'First aid kit', 'Restores 60 health.', 'medical', 300, 3, 0, 0, 0, 0, 60, 13);

alter table public.items enable row level security;
alter table public.inventory enable row level security;
create policy "items are visible to signed-in users" on public.items
  for select to authenticated using (true);
create policy "players see their own inventory" on public.inventory
  for select to authenticated using (player_id = auth.uid());

-- ---------- helpers ----------

-- A player's stats with their equipped weapon and armor added.
create function private.effective(p public.players) returns public.players
language plpgsql stable security definer set search_path = '' as $$
declare w public.items; a public.items;
begin
  select * into w from public.items where id = p.weapon_id;
  select * into a from public.items where id = p.armor_id;
  p.strength := p.strength + coalesce(w.strength, 0) + coalesce(a.strength, 0);
  p.defense := p.defense + coalesce(w.defense, 0) + coalesce(a.defense, 0);
  p.speed := p.speed + coalesce(w.speed, 0) + coalesce(a.speed, 0);
  return p;
end $$;

create function private.release_cost(p public.players) returns bigint
language sql stable set search_path = '' as $$
  select ceil(extract(epoch from greatest(p.solitary_until, p.infirmary_until) - now()) / 60)::bigint * p.level * 40;
$$;

-- ---------- commissary ----------

create function public.buy_item(item_id text, qty int) returns json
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
  if i.kind in ('weapon', 'armor') then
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

-- Equips a weapon or armor you own; equipping what's already on takes it off.
create function public.equip_item(item_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if i.kind not in ('weapon', 'armor') then raise exception '% can''t be equipped', i.name; end if;
  if not exists (select 1 from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id and inv.qty > 0) then
    raise exception 'You don''t own %', i.name;
  end if;
  if i.kind = 'weapon' then
    update public.players set weapon_id = case when weapon_id = i.id then null else i.id end where id = p.id returning * into p;
    return json_build_object('message', case when p.weapon_id is null then format('Put away %s.', i.name) else format('Equipped %s.', i.name) end);
  end if;
  update public.players set armor_id = case when armor_id = i.id then null else i.id end where id = p.id returning * into p;
  return json_build_object('message', case when p.armor_id is null then format('Took off %s.', i.name) else format('Equipped %s.', i.name) end);
end $$;

-- Eats food or uses medical supplies. Works anywhere, including solitary and the infirmary.
create function public.use_item(item_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if i.kind not in ('food', 'medical') then raise exception '% can''t be used', i.name; end if;
  update public.inventory inv set qty = qty - 1 where inv.player_id = p.id and inv.item_id = i.id and inv.qty > 0;
  if not found then raise exception 'You don''t have any %', i.name; end if;
  if i.energy > 0 and p.energy >= p.max_energy then raise exception 'Your energy is already full'; end if;
  if i.heal > 0 and p.hp >= p.max_hp then raise exception 'Your health is already full'; end if;
  update public.players set
    energy = least(max_energy, energy + i.energy),
    hp = least(max_hp, hp + i.heal)
  where id = p.id;
  return json_build_object('message', case when i.energy > 0 then format('Used %s: +%s energy.', i.name, i.energy)
    else format('Used %s: +%s health.', i.name, i.heal) end);
end $$;

-- ---------- getting out early ----------

create function public.buy_release() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  cost bigint;
begin
  if coalesce(p.solitary_until, '-infinity') <= now() and coalesce(p.infirmary_until, '-infinity') <= now() then
    raise exception 'You''re not locked up';
  end if;
  cost := private.release_cost(p);
  if p.cash < cost then raise exception 'Getting out costs %', '$' || cost; end if;
  update public.players set cash = cash - cost, solitary_until = null, infirmary_until = null where id = p.id;
  perform private.log(p.id, format('Paid $%s to get out early.', cost));
  return json_build_object('message', format('Paid $%s. You''re out.', cost));
end $$;

create function public.release_cost() returns bigint
language sql security definer set search_path = '' as $$
  select case when p.solitary_until > now() or p.infirmary_until > now() then private.release_cost(p) else 0 end
  from private.me() p;
$$;

-- ---------- daily ration ----------

-- Once every 20 hours: $250 + $50 per level, and +50 energy.
create function public.claim_daily() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  gain bigint;
begin
  if p.daily_at > now() - interval '20 hours' then
    raise exception 'Your next ration is ready in % hours', ceil(extract(epoch from p.daily_at + interval '20 hours' - now()) / 3600);
  end if;
  gain := 250 + 50 * p.level;
  update public.players set cash = cash + gain, energy = least(max_energy, energy + 50), daily_at = now() where id = p.id;
  perform private.log(p.id, format('Collected your daily ration: $%s and 50 energy.', gain));
  return json_build_object('message', format('Ration collected: $%s and +50 energy.', gain));
end $$;

-- ---------- fights now count gear ----------

create or replace function public.attack(target_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  me public.players;
  them public.players;
  me_e public.players;
  them_e public.players;
  my_hp int;
  their_hp int;
  my_turn boolean;
  dmg int;
  rounds text[] := '{}';
  loot bigint;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if target_id = auth.uid() then raise exception 'You can''t attack yourself'; end if;
  -- lock both rows in id order so two fights between the same players can't deadlock
  if auth.uid() < target_id then
    me := private.me(); them := private.load(target_id);
  else
    them := private.load(target_id); me := private.me();
  end if;

  perform private.require_free(me);
  if me.energy < 10 then raise exception 'Not enough energy (fighting costs 10)'; end if;
  if me.hp < me.max_hp / 4 then raise exception 'You are too hurt to fight'; end if;
  if them.solitary_until > now() then raise exception '% is in solitary', them.name; end if;
  if them.infirmary_until > now() then raise exception '% is in the infirmary', them.name; end if;

  me_e := private.effective(me);
  them_e := private.effective(them);
  my_hp := me.hp;
  their_hp := them.hp;
  my_turn := me_e.speed >= them_e.speed;
  for i in 1..40 loop
    if my_turn then
      dmg := private.hit(me_e, them_e);
      their_hp := greatest(0, their_hp - dmg);
      rounds := rounds || case when dmg = 0 then format('%s dodged your swing.', them.name)
        else format('You hit %s for %s.', them.name, dmg) end;
    else
      dmg := private.hit(them_e, me_e);
      my_hp := greatest(0, my_hp - dmg);
      rounds := rounds || case when dmg = 0 then format('You dodged %s.', them.name)
        else format('%s hit you for %s.', them.name, dmg) end;
    end if;
    exit when my_hp = 0 or their_hp = 0;
    my_turn := not my_turn;
  end loop;

  update public.players set energy = energy - 10, hp = my_hp where id = me.id;
  update public.players set hp = their_hp where id = them.id;

  if my_hp > 0 and their_hp > 0 then
    perform private.log(me.id, format('You fought %s to a standstill.', them.name));
    perform private.log(them.id, format('%s attacked you; nobody won.', me.name));
    return json_build_object('result', 'draw', 'rounds', rounds, 'message', 'Nobody went down. Draw.');
  end if;

  if their_hp = 0 then
    loot := them.cash / 10;
    update public.players set cash = cash + loot where id = me.id;
    update public.players set cash = cash - loot, infirmary_until = now() + interval '15 minutes' where id = them.id;
    perform private.add_xp(me.id, 20 + 5 * them.level);
    perform private.log(me.id, format('You beat %s and took $%s.', them.name, loot));
    perform private.log(them.id, format('%s beat you and took $%s. You are in the infirmary.', me.name, loot));
    return json_build_object('result', 'win', 'rounds', rounds, 'cash', loot,
      'message', format('You beat %s and took $%s!', them.name, loot));
  end if;

  loot := me.cash / 10;
  update public.players set cash = cash - loot, infirmary_until = now() + interval '15 minutes' where id = me.id;
  update public.players set cash = cash + loot where id = them.id;
  perform private.add_xp(them.id, 20 + 5 * me.level);
  perform private.log(me.id, format('%s beat you and took $%s. You are in the infirmary.', them.name, loot));
  perform private.log(them.id, format('%s attacked you and lost. You took $%s.', me.name, loot));
  return json_build_object('result', 'loss', 'rounds', rounds, 'cash', loot,
    'message', format('%s beat you and took $%s. 15 minutes in the infirmary.', them.name, loot));
end $$;

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.buy_item, public.equip_item, public.use_item, public.buy_release,
  public.release_cost, public.claim_daily from public, anon;
grant execute on function public.buy_item, public.equip_item, public.use_item, public.buy_release,
  public.release_cost, public.claim_daily to authenticated;
