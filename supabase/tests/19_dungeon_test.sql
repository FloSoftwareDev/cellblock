\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: dungeon runs (migration 27). The simulation itself is tested in dungeon.test.js.

create function pg_temp.expect_error(stmt text, expected text) returns void language plpgsql as $$
declare failed boolean := false;
begin
  begin
    execute stmt;
  exception when others then
    failed := true;
    if sqlerrm not like '%' || expected || '%' then
      raise exception 'expected error "%", got "%" from: %', expected, sqlerrm, stmt;
    end if;
  end;
  if not failed then raise exception 'expected error "%" but it succeeded: %', expected, stmt; end if;
end $$;
grant execute on function pg_temp.expect_error(text, text) to authenticated, service_role;

-- A finished run as the simulation would save it.
create function pg_temp.ended(status text, cash int, gear jsonb, kills int, boss boolean) returns jsonb language sql as $$
  select jsonb_build_object('status', status, 'kills', kills, 'boss', boss, 'loot', jsonb_build_object('cash', cash, 'gear', gear));
$$;
grant execute on function pg_temp.ended(text, int, jsonb, int, boolean) to service_role;

-- In Supabase the service role can read every table; the local stand-in only grants the signed-in roles.
grant select on all tables in schema public to service_role;
delete from gear;
delete from dungeon_runs;
update players set level = 3, energy = 100, cash = 1000, solitary_until = null, infirmary_until = null;
update players set level = 1 where name = 'Bob';

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect_error($$select start_dungeon('sewers')$$, 'need level 3');
select pg_temp.expect_error($$select start_dungeon('moon')$$, 'Unknown dungeon');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare r json; again json;
begin
  r := start_dungeon('sewers');
  assert (select energy from players where id = auth.uid()) = 85, 'a run costs energy';
  assert (r->'stats'->>'maxHp')::int = (select max_hp from players where id = auth.uid()), 'the run knows your health';
  assert r->>'state' is null and (r->>'tick')::int = 0, 'a new run has no state yet';
  again := start_dungeon('wing');
  assert again->>'id' = r->>'id', 'an unfinished run is picked up again';
  assert (select energy from players where id = auth.uid()) = 85, 'picking it up is free';
  raise notice 'PASS starting a run';
end $$;
select pg_temp.expect_error(format('select dungeon_save(%s, 0, 10, %L)', (select id from dungeon_runs), pg_temp.ended('active', 0, '[]', 0, false)), 'permission denied');

-- saving is for the dungeon Edge Function only
reset role;
set role service_role;
select pg_temp.expect_error(format('select dungeon_save(%s, 5, 10, %L)', (select id from dungeon_runs), pg_temp.ended('active', 0, '[]', 0, false)), 'Out of step');
select pg_temp.expect_error(format('select dungeon_save(%s, 0, 100000, %L)', (select id from dungeon_runs), pg_temp.ended('active', 0, '[]', 0, false)), 'Faster than the clock');
do $$ begin
  perform dungeon_save((select id from dungeon_runs), 0, 40, pg_temp.ended('active', 30, '[]', 1, false));
  assert (select tick from dungeon_runs) = 40, 'progress is saved';
  perform dungeon_save((select id from dungeon_runs), 40, 80,
    pg_temp.ended('escaped', 120, '[{"item": "sock-lock", "rarity": 2}, {"item": "bandana", "rarity": 3}]', 4, true));
  assert (select status from dungeon_runs) = 'escaped', 'the run is over';
  assert (select cash from players where name = 'Alice') = 1120, 'the cash is yours';
  assert (select count(*) from gear where source = 'dungeon' and owner_id = '00000000-0000-0000-0000-00000000000a') = 2, 'the gear is yours';
  assert (select rarity from gear where item_id = 'bandana') = 3, 'with the rarity it dropped with';
  assert (select xp from players where name = 'Alice') >= 62 or (select level from players where name = 'Alice') > 3, '3 xp a kill and 50 for the boss';
  assert exists (select 1 from city_feed where kind = 'dungeon' and data->>'boss' = 'true'), 'a boss kill reaches the clan bot';
  raise notice 'PASS escaping with loot';
end $$;
select pg_temp.expect_error(format('select dungeon_save(%s, 80, 90, %L)', (select id from dungeon_runs), pg_temp.ended('active', 0, '[]', 0, false)), 'run is over');

-- gear that doesn't fit goes to the fence; dying loses everything
reset role;
insert into dungeon_runs (player_id, dungeon_id, seed, stats) values ('00000000-0000-0000-0000-00000000000a', 'sewers', 1, '{}');
do $$ begin
  perform private.give_gear('00000000-0000-0000-0000-00000000000a', 'bandana', 0, 'shop') from generate_series(1, 27); -- 29 with the 2 from the last run
end $$;
set role service_role;
do $$
declare before bigint := (select cash from players where name = 'Alice'); r json;
begin
  r := dungeon_save((select id from dungeon_runs where status = 'active'), 0, 20,
    pg_temp.ended('escaped', 0, '[{"item": "toothbrush", "rarity": 0}, {"item": "toothbrush", "rarity": 1}]', 0, false));
  assert (select count(*) from gear where owner_id = '00000000-0000-0000-0000-00000000000a') = 30, 'the bag fills up';
  assert (select cash from players where name = 'Alice') = before + 75, 'the rest is sold for half the shop price';
  assert (r->>'fenced')::int = 75, 'the reward says so';
  raise notice 'PASS the fence';
end $$;
reset role;
insert into dungeon_runs (player_id, dungeon_id, seed, stats) values ('00000000-0000-0000-0000-00000000000a', 'sewers', 1, '{}');
set role service_role;
do $$
declare before bigint := (select cash from players where name = 'Alice');
begin
  perform dungeon_save((select id from dungeon_runs where status = 'active'), 0, 20,
    pg_temp.ended('dead', 500, '[{"item": "toothbrush", "rarity": 4}]', 3, false));
  assert (select cash from players where name = 'Alice') = before, 'dying loses the cash';
  assert (select status from dungeon_runs order by id desc limit 1) = 'dead', 'the run is over';
  raise notice 'PASS dying';
end $$;

-- a run left alone for 30 minutes is given up when you start another
reset role;
insert into dungeon_runs (player_id, dungeon_id, seed, stats, saved_at)
  values ('00000000-0000-0000-0000-00000000000a', 'sewers', 1, '{}', now() - interval '31 minutes');
set role authenticated;
do $$
declare r json := start_dungeon('sewers');
begin
  assert (select status from dungeon_runs where seed = 1 order by id desc limit 1) = 'abandoned', 'the old run is given up';
  assert (r->>'tick')::int = 0, 'a new run starts';
  raise notice 'PASS abandoned runs';
end $$;
reset role;

\echo DUNGEON TESTS PASSED
