\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests.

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

update players set cash = 0, level = 4, energy = 1000, max_energy = 1000, solitary_until = null, infirmary_until = null,
  heat = 0, job_id = null, job_shifts = 0, shift_at = null where name = 'Alice';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- taking jobs
select pg_temp.expect_error($$select work_shift()$$, 'city hall first');
select pg_temp.expect_error($$select take_job('garage')$$, 'level 5');
select pg_temp.expect_error($$select take_job('mines')$$, 'Unknown job');
do $$ begin
  perform take_job('coffee');
  assert (select job_id from players where id = auth.uid()) = 'coffee', 'took the coffee shop job';
end $$;
select pg_temp.expect_error($$select take_job('coffee')$$, 'already work');

-- shifts: pay, cooldown, promotion
do $$ declare r json; begin
  r := work_shift();
  assert (r->>'pay')::int = 120, 'trainee pay';
  assert (select cash from players where id = auth.uid()) = 120, 'paid';
end $$;
select pg_temp.expect_error($$select work_shift()$$, 'next shift starts');
reset role; update players set job_shifts = 4, shift_at = now() - interval '5 hours' where name = 'Alice'; set role authenticated;
do $$ declare r json; begin
  r := work_shift();
  assert (r->>'promoted')::boolean, 'fifth shift promotes';
  assert (r->>'pay')::int = 120, 'promotion pays from the next shift';
end $$;
reset role; update players set shift_at = now() - interval '5 hours' where name = 'Alice'; set role authenticated;
do $$ declare r json; begin
  r := work_shift();
  assert (r->>'pay')::int = 168, 'worker pay is 40% more';
end $$;

-- switching starts over, quitting clears it
do $$ begin
  perform take_job('warehouse');
  assert (select job_shifts from players where id = auth.uid()) = 0, 'switching resets shifts';
  perform quit_job();
  assert (select job_id is null from players where id = auth.uid()), 'quit';
end $$;
select pg_temp.expect_error($$select quit_job()$$, 'don''t have a job');

-- weather: four 3-hour slots in a row are deterministic and the luck matches the kind
reset role;
do $$ declare t timestamptz := '2026-12-01 00:00:00+00'; begin
  assert private.weather(t) = private.weather(t + interval '2 hours 59 minutes'), 'same weather within a slot';
  assert private.weather_luck(t) = case private.weather(t) when 'cloudy' then 5 when 'rain' then 15 when 'fog' then 10 when 'storm' then 35 else 0 end, 'luck matches';
  assert (select count(distinct private.weather(t + n * interval '3 hours')) from generate_series(0, 200) n) = 5, 'all five kinds of weather happen';
end $$;

-- wanted players get picked up at work too
update players set heat = 100, heat_at = now(), shift_at = null, job_id = 'coffee', solitary_until = null where name = 'Alice';
set role authenticated;
do $$ declare r json; n int := 0; begin
  loop
    r := work_shift();
    n := n + 1;
    exit when (r->>'caught')::boolean or n > 50;
    reset role; update players set shift_at = null, heat = 100, heat_at = now() where name = 'Alice'; set role authenticated;
  end loop;
  assert (r->>'caught')::boolean, 'cops find wanted workers';
end $$;
reset role;
select 'CITY TESTS PASSED';
