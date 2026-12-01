\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a', '{"custom_claims": {"global_name": "Alice"}, "avatar_url": "https://x/a.png"}'),
  ('00000000-0000-0000-0000-00000000000b', '{"full_name": "Bob"}');

-- Runs a statement and asserts it fails with a message containing the expected text.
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

do $$ begin
  assert (select name from players where id = '00000000-0000-0000-0000-00000000000a') = 'Alice', 'discord global name used';
  assert (select name from players where id = '00000000-0000-0000-0000-00000000000b') = 'Bob', 'full_name fallback';
  raise notice 'PASS player creation';
end $$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- permissions
do $$ begin
  update players set cash = 999999;  -- RLS: no update policy, so zero rows change
  assert (select cash from players where id = auth.uid()) = 500, 'players cannot edit their own cash';
  raise notice 'PASS direct writes blocked';
end $$;
select pg_temp.expect_error($$select private.add_xp(auth.uid(), 1000)$$, 'permission denied');

-- crimes
select pg_temp.expect_error($$select commit_crime('warden')$$, 'You need level 15');
select pg_temp.expect_error($$select commit_crime('nope')$$, 'Unknown crime');
do $$
declare r json; before players; after players;
begin
  select * into before from refresh_me();
  r := commit_crime('pickpocket');
  select * into after from players where id = auth.uid();
  assert after.energy = before.energy - 5, 'crime costs energy';
  if (r->>'success')::boolean then
    assert after.cash between before.cash + 10 and before.cash + 40, 'crime pays within range';
    assert after.xp = 5, 'crime gives xp';
  else
    assert after.solitary_until > now(), 'failed crime sends to solitary';
  end if;
  raise notice 'PASS crime: %', r->>'message';
end $$;
reset role;
update players set solitary_until = null, energy = 100 where name = 'Alice';
set role authenticated;

-- solitary blocks actions
reset role; update players set solitary_until = now() + interval '3 minutes' where name = 'Alice'; set role authenticated;
select pg_temp.expect_error($$select commit_crime('pickpocket')$$, 'solitary');
select pg_temp.expect_error($$select play_dice(10, 50)$$, 'solitary');
reset role; update players set solitary_until = null where name = 'Alice'; set role authenticated;

-- training
select pg_temp.expect_error($$select train('magic', 1)$$, 'Unknown stat');
select pg_temp.expect_error($$select train('strength', 21)$$, 'Not enough energy');
do $$
declare before players; after players;
begin
  select * into before from players where id = auth.uid();
  perform train('strength', 4);
  select * into after from players where id = auth.uid();
  assert after.strength = before.strength + 4 and after.energy = before.energy - 20, 'train adds stat and costs energy';
  raise notice 'PASS training';
end $$;

-- level up
reset role; select private.add_xp('00000000-0000-0000-0000-00000000000a', 350); set role authenticated;
do $$
declare p players;
begin
  select * into p from players where id = auth.uid();
  -- 5 or 0 xp from the crime + 350: level 1 needs 100, level 2 needs 200, so level 3
  assert p.level = 3 and p.max_energy = 110 and p.max_hp = 120, format('level up: %s', row_to_json(p));
  raise notice 'PASS level up to %', p.level;
end $$;

-- regen
reset role;
update players set energy = 0, hp = 10, regen_at = now() - interval '11 minutes' where name = 'Alice';
set role authenticated;
do $$
declare p players;
begin
  select * into p from refresh_me();
  assert p.energy = 10 and p.hp = 10 + 2 * 12, format('regen two ticks: energy %s hp %s', p.energy, p.hp);
  assert p.regen_at > now() - interval '2 minutes', 'regen keeps the leftover minute';
  raise notice 'PASS regen';
end $$;

-- fighting
reset role; update players set energy = 100, hp = max_hp where true; set role authenticated;
select pg_temp.expect_error($$select attack(auth.uid())$$, 'yourself');
do $$
declare r json; a players; b players; total_before bigint; total_after bigint;
begin
  select sum(cash) into total_before from players;
  r := attack('00000000-0000-0000-0000-00000000000b');
  select * into a from players where name = 'Alice';
  select * into b from players where name = 'Bob';
  select sum(cash) into total_after from players;
  assert total_before = total_after, 'fight moves cash, never creates it';
  assert a.energy = 100 - 10, 'fight costs 10 energy';
  if r->>'result' = 'win' then
    assert b.hp = 0 and b.infirmary_until > now(), 'loser goes to infirmary';
  elsif r->>'result' = 'loss' then
    assert a.hp = 0 and a.infirmary_until > now(), 'loser goes to infirmary';
  end if;
  assert json_array_length(r->'rounds') between 1 and 40, 'rounds logged';
  raise notice 'PASS fight (%): %', r->>'result', r->>'message';
end $$;

-- casino
reset role; update players set cash = 1000000, infirmary_until = null, hp = max_hp where name = 'Alice'; set role authenticated;
select pg_temp.expect_error($$select play_slots(0)$$, 'minimum bet is $1');
select pg_temp.expect_error($$select play_slots(1000001)$$, 'maximum bet is');
select pg_temp.expect_error($$select play_dice(10, 99)$$, 'between 2 and 95');
do $$
declare r json; before bigint; after bigint; net bigint := 0;
begin
  select cash into before from players where id = auth.uid();
  for i in 1..3000 loop
    r := play_slots(10);
    net := net + (r->>'net')::bigint;
  end loop;
  select cash into after from players where id = auth.uid();
  assert after = before + net, 'slots balance matches reported results';
  raise notice 'PASS slots: return %', round(100 + net * 100.0 / 30000, 1) || '% over 3000 spins';
  net := 0;
  for i in 1..3000 loop
    r := play_dice(10, 50);
    net := net + (r->>'net')::bigint;
  end loop;
  raise notice 'PASS dice: return %', round(100 + net * 100.0 / 30000, 1) || '% over 3000 rolls';
end $$;

-- events are private
do $$ begin
  assert (select count(*) from events where player_id <> auth.uid()) = 0, 'only own events visible';
  assert (select count(*) from events) > 0, 'own events visible';
  raise notice 'PASS events visibility';
end $$;

reset role;
set request.jwt.claim.sub = '';
set role anon;
select pg_temp.expect_error($$select refresh_me()$$, 'permission denied');
reset role;
\echo GAME TESTS PASSED
