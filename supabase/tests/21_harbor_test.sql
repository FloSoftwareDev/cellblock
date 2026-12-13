\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: the harbor's houses and the pawn shop (migration 29).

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
  perform private.give_gear('00000000-0000-0000-0000-00000000000a', 'bandana', 0, 'shop') from generate_series(1, 4);
end $$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- the new houses are on the market and can be bought
do $$ begin
  assert json_array_length(realty_market()->'plots') >= 26, 'ten more houses';
  perform buy_property('harbor-shack-1');
  assert (select count(*) from holdings where plot_id = 'harbor-shack-1') = 1, 'bought a harbor house';
end $$;

-- pawning: half the shop price, and gone from the bag
do $$
declare
  g bigint := (select min(id) from gear where owner_id = auth.uid());
  before bigint := (select cash from players where id = auth.uid());
  half bigint := (select price / 2 from items where id = 'bandana');
begin
  perform pawn_gear(g);
  assert (select cash from players where id = auth.uid()) = before + half, 'paid half the shop price';
  assert not exists (select 1 from gear where id = g), 'the pawnbroker keeps it';
end $$;

-- not what you wear, lock, list or stash
select min(id) as g from gear where owner_id = auth.uid() \gset
do $$ begin perform equip_gear((select min(id) from gear where owner_id = auth.uid())); end $$;
select pg_temp.expect_error('select pawn_gear(' || :g || ')', 'Take off');
do $$ begin perform equip_gear((select min(id) from gear where owner_id = auth.uid())); end $$;
do $$ begin perform lock_gear((select min(id) from gear where owner_id = auth.uid())); end $$;
select pg_temp.expect_error('select pawn_gear(' || :g || ')', 'Unlock');
do $$ begin perform lock_gear((select min(id) from gear where owner_id = auth.uid())); end $$;
do $$ begin perform stash_gear((select min(id) from gear where owner_id = auth.uid()), (select id from holdings where plot_id = 'harbor-shack-1')); end $$;
select pg_temp.expect_error('select pawn_gear(' || :g || ')', 'stash');

-- nor someone else's
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect_error('select pawn_gear(' || :g || ')', 'isn''t');
reset role;

\echo HARBOR TESTS PASSED
