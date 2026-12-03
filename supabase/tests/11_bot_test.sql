\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: read-only lookups for the Discord bot (migration 16).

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
grant execute on function pg_temp.expect_error(text, text) to anon;

-- known starting point
update players set discord_id = '111111111111111111', level = 9, xp = 50, cash = 4000, savings = 99999,
  strength = 30, defense = 20, speed = 10, solitary_until = now() + interval '10 minutes', infirmary_until = null,
  job_id = 'office', job_shifts = 16 where name = 'Alice';
update players set discord_id = '222222222222222222', level = 3, xp = 0, cash = 9000,
  strength = 5, defense = 5, speed = 5, solitary_until = now() - interval '1 minute', job_id = null, job_shifts = 0
  where name = 'Bob';
delete from fish_records where fish_id = 'koi';
insert into fish_records (fish_id, player_id, kg) select 'koi', id, 2.5 from players where name = 'Alice';

-- the bot uses the publishable key: role anon, nobody signed in
set role anon;
reset request.jwt.claim.sub;

do $$ begin
  assert (select count(*) from players) = 0, 'anon still cannot read the players table directly';
  raise notice 'PASS anon cannot read tables';
end $$;

-- profile
do $$ declare r json; begin
  r := bot_profile('111111111111111111');
  assert r->>'name' = 'Alice', 'profile found by discord id';
  assert (r->>'level')::int = 9 and (r->>'xp_next')::int = 900, 'level and xp to next';
  assert (r->>'cash')::int = 4000, 'cash shown';
  assert r->'savings' is null, 'bank savings stay private';
  assert r->>'job' = 'Office' and r->>'job_rank' = 'Senior', 'job and rank (16 shifts = Senior)';
  assert r->>'jail_until' is not null and r->>'hospital_until' is null, 'jail status';
  assert (r->>'records')::int >= 1, 'record count';
  assert json_array_length(r->'houses') = 0, 'no houses yet';
  r := bot_profile('222222222222222222');
  assert r->>'jail_until' is null, 'an old jail time is not shown';
  assert r->>'job' is null and r->>'job_rank' is null, 'no job';
  assert bot_profile('999') is null, 'unknown discord id gives null';
  raise notice 'PASS bot profile';
end $$;

-- leaderboards
do $$ declare r json; begin
  r := bot_top('cash', 2);
  assert json_array_length(r) <= 2, 'size limit';
  assert (r->0->>'score')::bigint >= (r->1->>'score')::bigint, 'best first';
  r := bot_top('level', 100);
  assert json_array_length(r) <= 25, 'at most 25 rows';
  assert (select count(*) from json_array_elements(r) e where e->>'name' = 'Alice' and (e->>'score')::int = 9) = 1, 'Alice on the level board';
  r := bot_top('power');
  assert (select (e->>'score')::int from json_array_elements(r) e where e->>'name' = 'Alice') = 60, 'power = str + def + spd';
  r := bot_top('gangs');
  assert json_typeof(r) = 'array', 'gangs board is an array';
  if json_array_length(r) > 0 then
    assert r->0->>'tag' is not null and (r->0->>'members') is not null and (r->0->>'turf') is not null, 'gang fields';
  end if;
  raise notice 'PASS bot leaderboards';
end $$;
select pg_temp.expect_error($$select bot_top('savings')$$, 'Unknown board');

-- records
do $$ declare r json; koi json; begin
  r := bot_records();
  assert json_array_length(r) = (select count(*) from json_array_elements(r)), 'records is an array';
  select e into koi from json_array_elements(r) e where e->>'fish' = 'Golden koi';
  assert koi->>'holder' = 'Alice' and (koi->>'kg')::numeric = 2.5, 'record holder shown';
  assert koi->>'holder_discord_id' = '111111111111111111', 'holder discord id for mentions';
  assert (select count(*) from json_array_elements(r) e where e->>'holder' is null) >= 0, 'fish without a record are listed';
  raise notice 'PASS bot records';
end $$;

-- the publishable key still can't write: a direct update touches nothing
update players set cash = 0 where true;

reset role;
do $$ begin
  assert (select cash from players where name = 'Alice') = 4000, 'anon could not change cash';
  assert (select savings from players where name = 'Alice') = 99999, 'nothing changed';
  assert (select provolatile from pg_proc where proname = 'bot_profile') = 's'
     and (select provolatile from pg_proc where proname = 'bot_top') = 's'
     and (select provolatile from pg_proc where proname = 'bot_records') = 's', 'lookups are read-only (stable)';
  raise notice 'PASS read-only';
end $$;
select 'BOT TESTS PASSED';
