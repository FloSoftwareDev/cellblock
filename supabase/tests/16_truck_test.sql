\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: the armoured bank truck (migration 23).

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

-- the schedule: Tuesday and Friday, 19:00-19:45 Amsterdam time
do $$ begin
  assert private.truck_run('2026-12-08 19:00:00 Europe/Amsterdam') = '2026-12-08', 'Tuesday 19:00';
  assert private.truck_run('2026-12-11 19:44:59 Europe/Amsterdam') = '2026-12-11', 'Friday 19:44';
  assert private.truck_run('2026-12-11 19:45:00 Europe/Amsterdam') is null, 'gone at 19:45';
  assert private.truck_run('2026-12-08 18:59:00 Europe/Amsterdam') is null, 'not yet at 18:59';
  assert private.truck_run('2026-12-09 19:10:00 Europe/Amsterdam') is null, 'not on Wednesday';
  assert private.truck_run('2026-12-08 18:10:00+00') = '2026-12-08', '18:10 UTC is 19:10 in Amsterdam in winter';
  assert private.truck_run('2026-07-07 19:10:00 Europe/Amsterdam') = '2026-07-07', 'summer time too';
  raise notice 'PASS truck schedule';
end $$;

-- robbing: one try per run (simulated by recording tries directly, since tests can't move the clock)
update players set energy = 1000, cash = 0, solitary_until = null, infirmary_until = null where name = 'Alice';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  begin
    perform rob_truck();
  exception when others then
    assert sqlerrm like '%isn''t in town%', 'outside the truck''s hours: ' || sqlerrm;
    return;
  end;
  perform pg_temp.expect_error('select rob_truck()', 'already tried');
end $$;
-- the one-try rule, checked on a fake run
reset role;
insert into truck_attempts values ('2026-12-08', '00000000-0000-0000-0000-00000000000a');
do $$ begin
  insert into truck_attempts values ('2026-12-08', '00000000-0000-0000-0000-00000000000a') on conflict do nothing;
  assert (select count(*) from truck_attempts where run = '2026-12-08') = 1, 'one try per player per run';
end $$;
reset role;
-- a successful robbery reaches the bot's feed
insert into events (player_id, text) values ('00000000-0000-0000-0000-00000000000a', 'You robbed the armoured truck for $4321.');
do $$ begin
  assert (select data->>'cash' from city_feed where kind = 'truck' order by id desc limit 1) = '4321', 'truck robbery in the feed';
end $$;
select 'TRUCK TESTS PASSED';
