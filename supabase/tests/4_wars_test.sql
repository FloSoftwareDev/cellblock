\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after 3_social_test.sql: Alice, Bob and Cara exist and nobody is in a gang.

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

update players set cash = 50000, energy = 100, hp = max_hp, solitary_until = null, infirmary_until = null, gang_id = null;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

select pg_temp.expect_error($$select raid_territory('laundry')$$, 'Join a gang');
do $$ begin
  assert (select count(*) from raid_odds()) = 0, 'no odds without a gang';
  perform create_gang('Alpha', 'AL');
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin perform create_gang('Bravo', 'BR'); end $$;

-- bank
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect_error($$select deposit_to_gang(0)$$, 'at least $1');
select pg_temp.expect_error($$select deposit_to_gang(999999999)$$, 'have that much');
do $$ begin
  perform deposit_to_gang(1000);
  assert (select bank from gangs where tag = 'AL') = 1000, 'deposit lands in the bank';
  perform withdraw_from_gang(400);
  assert (select bank from gangs where tag = 'AL') = 600, 'leader can withdraw';
  raise notice 'PASS gang bank';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin perform join_gang((select id from gangs where tag = 'AL')); end $$;
select pg_temp.expect_error($$select withdraw_from_gang(1)$$, 'Only the gang leader');

-- raid odds and power
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare o record;
begin
  select * into o from raid_odds() where territory_id = 'laundry';
  assert o.defense = 60, 'unowned turf is defended by the guards';
  assert o.chance between 1 and 99, 'odds are a percentage';
  raise notice 'PASS raid odds: attack %, defense %, chance %%%', o.attack, o.defense, o.chance;
end $$;

-- force a win on the laundry room by making Alice very strong, then check ownership and protection
reset role; update players set strength = 100000 where name = 'Alice'; set role authenticated;
do $$
declare r json;
begin
  r := raid_territory('laundry');
  assert (r->>'success')::boolean, 'overwhelming power wins';
  assert (select g.tag from territories t join gangs g on g.id = t.owner_gang_id where t.id = 'laundry') = 'AL', 'turf changes hands';
  assert (select energy from players where name = 'Alice') = 75, 'raid costs 25 energy';
  raise notice 'PASS winning a raid';
end $$;
select pg_temp.expect_error($$select raid_territory('laundry')$$, 'already holds');

-- Bravo can't take it back while it's protected
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect_error($$select raid_territory('laundry')$$, 'protected');

-- a weak raider against a strong gang loses health
reset role;
update players set strength = 1, defense = 1, speed = 1 where name = 'Bob';
update territories set protected_until = null where id = 'laundry';
set role authenticated;
do $$
declare r json; before int;
begin
  select hp into before from players where name = 'Bob';
  r := raid_territory('laundry');
  if not (r->>'success')::boolean then
    assert (select hp from players where name = 'Bob') = before - (select max_hp * 3 / 10 from players where name = 'Bob'), 'failed raid costs 30% health';
  end if;
  raise notice 'PASS raid against a strong gang (%)', r->>'message';
end $$;

-- income: two hours of laundry room is $600
reset role;
update territories set owner_gang_id = (select id from gangs where tag = 'AL'), paid_at = now() - interval '2 hours' where id = 'laundry';
update gangs set bank = 0 where tag = 'AL';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
declare got bigint;
begin
  got := collect_turf();
  assert got = 600, format('two hours of laundry pays 600, got %s', got);
  assert (select bank from gang_standings where tag = 'AL') = 600, 'income lands in the bank';
  assert collect_turf() = 0, 'collecting again right away pays nothing';
  raise notice 'PASS turf income';
end $$;
reset role;
\echo WARS TESTS PASSED
