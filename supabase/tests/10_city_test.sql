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
  job_id = null, job_shifts = 0, shift_at = null where name = 'Alice';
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

-- around town
update players set cash = 1000, energy = 10, max_energy = 100, speed = 10, solitary_until = null, dumpster_at = null, savings = 0 where name = 'Alice';
set role authenticated;
select pg_temp.expect_error($$select city_action('skydive')$$, 'Unknown action');
do $$ declare r json; begin
  perform city_action('hotdog');
  assert (select cash = 975 and energy = 25 from players where id = auth.uid()), 'hot dog: $25 for 15 energy';
  perform city_action('diner');
  assert (select cash = 915 and energy = 65 from players where id = auth.uid()), 'diner: $60 for 40 energy';
  r := city_action('dumpster');
  assert r->>'found' in ('cash', 'bait', 'junk'), 'dumpster finds something';
end $$;
select pg_temp.expect_error($$select city_action('dumpster')$$, 'just went through it');
reset role; update players set cash = 10000, energy = 1000 where name = 'Alice'; set role authenticated;
do $$ declare r json; wins bigint := 0; scored int := 0; before int; begin
  for i in 1..400 loop
    r := city_action('fountain');
    wins := wins + (r->>'win')::bigint;
  end loop;
  assert wins between 1000 and 6500, format('fountain pays out around 80%%: %s of 4000', wins);
  select speed into before from players where id = auth.uid();
  for i in 1..10 loop
    r := city_action('hoops');
    if (r->>'scored')::boolean then scored := scored + 1; end if;
  end loop;
  assert (select speed from players where id = auth.uid()) = before + scored, 'every basket is +1 speed';
end $$;

-- parked cars and taxis
reset role; update players set cash = 1000, energy = 1000, solitary_until = null where name = 'Alice'; set role authenticated;
do $$ declare r json; caught int := 0; found bigint := 0; begin
  for i in 1..60 loop
    reset role; update players set solitary_until = null where name = 'Alice'; set role authenticated;
    r := city_action('carjack');
    if (r->>'caught')::boolean then
      caught := caught + 1;
      assert (select solitary_until > now() from players where id = auth.uid()), 'alarm means jail';
    else
      found := found + (r->>'cash')::bigint;
    end if;
  end loop;
  assert caught between 1 and 25, format('alarm odds look wrong: %s of 60', caught);
  raise notice 'PASS car break-ins: caught %, found $%', caught, found;
end $$;
reset role; update players set cash = 30, solitary_until = null where name = 'Alice'; set role authenticated;
do $$ begin
  perform city_action('taxi');
  assert (select cash from players where id = auth.uid()) = 5, 'a taxi costs $25';
end $$;
select pg_temp.expect_error($$select city_action('taxi')$$, 'costs $25');

-- the bank keeps money safe from fights, pickpockets and the police
reset role; update players set cash = 1000, savings = 0 where name = 'Alice'; set role authenticated;
select pg_temp.expect_error($$select bank_deposit(5000)$$, 'only have $1000');
do $$ begin
  perform bank_deposit(800);
  assert (select cash = 200 and savings = 800 from players where id = auth.uid()), 'deposited';
  perform bank_withdraw(300);
  assert (select cash = 500 and savings = 500 from players where id = auth.uid()), 'withdrew';
end $$;
select pg_temp.expect_error($$select bank_withdraw(501)$$, 'balance is only $500');
reset role;
do $$ declare p players; begin
  select * into p from players where name = 'Alice';
  perform private.arrest(p);
  assert (select cash = 450 and savings = 500 from players where name = 'Alice'), 'arrest takes cash, not savings';
end $$;
-- fishing spots: each spot only gives its own fish
update players set level = 4, energy = 100000, max_energy = 100000, solitary_until = null where name = 'Alice';
insert into inventory values ('00000000-0000-0000-0000-00000000000a', 'worms', 1000)
  on conflict on constraint inventory_pkey do update set qty = 1000;
set role authenticated;
select pg_temp.expect_error($$select go_fishing('moon')$$, 'can''t fish there');
select pg_temp.expect_error($$select go_fishing('sea')$$, 'level 5');
reset role; update players set level = 5 where name = 'Alice'; set role authenticated;
do $$ declare r json; spot text; begin
  foreach spot in array array['drain', 'pond', 'lake', 'sea'] loop
    for i in 1..60 loop
      r := go_fishing(spot);
      if (r->>'caught')::boolean then
        assert exists (select 1 from fish where name = r->>'fish' and spot = any (spots)), format('%s came out of the %s', r->>'fish', spot);
      end if;
    end loop;
  end loop;
  raise notice 'PASS fishing spots';
end $$;
reset role;
select 'CITY TESTS PASSED';
