\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: woodcutting (migration 25).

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

-- ranks
do $$ begin
  assert (private.wood_rank(0)).title = 'Greenhorn', 'start as a greenhorn';
  assert (private.wood_rank(24)).title = 'Greenhorn', 'still a greenhorn at 24 logs';
  assert (private.wood_rank(25)).bonus = 25, 'woodcutter at 25 logs';
  assert (private.wood_rank(299)).title = 'Lumberjack', 'lumberjack below 300';
  assert (private.wood_rank(5000)).bonus = 100, 'timber boss tops out';
  raise notice 'PASS wood ranks';
end $$;

-- known starting point: no axe, plenty of cash and energy
delete from inventory where item_id in (select id from items where kind = 'axe');
update players set cash = 100000, level = 3, energy = 100, max_energy = 100, solitary_until = null, infirmary_until = null,
  logs_chopped = 0, chop_at = null where name = 'Alice';

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

select pg_temp.expect_error('select chop_wood()', 'You need an axe');
select pg_temp.expect_error($$select buy_item('felling-axe', 1)$$, 'level 4');
select buy_item('hatchet', 1);
select pg_temp.expect_error($$select buy_item('hatchet', 1)$$, 'only own one');

-- a chop: 10 energy, $25-50 with a hatchet as a greenhorn, one log
do $$
declare r json;
begin
  r := chop_wood();
  assert (r->>'pay')::int between 25 and 50, 'greenhorn hatchet pay: ' || (r->>'pay');
  assert (r->>'logs')::int = 1, 'one log chopped';
  assert (select energy from players where name = 'Alice') = 90, 'chopping costs 10 energy';
  assert (select cash from players where name = 'Alice') = 100000 - 150 + (r->>'pay')::int, 'the log is paid';
  raise notice 'PASS chop';
end $$;
-- once a minute
select pg_temp.expect_error('select chop_wood()', 'arms need a rest');

-- the best axe is used and the rank bonus applies; the rank-up is a promotion in the bot's feed
reset role;
update players set level = 10, chop_at = null, logs_chopped = 24 where name = 'Alice';
set role authenticated;
select buy_item('chainsaw', 1);
do $$
declare r json;
begin
  r := chop_wood();
  -- chainsaw +60%, still a greenhorn for this log: round($25-50 x 1.6)
  assert (r->>'pay')::int between 40 and 80, 'chainsaw pay: ' || (r->>'pay');
  assert (r->>'promoted')::boolean and r->>'rank' = 'Woodcutter', 'promoted at 25 logs';
  raise notice 'PASS best axe and promotion';
end $$;
reset role;
do $$ begin
  assert (select data->>'title' from city_feed where kind = 'promotion' order by id desc limit 1) = 'Woodcutter', 'rank-up in the feed';
  assert (select data->>'job' from city_feed where kind = 'promotion' order by id desc limit 1) = 'woods', 'at the woods';
  raise notice 'PASS woodcutting promotion in the feed';
end $$;

-- the woodcutter bonus: +25% on top of the chainsaw
update players set chop_at = null where name = 'Alice';
set role authenticated;
do $$
declare r json;
begin
  r := chop_wood();
  assert (r->>'pay')::int between 50 and 100, 'woodcutter chainsaw pay: ' || (r->>'pay');
  assert not (r->>'promoted')::boolean, 'no promotion at 26 logs';
end $$;

-- out of energy, or locked up
reset role;
update players set chop_at = null, energy = 5 where name = 'Alice';
set role authenticated;
select pg_temp.expect_error('select chop_wood()', 'Not enough energy');
reset role;
update players set energy = 100, solitary_until = now() + interval '5 minutes' where name = 'Alice';
set role authenticated;
select pg_temp.expect_error('select chop_wood()', 'jail');
reset role;
update players set solitary_until = null where name = 'Alice';
select 'WOODCUTTING TESTS PASSED';
