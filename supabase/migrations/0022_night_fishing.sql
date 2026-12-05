-- Cellblock database, migration 22: night fishing.
-- From 10 PM to 6 AM (Amsterdam time, the same clock as the clan bot's night fishing) five night fish bite as well.
-- In the dark about a third of catches are night fish. The city gets dark on the map at the same time.

alter table public.fish add column night boolean not null default false;

insert into public.fish (id, name, rarity, base_value, min_kg, max_kg, spawn_weight, sort, spots, night) values
  ('moonminnow', 'Moon minnow', 0, 45, 0.05, 0.3, 30, 20, '{drain,pond,lake,sea}', true),
  ('glowsquid', 'Glow squid', 1, 260, 0.5, 3, 9, 21, '{sea}', true),
  ('ghostcarp', 'Ghost carp', 2, 700, 2, 8, 3, 22, '{pond,lake}', true),
  ('vampiresquid', 'Vampire squid', 3, 7000, 10, 40, 0.15, 23, '{sea}', true),
  ('moonbeam', 'Midnight moonbeam', 3, 9000, 1, 3, 0.08, 24, '{drain,pond,lake}', true);

-- Night is 10 PM to 6 AM in Amsterdam.
create function private.is_night(at timestamptz) returns boolean
language sql immutable set search_path = '' as $$
  select extract(hour from at at time zone 'Europe/Amsterdam') >= 22 or extract(hour from at at time zone 'Europe/Amsterdam') < 6;
$$;

-- The fish that can bite at a spot at a given time: the spot's own, plus its night fish after dark.
create function private.fish_pool(spot text, at timestamptz) returns setof public.fish
language sql stable set search_path = '' as $$
  select * from public.fish f where spot = any (f.spots) and (not f.night or private.is_night(at));
$$;

create or replace function public.go_fishing(spot text) returns json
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
  if private.spot_luck(spot) is null then raise exception 'You can''t fish there'; end if;
  if spot = 'sea' and p.level < 5 then raise exception 'The pier is for level 5 and up'; end if;
  if p.rod_id is null then raise exception 'Equip a fishing rod first (the store sells them)'; end if;
  if p.energy < 10 then raise exception 'Not enough energy (fishing costs 10)'; end if;
  select * into rod from public.items where id = p.rod_id;
  select i.* into bait from public.inventory inv join public.items i on i.id = inv.item_id
    where inv.player_id = p.id and inv.qty > 0 and i.kind = 'bait' order by i.luck desc limit 1;
  if not found then raise exception 'You''re out of bait (the store sells it)'; end if;

  update public.inventory inv set qty = qty - 1 where inv.player_id = p.id and inv.item_id = bait.id;
  update public.players set energy = energy - 10 where id = p.id;
  luck := rod.luck + bait.luck + private.weather_luck(now()) + private.spot_luck(spot);

  if random() >= least(0.85, 0.55 + luck / 200.0) then
    return json_build_object('caught', false, 'bait', bait.name, 'message', format('Nothing bit. You lost your %s.', lower(bait.name)));
  end if;

  select fx.* into f from (
    select fi.*, sum(fi.spawn_weight * (1 + luck / 100.0 * fi.rarity)) over (order by fi.sort) as upto,
      sum(fi.spawn_weight * (1 + luck / 100.0 * fi.rarity)) over () as total
    from private.fish_pool(spot, now()) fi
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

revoke execute on all functions in schema private from public, anon, authenticated;
