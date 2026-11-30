\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: Alice and Bob exist.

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

insert into auth.users values ('00000000-0000-0000-0000-00000000000c', '{"full_name": "Cara"}');
update players set cash = 20000, energy = 100, hp = max_hp, solitary_until = null, infirmary_until = null;
update players set level = 5 where name = 'Cara';

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- chat
select pg_temp.expect_error($$select send_message('   ')$$, 'Type a message');
select pg_temp.expect_error($$select send_message(repeat('x', 301))$$, 'at most 300');
do $$ begin
  perform send_message('  hello block  ');
  assert (select body from messages order by id desc limit 1) = 'hello block', 'message is trimmed and saved';
  raise notice 'PASS sending chat';
end $$;
select pg_temp.expect_error($$select send_message('again')$$, 'one message every 3 seconds');
select pg_temp.expect_error($$insert into messages (player_id, body) values (auth.uid(), 'sneaky')$$, 'row-level security');

-- gangs
select pg_temp.expect_error($$select create_gang('x', 'AB')$$, '3 to 24 characters');
select pg_temp.expect_error($$select create_gang('Night Shift', 'a')$$, '2 to 4 letters');
do $$ begin
  perform create_gang('  Night Shift ', 'ns');
  assert (select tag from gangs) = 'NS', 'tag is upper-cased';
  assert (select cash from players where id = auth.uid()) = 15000, 'starting a gang costs 5000';
  assert (select g.leader_id from gangs g) = auth.uid(), 'founder leads';
  raise notice 'PASS creating a gang';
end $$;
select pg_temp.expect_error($$select create_gang('Other', 'OT')$$, 'Leave your gang first');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect_error($$select create_gang('night shift', 'XX')$$, 'name is taken');
select pg_temp.expect_error($$select create_gang('Day Shift', 'ns')$$, 'tag is taken');
do $$ begin
  perform join_gang((select id from gangs));
  raise notice 'PASS joining a gang';
end $$;
select pg_temp.expect_error($$select attack('00000000-0000-0000-0000-00000000000a')$$, 'own gang');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin perform join_gang((select id from gangs)); end $$;
do $$ begin
  assert (select members from gang_standings) = 3, 'standings count members';
  raise notice 'PASS gang standings: % members', (select members from gang_standings);
end $$;

-- the leader leaves: highest level member (Cara, level 5) takes over
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  perform leave_gang();
  assert (select p.name from gangs g join players p on p.id = g.leader_id) = 'Cara', 'highest level member inherits';
  raise notice 'PASS leadership passes on';
end $$;
-- outside the gang, Alice can attack Bob again
do $$ begin
  perform attack('00000000-0000-0000-0000-00000000000b');
  raise notice 'PASS can attack after leaving';
end $$;

-- last members leave: gang is disbanded
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin perform leave_gang(); end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  perform leave_gang();
  assert (select count(*) from gangs) = 0, 'empty gang is disbanded';
  raise notice 'PASS empty gang disbanded';
end $$;
select pg_temp.expect_error($$select leave_gang()$$, 'not in a gang');
reset role;
\echo SOCIAL TESTS PASSED
