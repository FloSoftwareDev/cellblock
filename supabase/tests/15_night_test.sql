\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: night fishing (migration 22).

do $$
declare
  noon timestamptz := '2026-12-05 12:00:00 Europe/Amsterdam';
  late timestamptz := '2026-12-05 23:30:00 Europe/Amsterdam';
  early timestamptz := '2026-12-06 05:59:00 Europe/Amsterdam';
  dawn timestamptz := '2026-12-06 06:00:00 Europe/Amsterdam';
  summer_late timestamptz := '2026-07-01 22:15:00 Europe/Amsterdam';
  spot text;
  share numeric;
begin
  assert not private.is_night(noon), 'noon is day';
  assert private.is_night(late), '23:30 is night';
  assert private.is_night(early), '05:59 is night';
  assert not private.is_night(dawn), '06:00 is day';
  assert private.is_night(summer_late), 'night follows Amsterdam time in summer too';
  assert private.is_night('2026-12-05 21:30:00+00'), '21:30 UTC is 22:30 in Amsterdam in winter';

  foreach spot in array array['drain', 'pond', 'lake', 'sea'] loop
    assert not exists (select 1 from private.fish_pool(spot, noon) f where f.night), format('no night fish at the %s by day', spot);
    assert exists (select 1 from private.fish_pool(spot, late) f where f.night), format('night fish bite at the %s at night', spot);
    assert not exists (select 1 from private.fish_pool(spot, late) f where not (spot = any (f.spots))), format('the %s only has its own fish', spot);
    select sum(spawn_weight) filter (where night) / sum(spawn_weight) into share from private.fish_pool(spot, late);
    assert share between 0.2 and 0.5, format('night fish are %s of the %s pool at night', round(share, 2), spot);
  end loop;
  raise notice 'PASS night fishing';
end $$;

-- casting still works whatever the time of day
update players set energy = 1000, level = 10, solitary_until = null, infirmary_until = null where name = 'Alice';
insert into inventory values ('00000000-0000-0000-0000-00000000000a', 'worms', 50)
  on conflict on constraint inventory_pkey do update set qty = 50;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ declare r json; begin
  for i in 1..20 loop r := go_fishing('sea'); end loop;
end $$;
reset role;
select 'NIGHT FISHING TESTS PASSED';
