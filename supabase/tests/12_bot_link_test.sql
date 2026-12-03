\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: the bot's activity feed and cash exchange (migration 17).
-- The feed is checked by playing the real game functions, so if one of their messages is reworded, this fails.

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
grant execute on function pg_temp.expect_error(text, text) to anon, authenticated, service_role;

create function pg_temp.feed_count(k text) returns int language sql as $$
  select count(*)::int from city_feed where kind = k and player_id = '00000000-0000-0000-0000-00000000000a';
$$;

delete from city_feed where true;
update players set discord_id = '111111111111111111', level = 12, energy = 100000, max_energy = 100000, hp = 100, max_hp = 100,
  cash = 1000, solitary_until = null, infirmary_until = null, gang_id = null, strength = 100000, speed = 100000,
  job_id = 'coffee', job_shifts = 4, shift_at = null where name = 'Alice';
update players set discord_id = '222222222222222222', cash = 5000, hp = 100, solitary_until = null, infirmary_until = null,
  gang_id = null, strength = 1, defense = 1, speed = 1 where name = 'Bob';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- shifts and promotions
do $$ begin
  perform work_shift();
  assert pg_temp.feed_count('shift') = 1, 'a shift goes in the feed';
  assert (select data->>'job_id' from city_feed where kind = 'shift') = 'coffee', 'shift job';
  assert (select (data->>'shifts')::int from city_feed where kind = 'shift') = 5, 'shift count';
  assert pg_temp.feed_count('promotion') = 1, 'the promotion goes in the feed';
  assert (select data->>'title' from city_feed where kind = 'promotion') = 'Worker', 'promotion title';
  raise notice 'PASS feed: shifts and promotions';
end $$;

-- fishing: every catch, and records
insert into inventory (player_id, item_id, qty) values ('00000000-0000-0000-0000-00000000000a', 'worms', 200)
  on conflict (player_id, item_id) do update set qty = 200;
update players set rod_id = 'bamboo-rod' where name = 'Alice';
delete from fish_records where true;
do $$ declare n int := 0; tries int := 0; r json; begin
  while n < 3 and tries < 200 loop
    r := go_fishing('lake');
    tries := tries + 1;
    if (r->>'caught')::boolean then n := n + 1; end if;
  end loop;
  assert n = 3, 'caught 3 fish';
  assert pg_temp.feed_count('catch') = 3, 'every catch goes in the feed';
  assert (select count(*) from city_feed where kind = 'catch' and data ? 'rarity' and data ? 'kg' and data ? 'fish') = 3, 'catch details';
  assert pg_temp.feed_count('record') >= 1, 'the first catch of a fish is a record';
  raise notice 'PASS feed: catches and records';
end $$;

-- fights
do $$ declare r json; begin
  r := attack('00000000-0000-0000-0000-00000000000b');
  assert pg_temp.feed_count('fight') = 1, 'a won fight goes in the feed: %', r;
  assert (select data->>'target' from city_feed where kind = 'fight') = 'Bob', 'fight target';
  raise notice 'PASS feed: fights';
end $$;

-- heists, and getting caught
do $$ declare tries int := 0; begin
  while (pg_temp.feed_count('heist') = 0 or pg_temp.feed_count('busted') = 0) and tries < 300 loop
    update players set solitary_until = null, cash = 1000 where name = 'Alice';
    perform city_action('heist');
    tries := tries + 1;
  end loop;
  assert pg_temp.feed_count('heist') >= 1, 'a heist goes in the feed';
  assert (select (data->>'cash')::bigint from city_feed where kind = 'heist' limit 1) between 4000 and 15000, 'heist cash';
  assert pg_temp.feed_count('busted') >= 1, 'getting caught goes in the feed';
  assert (select (data->>'minutes')::int from city_feed where kind = 'busted' limit 1) = 45, 'jail minutes';
  update players set solitary_until = null where name = 'Alice';
  raise notice 'PASS feed: heists';
end $$;

-- jailbreaks
update players set solitary_until = now() + interval '1 hour', tunnel = 100 where name = 'Alice';
do $$ begin
  perform escape_prison();
  assert pg_temp.feed_count('jailbreak') = 1, 'a jailbreak goes in the feed';
  raise notice 'PASS feed: jailbreaks';
end $$;

-- turf raids
update players set gang_id = (select id from gangs order by created_at limit 1), energy = 100000 where name = 'Alice';
update territories set owner_gang_id = null, protected_until = null where true;
do $$ declare tries int := 0; t text; begin
  for t in select id from territories order by sort loop
    exit when pg_temp.feed_count('turf') > 0;
    perform raid_territory(t);
    tries := tries + 1;
  end loop;
  assert pg_temp.feed_count('turf') >= 1, 'a turf raid goes in the feed';
  raise notice 'PASS feed: turf (% raids)', tries;
end $$;
update players set gang_id = null where name = 'Alice';
reset request.jwt.claim.sub;

-- only the bot's secret key can read the feed
set role anon;
select pg_temp.expect_error($$select bot_feed(0)$$, 'permission denied');
reset role;
set role authenticated;
select pg_temp.expect_error($$select bot_feed(0)$$, 'permission denied');
select pg_temp.expect_error($$select bot_exchange('111111111111111111', 100, 10, 'ref-hack-0001')$$, 'permission denied');
reset role;

do $$ begin perform set_config('test.feed_n', (select count(*) from city_feed)::text, false); end $$;
set role service_role;
do $$ declare r json; first_id bigint; begin
  r := bot_feed(0);
  assert json_array_length(r) = current_setting('test.feed_n')::int, 'whole feed';
  assert r->0->>'discord_id' = '111111111111111111' and r->0->>'name' = 'Alice', 'feed has discord id and name';
  first_id := (r->0->>'id')::bigint;
  assert json_array_length(bot_feed(first_id)) = json_array_length(r) - 1, 'after_id skips what the bot has seen';
  assert json_array_length(bot_feed(0, 2)) = 2, 'size limit';
  raise notice 'PASS bot_feed';
end $$;

-- the exchange
reset role;
update players set cash = 1000, solitary_until = null, infirmary_until = null where name = 'Alice';
update settings set bot_exchange_open = true, bot_exchange_daily = 3000 where id = 1;
delete from bot_transfers where true;
set role service_role;
do $$ declare r json; begin
  r := bot_exchange('111111111111111111', 2000, 200, 'xp2cash-000001');
  assert (r->>'repeat')::boolean = false and (r->>'balance')::bigint = 3000, 'cash added';
  r := bot_exchange('111111111111111111', 2000, 200, 'xp2cash-000001');
  assert (r->>'repeat')::boolean = true and (r->>'balance')::bigint = 3000, 'a repeat changes nothing';
  r := bot_exchange('111111111111111111', -500, 100, 'cash2xp-000001');
  assert (r->>'balance')::bigint = 2500, 'cash taken';
  r := bot_exchange_status('111111111111111111');
  assert (r->>'in_left')::bigint = 1000 and (r->>'out_left')::bigint = 2500, 'limits left each way';
  assert bot_exchange_status('999') is null, 'unknown player has no status';
  raise notice 'PASS exchange';
end $$;
select pg_temp.expect_error($$select bot_exchange('111111111111111111', 1500, 150, 'xp2cash-000002')$$, 'Daily exchange limit');
select pg_temp.expect_error($$select bot_exchange('111111111111111111', -999999, 1, 'cash2xp-000002')$$, 'only have');
select pg_temp.expect_error($$select bot_exchange('999', 100, 10, 'xp2cash-000003')$$, 'hasn''t played');
select pg_temp.expect_error($$select bot_exchange('111111111111111111', 100, 10, 'short')$$, 'needs a ref');
select pg_temp.expect_error($$select bot_exchange('111111111111111111', 0, 0, 'xp2cash-000004')$$, 'Nothing to exchange');
reset role;
update players set solitary_until = now() + interval '10 minutes' where name = 'Alice';
set role service_role;
select pg_temp.expect_error($$select bot_exchange('111111111111111111', 100, 10, 'xp2cash-000005')$$, 'in jail');
reset role;
update players set solitary_until = null where name = 'Alice';
update settings set bot_exchange_open = false where id = 1;
set role service_role;
select pg_temp.expect_error($$select bot_exchange('111111111111111111', 100, 10, 'xp2cash-000006')$$, 'closed');
reset role;
update settings set bot_exchange_open = true, bot_exchange_daily = 50000 where id = 1;
do $$ begin
  assert (select count(*) from bot_transfers) = 2, 'only the two good transfers were kept';
  assert (select count(*) from events where player_id = '00000000-0000-0000-0000-00000000000a' and text like 'Exchanged%') = 2,
    'exchanges show in the player''s activity';
  raise notice 'PASS exchange errors';
end $$;
select 'BOT LINK TESTS PASSED';
