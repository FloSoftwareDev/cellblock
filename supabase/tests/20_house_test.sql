\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: stashing gear in a house (migration 28).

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
delete from holdings;
update players set cash = 1000000, level = 10, solitary_until = null, infirmary_until = null, home_id = null;
do $$ begin
  perform private.give_gear('00000000-0000-0000-0000-00000000000a', 'bandana', 0, 'shop') from generate_series(1, 30);
end $$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin perform buy_property('shack-1'); end $$;
select pg_temp.expect_error(format('select stash_gear(%s, 999999)', (select min(id) from gear)), 'isn''t yours');

do $$
declare
  h bigint := (select id from holdings where plot_id = 'shack-1');
  first bigint := (select min(id) from gear);
begin
  perform stash_gear(id, h) from gear where owner_id = auth.uid() order by id limit 5;
  assert (select count(*) from gear where stash_id = h) = 5, 'a shack holds 5';
  perform buy_item('bandana', 1);
  assert (select count(*) from gear where owner_id = auth.uid()) = 31, 'stashed gear makes room in the bag';
  begin
    perform equip_gear(first);
    raise exception 'stashed gear was worn';
  exception when others then
    assert sqlerrm like '%out of your stash%', sqlerrm;
  end;
  raise notice 'PASS stashing';
end $$;
select pg_temp.expect_error(format('select stash_gear(%s, %s)', (select max(id) from gear), (select id from holdings)), 'stash is full');
select pg_temp.expect_error(format('select sell_property(%s)', (select id from holdings)), 'Empty the stash');
do $$ begin perform buy_item('bandana', 1) from generate_series(1, 4); end $$; -- the bag is full again
select pg_temp.expect_error(format('select unstash_gear(%s)', (select min(id) from gear)), 'bag is full');
select pg_temp.expect_error(format('select discard_gear(%s)', (select min(id) from gear)), 'out of your stash');

do $$
declare h bigint := (select id from holdings);
begin
  perform discard_gear(max(id)) from gear where stash_id is null;
  perform discard_gear(max(id)) from gear where stash_id is null;
  perform unstash_gear(id) from gear where stash_id = h order by id limit 2;
  assert (select count(*) from gear where stash_id = h) = 3, 'two taken out';
end $$;
select pg_temp.expect_error(format('select unstash_gear(%s)', (select min(id) from gear where stash_id is not null)), 'bag is full');

-- someone else can't see or touch your stash
select min(id) as stashed from gear where stash_id is not null \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin assert (select count(*) from gear where stash_id is not null) = 0, 'other players can''t see your stash'; end $$;
select pg_temp.expect_error('select unstash_gear(' || :stashed || ')', 'isn''t in your stash');
reset role;
do $$ begin
  raise notice 'PASS taking it out again';
end $$;

\echo HOUSE TESTS PASSED
