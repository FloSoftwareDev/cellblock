-- Cellblock database, migration 15: fishing spots.
-- Four places to fish, each with its own fish and a luck bonus:
--   drain  the storm drain in the alley    +0 luck
--   pond   the koi pond in the park        +5 luck
--   lake   the lake                        +10 luck
--   sea    the pier on the boardwalk       +20 luck, level 5 and up

alter table public.fish add column spots text[] not null default '{lake}';

update public.fish set spots = '{drain,lake}' where id in ('minnow', 'eel');
update public.fish set spots = '{drain,pond,lake}' where id = 'carp';
update public.fish set spots = '{pond}' where id = 'koi';
update public.fish set name = 'Old snapper' where id = 'turtle';
update public.fish set name = 'Lake bass' where id = 'bass';

insert into public.fish (id, name, rarity, base_value, min_kg, max_kg, spawn_weight, sort, spots) values
  ('goldfish', 'Goldfish', 0, 20, 0.05, 0.3, 35, 10, '{pond}'),
  ('ratfish', 'Sewer ratfish', 1, 120, 0.3, 1.5, 10, 11, '{drain}'),
  ('mutant', 'Glowing mutant', 3, 3000, 1, 4, 0.2, 12, '{drain}'),
  ('moonkoi', 'Moon koi', 3, 4000, 2, 5, 0.15, 13, '{pond}'),
  ('mackerel', 'Mackerel', 0, 60, 0.3, 1.2, 35, 14, '{sea}'),
  ('seabass', 'Sea bass', 1, 200, 1, 5, 12, 15, '{sea}'),
  ('swordfish', 'Swordfish', 2, 900, 20, 80, 3, 16, '{sea}'),
  ('shark', 'Great white', 3, 6000, 300, 900, 0.15, 17, '{sea}'),
  ('marlin', 'Golden marlin', 3, 8000, 50, 200, 0.1, 18, '{sea}');

create function private.spot_luck(spot text) returns int
language sql immutable set search_path = '' as $$
  select case spot when 'drain' then 0 when 'pond' then 5 when 'lake' then 10 when 'sea' then 20 end;
$$;

drop function public.go_fishing();

create function public.go_fishing(spot text) returns json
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
    from public.fish fi where spot = any (fi.spots)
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
revoke execute on function public.go_fishing(text) from public, anon;
grant execute on function public.go_fishing(text) to authenticated;
