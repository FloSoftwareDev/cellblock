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
  solitary_until = null, infirmary_until = null, tunnel = 0, heat = 0, nap_at = null
  where name = 'Alice';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- naps
reset role; update players set energy = 100 where name = 'Alice'; set role authenticated;
do $$ begin
  perform nap();
  assert (select hp from players where id = auth.uid()) = 100, 'a nap restores 25% of max health';
  assert (select energy from players where id = auth.uid()) = 350, 'a nap restores 25% of max energy';
  raise notice 'PASS nap';
end $$;
select pg_temp.expect_error($$select nap()$$, 'not tired yet');
reset role; update players set energy = 1000 where name = 'Alice'; set role authenticated;

-- digging only works from a jail cell
select pg_temp.expect_error($$select dig_tunnel()$$, 'not in jail');
select pg_temp.expect_error($$select escape_prison()$$, 'not in jail');
reset role; update players set solitary_until = now() + interval '1 hour' where name = 'Alice'; set role authenticated;
select pg_temp.expect_error($$select dig_tunnel()$$, 'something to dig with');
select pg_temp.expect_error($$select escape_prison()$$, 'percent done');
reset role; insert into inventory (player_id, item_id, qty) values ('00000000-0000-0000-0000-00000000000a', 'spoon', 1); set role authenticated;
do $$
declare r json; caught int := 0; digs int := 0; before timestamptz;
begin
  while (select tunnel from players where id = auth.uid()) < 100 and digs < 200 loop
    select solitary_until into before from players where id = auth.uid();
    r := dig_tunnel();
    digs := digs + 1;
    if (r->>'caught')::boolean then
      caught := caught + 1;
      assert (select solitary_until from players where id = auth.uid()) = before + interval '20 minutes', 'caught digging adds 20 minutes';
    end if;
  end loop;
  assert (select tunnel from players where id = auth.uid()) = 100, 'tunnel finishes';
  raise notice 'PASS digging: finished in % digs, caught % times', digs, caught;
end $$;
select pg_temp.expect_error($$select dig_tunnel()$$, 'finished');

-- breaking out makes you wanted
do $$ begin
  perform escape_prison();
  assert (select solitary_until is null and tunnel = 0 and heat = 40 from players where id = auth.uid()), 'out, and wanted';
  raise notice 'PASS escape';
end $$;
select pg_temp.expect_error($$select city_job('lottery')$$, 'Unknown job');

-- while wanted, the cops eventually catch up
reset role; update players set level = 10, energy = 0, cash = 100000 where name = 'Alice'; set role authenticated;
do $$
declare r json; tries int := 0;
begin
  loop
    r := city_job('diner');
    tries := tries + 1;
    exit when (r->>'caught')::boolean or tries > 200;
    reset role; update players set energy = 0 where name = 'Alice'; set role authenticated;
  end loop;
  assert (r->>'caught')::boolean, 'heat eventually gets you caught';
  assert (select heat = 0 and solitary_until > now() from players where id = auth.uid()), 'arrested: in jail, heat cleared';
  raise notice 'PASS caught after % meals: %', tries, r->>'message';
end $$;

-- heat fades 20 points an hour
reset role;
update players set solitary_until = null, heat = 40, heat_at = now() - interval '1 hour' where name = 'Alice';
do $$ begin
  assert private.heat((select p from players p where name = 'Alice')) = 20, 'heat fades';
end $$;
update players set heat = 0, rod_id = null, energy = 1000 where name = 'Alice';
set role authenticated;

-- fishing still works
do $$ begin
  perform buy_item('stick-rod', 1);
  perform equip_item('stick-rod');
  perform buy_item('bread', 5);
  perform go_fishing();
  raise notice 'PASS fishing';
end $$;
-- pickpocketing
reset role;
update players set solitary_until = null, heat = 0, energy = 1000, cash = 100000, gang_id = null where true;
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
      assert (select solitary_until > now() from players where name = 'Alice'), 'caught means jail';
    end if;
  end loop;
  raise notice 'PASS pickpocketing inmates: % of 60 succeeded', wins;
end $$;
do $$
declare r json; wins int := 0; keys boolean := false;
begin
  for i in 1..300 loop
    reset role; update players set solitary_until = now() + interval '1 hour', energy = 100 where name = 'Alice'; set role authenticated;
    r := pickpocket_guard();
    if (r->>'success')::boolean then wins := wins + 1; end if;
    if (r->>'keys')::boolean then keys := true; end if;
  end loop;
  assert wins between 90 and 180, format('guard odds look wrong: %s of 300', wins);
  assert keys = exists (select 1 from inventory where player_id = auth.uid() and item_id = 'keyring'), 'keyring lands in the inventory';
  assert (select coalesce(sum(qty), 0) from inventory where player_id = auth.uid() and item_id = 'keyring') <= 1, 'at most one keyring';
  raise notice 'PASS pickpocketing guards: % of 300, keyring found: %', wins, keys;
end $$;
-- poker hand ranking (cards: rank = c % 13 with 0 = ace, suit = c / 13)
reset role;
do $$ begin
  assert (private.poker_rank(array[0, 9, 10, 11, 12])).hand = 'Royal flush', 'royal flush';
  assert (private.poker_rank(array[1, 2, 3, 4, 5])).hand = 'Straight flush', 'straight flush';
  assert (private.poker_rank(array[0, 13, 26, 39, 5])).hand = 'Four of a kind', 'quads';
  assert (private.poker_rank(array[4, 17, 30, 7, 20])).hand = 'Full house', 'full house';
  assert (private.poker_rank(array[1, 3, 5, 7, 12])).hand = 'Flush', 'flush';
  assert (private.poker_rank(array[13, 1, 15, 3, 17])).hand = 'Straight', 'straight 2-6';
  assert (private.poker_rank(array[13, 9, 23, 11, 25])).hand = 'Straight', 'ace-high straight';
  assert (private.poker_rank(array[4, 17, 30, 7, 21])).hand = 'Three of a kind', 'trips';
  assert (private.poker_rank(array[4, 17, 7, 20, 25])).hand = 'Two pair', 'two pair';
  assert (private.poker_rank(array[10, 23, 2, 16, 32])).hand = 'Jacks or better', 'pair of jacks';
  assert (private.poker_rank(array[3, 16, 2, 18, 32])).hand = 'Nothing', 'low pair pays nothing';
  raise notice 'PASS poker hand ranking';
end $$;
update players set cash = 1000000, solitary_until = null where name = 'Alice';
set role authenticated;
select pg_temp.expect_error($$select poker_draw(array[true,true,true,true,true])$$, 'Deal a hand first');
do $$
declare v json; before bigint; net bigint := 0;
begin
  select cash into before from players where id = auth.uid();
  for i in 1..1500 loop
    v := poker_deal(10);
    -- simple strategy: hold any pair or better rank cards, else hold nothing
    v := poker_draw(array(select (select count(*) from json_array_elements_text(v->'cards') x where x::int % 13 = c::int % 13) > 1
      from json_array_elements_text(v->'cards') c));
    net := net + (v->>'net')::bigint;
  end loop;
  assert (select cash from players where id = auth.uid()) = before + net, 'poker cash matches reported results';
  raise notice 'PASS video poker: return % over 1500 hands', round(100 + net * 100.0 / 15000, 1) || '%';
end $$;

-- doubling down
select pg_temp.expect_error($$select blackjack_double()$$, 'Deal a hand first');
do $$
declare v json; doubled int := 0; before bigint;
begin
  for i in 1..200 loop
    select cash into before from players where id = auth.uid();
    v := blackjack_deal(10);
    if not (v->>'finished')::boolean then
      v := blackjack_double();
      doubled := doubled + 1;
      assert (v->>'finished')::boolean, 'doubling settles the hand';
      assert json_array_length(v->'player_cards') = 3, 'doubling takes exactly one card';
      assert (v->>'bet')::bigint = 20, 'doubling doubles the bet';
      assert (select cash from players where id = auth.uid()) = before + (v->>'net')::bigint, 'books balance after doubling';
    end if;
  end loop;
  raise notice 'PASS doubling down on % hands', doubled;
end $$;
reset role;
\echo JAIL AND CASINO TESTS PASSED
