\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: gear as single items in five slots (migration 26).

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

delete from listings;
delete from gear;
update players set level = 5, cash = 1000000, solitary_until = null, infirmary_until = null;

-- rarity rolls
do $$
declare g gear; n int;
begin
  g := private.give_gear('00000000-0000-0000-0000-00000000000a', 'brass-knuckles', 0, 'dungeon');
  assert g.strength = 40 and g.speed = 5 and g.defense = 0, 'common gear has the item''s stats';
  for n in 1..200 loop
    g := private.give_gear('00000000-0000-0000-0000-00000000000b', 'brass-knuckles', 4, 'dungeon');
    assert g.strength between 75 and 93, format('legendary strength rolls within 10%% of x2.1, got %s', g.strength);
    assert g.speed between 9 and 12, format('legendary speed rolls within 10%% of x2.1, got %s', g.speed);
    assert g.defense = 0, 'a stat the item doesn''t have stays 0';
    delete from gear where id = g.id;
  end loop;
  g := private.give_gear('00000000-0000-0000-0000-00000000000b', 'bandana', 1, 'dungeon');
  assert g.defense = 3, 'uncommon always beats common by at least 1';
  delete from gear where id = g.id;
  raise notice 'PASS rarity rolls';
end $$;
select pg_temp.expect_error($$select private.give_gear('00000000-0000-0000-0000-00000000000a', 'noodles', 0, 'shop')$$, 'isn''t gear');

-- the bag holds 30 pieces
do $$ begin
  perform private.give_gear('00000000-0000-0000-0000-00000000000b', 'bandana', 0, 'shop') from generate_series(1, 30);
end $$;
select pg_temp.expect_error($$select private.give_gear('00000000-0000-0000-0000-00000000000b', 'bandana', 0, 'shop')$$, 'bag is full');
delete from gear where owner_id = '00000000-0000-0000-0000-00000000000b';

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- five slots, swapping and level
select pg_temp.expect_error(format('select equip_gear(%s)', (select id from gear where item_id = 'brass-knuckles')), 'need level 14');
do $$ begin
  perform buy_item('sock-lock', 1);
  perform buy_item('sock-lock', 1);
  perform buy_item('magazine-vest', 1);
  perform buy_item('bandana', 1);
  perform buy_item('sneakers', 1);
  perform buy_item('lucky-dice', 1);
  assert (select count(*) from gear where item_id = 'sock-lock') = 2, 'shop gear can be bought more than once';
  perform equip_gear(id) from gear where item_id in ('magazine-vest', 'bandana', 'sneakers', 'lucky-dice');
  perform equip_gear((select min(id) from gear where item_id = 'sock-lock'));
  perform equip_gear((select max(id) from gear where item_id = 'sock-lock'));
  assert (select slot from gear where id = (select min(id) from gear where item_id = 'sock-lock')) is null, 'a new weapon swaps out the old one';
  assert (select count(*) from gear where owner_id = auth.uid() and slot is not null) = 5, 'five slots filled';
  raise notice 'PASS five slots';
end $$;
reset role;
do $$
declare base players; e players;
begin
  select * into base from players where name = 'Alice';
  e := private.effective(base);
  -- sock-lock +7 str; magazine vest +4 def; bandana +2 def; sneakers +3 spd; lucky dice +1 str +2 spd
  assert e.strength = base.strength + 8, 'worn gear adds strength';
  assert e.defense = base.defense + 6, 'worn gear adds defense';
  assert e.speed = base.speed + 5, 'worn gear adds speed';
  raise notice 'PASS stats from five slots';
end $$;
set role authenticated;

-- lock and throw away
select pg_temp.expect_error(format('select discard_gear(%s)', (select id from gear where item_id = 'bandana')), 'Take off');
do $$
declare spare bigint := (select min(id) from gear where item_id = 'sock-lock');
begin
  perform lock_gear(spare);
  begin
    perform discard_gear(spare);
    raise exception 'a locked piece was thrown away';
  exception when others then
    assert sqlerrm like '%Unlock%', sqlerrm;
  end;
  perform lock_gear(spare);
  perform discard_gear(spare);
  assert not exists (select 1 from gear where id = spare), 'thrown away';
  raise notice 'PASS lock and throw away';
end $$;

-- other players see what you wear, not what's in your bag
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from gear where owner_id = '00000000-0000-0000-0000-00000000000a') = 5, 'worn gear is visible';
  raise notice 'PASS gear visibility';
end $$;
select pg_temp.expect_error(format('select equip_gear(%s)', (select id from gear where item_id = 'bandana')), 'isn''t yours');
reset role;
do $$ begin
  assert (select count(*) from gear where owner_id = '00000000-0000-0000-0000-00000000000a' and slot is null) = 1, 'the brass knuckles sit in the bag';
end $$;

-- the clan bot sees one name per slot
do $$
declare r json := bot_profile((select discord_id from players where name = 'Alice'));
begin
  assert r->>'weapon' = 'Sock with a padlock', 'bot sees the weapon';
  assert r->>'armor' = 'Magazine vest', 'bot sees the armor';
  assert r->>'head' = 'Bandana' and r->>'feet' = 'Sneakers' and r->>'trinket' = 'Lucky dice', 'bot sees the new slots';
  raise notice 'PASS bot profile gear';
end $$;

\echo GEAR TESTS PASSED
