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

delete from inventory where player_id = '00000000-0000-0000-0000-00000000000a';
update players set cash = 100000, level = 10, energy = 1000, max_energy = 1000, hp = 50, max_hp = 200,
  solitary_until = null, infirmary_until = null, escaped_at = null, tunnel = 0, heat = 0, nap_at = null
  where name = 'Alice';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- naps
do $$ begin
  perform nap();
  assert (select hp from players where id = auth.uid()) = 100, 'a nap restores 25% of max health';
  raise notice 'PASS nap';
end $$;
select pg_temp.expect_error($$select nap()$$, 'not tired yet');

-- digging
select pg_temp.expect_error($$select dig_tunnel()$$, 'something to dig with');
select pg_temp.expect_error($$select escape_prison()$$, 'percent done');
select pg_temp.expect_error($$select outside_job('odd_job')$$, 'outside the walls');
do $$
declare r json; caught int := 0; digs int := 0;
begin
  perform buy_item('spoon', 1);
  while (select tunnel from players where id = auth.uid()) < 100 and digs < 200 loop
    reset role;
    update players set solitary_until = null where name = 'Alice';
    set role authenticated;
    r := dig_tunnel();
    digs := digs + 1;
    if (r->>'caught')::boolean then caught := caught + 1; end if;
  end loop;
  assert (select tunnel from players where id = auth.uid()) = 100, 'tunnel finishes';
  raise notice 'PASS digging: finished in % digs, caught % times', digs, caught;
end $$;
select pg_temp.expect_error($$select dig_tunnel()$$, 'finished');

-- escaping and the outside
do $$ begin
  perform escape_prison();
  assert (select escaped_at is not null and tunnel = 0 and heat = 10 from players where id = auth.uid()), 'escaped with some heat';
  raise notice 'PASS escape';
end $$;
select pg_temp.expect_error($$select dig_tunnel()$$, 'already outside');
select pg_temp.expect_error($$select outside_job('lottery')$$, 'Unknown job');

-- work outside until caught, then check the arrest
do $$
declare r json; jobs int := 0; before bigint;
begin
  loop
    select cash into before from players where id = auth.uid();
    r := outside_job('odd_job');
    jobs := jobs + 1;
    exit when (r->>'caught')::boolean or jobs > 60;
  end loop;
  assert (r->>'caught')::boolean, 'heat eventually gets you caught';
  assert (select escaped_at is null and heat = 0 and solitary_until > now() from players where id = auth.uid()), 'arrested: back inside, in solitary';
  raise notice 'PASS caught after % odd jobs: %', jobs, r->>'message';
end $$;

-- sneaking back in
reset role;
update players set solitary_until = null, escaped_at = now(), heat = 40 where name = 'Alice';
set role authenticated;
do $$ begin
  perform return_to_prison();
  assert (select escaped_at is null and heat = 0 from players where id = auth.uid()), 'back inside with no heat';
  raise notice 'PASS sneaking back in';
end $$;
select pg_temp.expect_error($$select return_to_prison()$$, 'not outside');

-- the lake bites better than the yard pond
reset role;
update players set escaped_at = now(), heat = 0, rod_id = null where name = 'Alice';
set role authenticated;
do $$ begin
  perform buy_item('stick-rod', 1);
  perform equip_item('stick-rod');
  perform buy_item('bread', 5);
  perform go_fishing();
  raise notice 'PASS fishing outside works';
end $$;
-- pickpocketing
reset role;
update players set escaped_at = null, solitary_until = null, energy = 1000, cash = 100000, gang_id = null where true;
set role authenticated;
select pg_temp.expect_error($$select pickpocket(auth.uid())$$, 'own pocket');
do $$
declare r json; total bigint; wins int := 0;
begin
  for i in 1..60 loop
    reset role; update players set solitary_until = null where name = 'Alice'; set role authenticated;
    select sum(cash) into total from players;
    r := pickpocket('00000000-0000-0000-0000-00000000000b');
    assert (select sum(cash) from players) = total, 'pickpocketing moves cash, never creates it';
    if (r->>'success')::boolean then
      wins := wins + 1;
      assert (r->>'cash')::bigint between 1 and 5000, 'loot within limits';
    else
      assert (select solitary_until > now() from players where name = 'Alice'), 'caught means solitary';
    end if;
  end loop;
  raise notice 'PASS pickpocketing inmates: % of 60 succeeded', wins;
end $$;
do $$
declare r json; wins int := 0; keys boolean := false;
begin
  for i in 1..300 loop
    reset role; update players set solitary_until = null, energy = 100 where name = 'Alice'; set role authenticated;
    r := pickpocket_guard();
    if (r->>'success')::boolean then wins := wins + 1; end if;
    if (r->>'keys')::boolean then keys := true; end if;
  end loop;
  assert wins between 90 and 180, format('guard odds look wrong: %s of 300', wins);
  assert keys = exists (select 1 from inventory where player_id = auth.uid() and item_id = 'keyring'), 'keyring lands in the inventory';
  assert (select coalesce(sum(qty), 0) from inventory where player_id = auth.uid() and item_id = 'keyring') <= 1, 'at most one keyring';
  raise notice 'PASS pickpocketing guards: % of 300, keyring found: %', wins, keys;
end $$;
reset role;
\echo ESCAPE TESTS PASSED
