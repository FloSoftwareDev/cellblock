\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: farm and factory jobs, the scrapyard and stadium matches (migration 31).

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
grant execute on function pg_temp.expect_error(text, text) to authenticated;

do $$ begin
  assert (select array_agg(id order by sort) from jobs) = array['coffee', 'farm', 'warehouse', 'factory', 'garage', 'office'],
    'the new jobs sit between the old ones by level';
end $$;

delete from gear;
update players set cash = 1000, level = 4, energy = 1000, max_energy = 1000, solitary_until = null, infirmary_until = null,
  job_id = null, job_shifts = 0, shift_at = null, scrap_at = null;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- jobs
select pg_temp.expect_error($$select take_job('factory')$$, 'level 6');
do $$ declare r json; begin
  perform take_job('farm');
  r := work_shift();
  assert (r->>'pay')::int = 150, 'a farm hand starts on $150';
end $$;

-- the scrapyard, once every 15 minutes
do $$ declare r json; begin
  r := city_action('scrap');
  assert r->>'found' in ('cash', 'gear', 'junk'), 'the yard gives something';
  assert (select energy from players where id = auth.uid()) = 982, 'searching costs 8 energy (the shift took 10)';
end $$;
select pg_temp.expect_error($$select city_action('scrap')$$, 'picked the yard clean');
do $$ declare r json; kinds text[] := '{}'; begin
  for i in 1..200 loop
    reset role; update players set scrap_at = null, energy = 1000 where id = '00000000-0000-0000-0000-00000000000a'; set role authenticated;
    r := city_action('scrap');
    if not r->>'found' = any(kinds) then kinds := kinds || (r->>'found'); end if;
  end loop;
  assert array_length(kinds, 1) = 3, format('cash, gear and junk all turn up: %s', kinds);
  assert (select count(*) from gear where owner_id = auth.uid() and source = 'scrapyard') > 0, 'scrapyard gear is yours';
end $$;

-- a full bag: the yard buys the gear instead
reset role;
delete from gear;
do $$ begin
  perform private.give_gear('00000000-0000-0000-0000-00000000000a', 'bandana', 0, 'shop') from generate_series(1, private.gear_cap());
end $$;
set role authenticated;
do $$ declare r json; begin
  for i in 1..200 loop
    reset role; update players set scrap_at = null, energy = 1000 where id = '00000000-0000-0000-0000-00000000000a'; set role authenticated;
    r := city_action('scrap');
    assert r->>'found' <> 'gear', 'no gear past a full bag';
  end loop;
end $$;
reset role;
do $$ begin
  assert (select count(*) from gear where owner_id = '00000000-0000-0000-0000-00000000000a') = private.gear_cap(), 'the bag stays full, not over';
end $$;
set role authenticated;

-- stadium matches
do $$ declare r json; wins int := 0; s int; sp int; begin
  select strength, speed into s, sp from players where id = auth.uid();
  for i in 1..40 loop
    r := city_action('match');
    if (r->>'won')::boolean then wins := wins + 1; end if;
  end loop;
  assert wins between 8 and 32, format('about half the matches are won: %s of 40', wins);
  assert (select strength = s + wins and speed = sp + wins from players where id = auth.uid()), 'each win is +1 strength and speed';
end $$;
reset role; update players set energy = 10 where id = '00000000-0000-0000-0000-00000000000a'; set role authenticated;
select pg_temp.expect_error($$select city_action('match')$$, 'a match costs 15');
reset role;

\echo DISTRICT WORK TESTS PASSED
