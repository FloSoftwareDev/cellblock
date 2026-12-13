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

update players set cash = 1000000, level = 10, energy = 1000, max_energy = 1000, hp = 10, max_hp = 200,
  solitary_until = null, infirmary_until = null, home_id = null, nap_at = null where name = 'Alice';
delete from holdings where true;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- buying
select pg_temp.expect_error($$select buy_property('castle')$$, 'Unknown house');
do $$ declare m json; before bigint; price bigint; begin
  m := realty_market();
  assert (m->>'index')::numeric between 0.85 and 1.15, 'housing index in range';
  assert json_array_length(m->'plots') = 82, 'eighty-two houses on the map';
  price := (select (x->>'price')::bigint from json_array_elements(m->'plots') x where x->>'id' = 'starter-1');
  select cash into before from players where id = auth.uid();
  perform buy_property('starter-1');
  assert (select cash from players where id = auth.uid()) = before - price, 'paid today''s price';
  assert json_array_length(realty_market()->'holdings') = 1, 'owned';
  assert (select (x->>'mine')::boolean from json_array_elements(realty_market()->'plots') x where x->>'id' = 'starter-1'), 'shows as mine';
end $$;
select pg_temp.expect_error($$select buy_property('starter-1')$$, 'isn''t for sale');

-- rent piles up for at most 3 days, and none on the place you live in
reset role;
update holdings set collected_at = now() - interval '10 days' where true;
set role authenticated;
do $$ declare before bigint; r json; begin
  select cash into before from players where id = auth.uid();
  r := collect_rent();
  assert (r->>'cash')::bigint = 360, format('3 days of 0.8%% of $15,000 is $360, got %s', r->>'cash');
end $$;
select pg_temp.expect_error($$select collect_rent()$$, 'No rent to collect yet');
do $$ declare h bigint := (select id from holdings limit 1); begin
  perform move_in(h);
  assert (select home_id from players where id = auth.uid()) = h, 'moved in';
end $$;
reset role; update holdings set collected_at = now() - interval '2 days' where true; set role authenticated;
select pg_temp.expect_error($$select collect_rent()$$, 'No rent to collect yet');

-- the bot's profile shows the house, and that it's home
do $$ declare hs json := bot_profile((select discord_id from players where id = auth.uid()))->'houses'; begin
  assert json_array_length(hs) = 1 and hs->0->>'address' = '12 Hill Road' and (hs->0->>'home')::boolean, 'bot profile lists the home';
  assert hs->0->'paid' is null, 'what was paid stays private';
end $$;

-- naps at home restore twice as much
do $$ begin
  perform nap();
  assert (select hp from players where id = auth.uid()) = 110, 'home nap: +50% health';
end $$;

-- selling
do $$ declare before bigint; m json; v bigint; begin
  m := realty_market();
  v := (m->'holdings'->0->>'value')::bigint;
  select cash into before from players where id = auth.uid();
  perform sell_property((m->'holdings'->0->>'id')::bigint);
  assert (select cash from players where id = auth.uid()) = before + v, 'sold for today''s value (rent stopped while living there)';
  assert (select home_id is null from players where id = auth.uid()), 'selling your home moves you out';
end $$;
select pg_temp.expect_error($$select sell_property(999999)$$, 'isn''t yours');
reset role; update players set cash = 100000000 where name = 'Alice'; set role authenticated;
do $$ declare pl text; begin
  for pl in select id from plots order by sort limit 10 loop perform buy_property(pl); end loop;
end $$;
select pg_temp.expect_error($$select buy_property('beach-3')$$, 'at most 10');
-- another player sees the owner on the map
reset role; update players set solitary_until = null, infirmary_until = null, cash = 100000000 where name = 'Bob';
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select x->>'owner' from json_array_elements(realty_market()->'plots') x where x->>'id' = 'tower') = 'Alice', 'owner shows';
end $$;
select pg_temp.expect_error($$select buy_property('tower')$$, 'isn''t for sale');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- the fish market
reset role;
delete from catches where player_id = '00000000-0000-0000-0000-00000000000a';
insert into catches (player_id, fish_id, kg, value) values
  ('00000000-0000-0000-0000-00000000000a', 'goldfish', 0.2, 100),
  ('00000000-0000-0000-0000-00000000000a', 'goldfish', 0.2, 100),
  ('00000000-0000-0000-0000-00000000000a', 'marlin', 100, 8000);
do $$ declare slot bigint := private.market_slot(now()); begin
  assert private.market_mult(slot, 0) between 0.5 and 1.5, 'multipliers in range';
  assert (select count(distinct private.wanted_spot(slot, v)) from vendors v where v.follows_market) = 3, 'vendors want different spots';
end $$;
set role authenticated;
select pg_temp.expect_error($$select market_sell('nobody', null)$$, 'Unknown vendor');
do $$ declare m json; quote bigint; before bigint; begin
  m := fish_market();
  assert json_array_length(m->'vendors') = 4, 'four vendors';
  assert json_array_length(m->'rarities') = 4, 'four rarities';
  quote := (select (q->>'total')::bigint from json_array_elements(m->'quotes') q where q->>'vendor' = 'salty' and q->>'fish_id' = 'goldfish');
  select cash into before from players where id = auth.uid();
  perform market_sell('salty', 'goldfish');
  assert (select cash from players where id = auth.uid()) = before + quote, 'paid what was quoted';
  assert (select count(*) from catches where player_id = auth.uid()) = 1, 'only the goldfish were sold';
  quote := (select (q->>'total')::bigint from json_array_elements(m->'quotes') q where q->>'vendor' = 'cannery' and q->>'fish_id' = 'marlin');
  assert quote = 7200, 'the cannery pays 90%';
end $$;
reset role;
select 'REALTY AND FISH MARKET TESTS PASSED';
