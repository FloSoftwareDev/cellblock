\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after 1_game_test.sql, which leaves Alice at level 3 with lots of cash.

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

update players set cash = 10000, level = 3, energy = 50, hp = 50, solitary_until = null, infirmary_until = null, daily_at = null
  where name = 'Alice';
update players set solitary_until = null, infirmary_until = null, hp = max_hp where name = 'Bob';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- buying
select pg_temp.expect_error($$select buy_item('shiv', 1)$$, 'need level 6');
select pg_temp.expect_error($$select buy_item('sock-lock', 2)$$, 'one piece at a time');
do $$ begin
  perform buy_item('sock-lock', 1);
  perform buy_item('magazine-vest', 1);
  perform buy_item('noodles', 3);
  perform buy_item('bandages', 2);
  assert (select cash from players where id = auth.uid()) = 10000 - 600 - 200 - 180 - 160, 'buying charges the right amount';
  assert (select qty from inventory where item_id = 'noodles') = 3, 'stackable items stack';
  assert (select count(*) from gear where owner_id = auth.uid() and rarity = 0 and source = 'shop') = 2, 'gear goes into the gear bag as common';
  assert (select strength from gear where item_id = 'sock-lock') = 7, 'shop gear has the item''s stats';
  raise notice 'PASS buying';
end $$;

-- equipping and gear in fights
select pg_temp.expect_error($$select equip_item('noodles')$$, 'can''t be equipped');
select pg_temp.expect_error($$select equip_item('sock-lock')$$, 'can''t be equipped');
do $$ begin
  perform equip_gear((select id from gear where item_id = 'sock-lock'));
  perform equip_gear((select id from gear where item_id = 'magazine-vest'));
  perform equip_gear((select id from gear where item_id = 'sock-lock'));
  assert (select slot from gear where item_id = 'sock-lock') is null, 'equipping again takes it off';
  perform equip_gear((select id from gear where item_id = 'sock-lock'));
  assert (select slot from gear where item_id = 'sock-lock') = 'weapon', 'a weapon goes in the weapon slot';
  assert (select slot from gear where item_id = 'magazine-vest') = 'armor', 'armor goes in the armor slot';
end $$;
reset role;
do $$
declare base players; e players;
begin
  select * into base from players where name = 'Alice';
  e := private.effective(base);
  assert e.strength = base.strength + 7, 'weapon adds strength';
  assert e.defense = base.defense + 4, 'armor adds defense';
  raise notice 'PASS equipping';
end $$;
set role authenticated;

-- using items
do $$
declare before players; after players;
begin
  select * into before from players where id = auth.uid();
  perform use_item('noodles');
  perform use_item('bandages');
  select * into after from players where id = auth.uid();
  assert after.energy = least(after.max_energy, before.energy + 15), 'noodles restore energy';
  assert after.hp = least(after.max_hp, before.hp + 25), 'bandages restore health';
  assert (select qty from inventory where item_id = 'noodles') = 2, 'using consumes one';
  raise notice 'PASS using items';
end $$;
select pg_temp.expect_error($$select use_item('coffee')$$, 'don''t have any');
reset role; update players set energy = max_energy where name = 'Alice'; set role authenticated;
select pg_temp.expect_error($$select use_item('noodles')$$, 'already full');
do $$ begin
  assert (select qty from inventory where item_id = 'noodles') = 2, 'a refused use keeps the item';
  raise notice 'PASS refused use keeps item';
end $$;

-- paying to get out
select pg_temp.expect_error($$select buy_release()$$, 'not locked up');
reset role; update players set solitary_until = now() + interval '4 minutes 30 seconds' where name = 'Alice'; set role authenticated;
do $$
declare cost bigint := release_cost(); before bigint;
begin
  assert cost = 5 * 3 * 40, format('release cost is minutes x level x 40, got %s', cost);
  select cash into before from players where id = auth.uid();
  perform buy_release();
  assert (select solitary_until from players where id = auth.uid()) is null, 'released';
  assert (select cash from players where id = auth.uid()) = before - cost, 'charged for release';
  raise notice 'PASS paying to get out ($%)', cost;
end $$;

-- daily ration
do $$
declare before bigint;
begin
  select cash into before from players where id = auth.uid();
  perform claim_daily();
  assert (select cash from players where id = auth.uid()) = before + 250 + 50 * 3, 'ration pays 250 + 50 per level';
  raise notice 'PASS daily ration';
end $$;
select pg_temp.expect_error($$select claim_daily()$$, 'next daily bonus is ready in 20 hours');

-- fights still balance cash with gear on
reset role; update players set energy = 100, hp = max_hp, infirmary_until = null where true; set role authenticated;
do $$
declare total bigint; r json;
begin
  select sum(cash) into total from players;
  r := attack('00000000-0000-0000-0000-00000000000b');
  assert (select sum(cash) from players) = total, 'fight with gear moves cash, never creates it';
  raise notice 'PASS fight with gear (%)', r->>'result';
end $$;

-- other players' inventories are private
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from inventory) = 0, 'Bob cannot see Alice''s inventory';
  raise notice 'PASS inventory visibility';
end $$;
reset role;
\echo ECONOMY TESTS PASSED
