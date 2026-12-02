\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: Alice, Bob and Cara exist.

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

-- Discord ids: new players get theirs from the login
insert into auth.users values ('00000000-0000-0000-0000-00000000000d', '{"full_name": "Dee", "provider_id": "123456789012345678"}');
do $$ begin
  assert (select discord_id from players where name = 'Dee') = '123456789012345678', 'discord id stored for new players';
  raise notice 'PASS discord id on sign-up';
end $$;

delete from inventory;
update players set cash = 100000, level = 10, energy = 100, hp = max_hp, solitary_until = null, infirmary_until = null,
  weapon_id = null, armor_id = null, rod_id = null;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

select pg_temp.expect_error($$select go_fishing('lake')$$, 'Equip a fishing rod');
do $$ begin
  perform buy_item('bamboo-rod', 1);
  perform equip_item('bamboo-rod');
end $$;
select pg_temp.expect_error($$select buy_item('bamboo-rod', 1)$$, 'only own one');
select pg_temp.expect_error($$select list_item('bamboo-rod', 500)$$, 'Take off');
select pg_temp.expect_error($$select go_fishing('lake')$$, 'out of bait');

-- best bait is used first
do $$
declare r json;
begin
  perform buy_item('bread', 3);
  perform buy_item('glow-lure', 1);
  r := go_fishing('lake');
  assert r->>'bait' = 'Glowing lure', 'the best bait goes on the hook first';
  assert (select qty from inventory where item_id = 'glow-lure') = 0, 'bait is used up';
  assert (select energy from players where id = auth.uid()) = 90, 'a cast costs 10 energy';
  raise notice 'PASS casting uses the best bait (%)', r->>'message';
end $$;

-- lots of casts: books balance, rarer fish show up, records are kept
reset role;
update players set energy = 100000, max_energy = 100000 where name = 'Alice';
insert into inventory values ('00000000-0000-0000-0000-00000000000a', 'worms', 400)
  on conflict on constraint inventory_pkey do update set qty = 400;
set role authenticated;
do $$
declare r json; caught int := 0; rare int := 0; before int := (select count(*) from catches);
begin
  for i in 1..400 loop
    r := go_fishing('lake');
    if (r->>'caught')::boolean then
      caught := caught + 1;
      if (r->>'rarity')::int >= 2 then rare := rare + 1; end if;
    end if;
  end loop;
  assert caught between 200 and 360, format('bite rate looks wrong: %s of 400', caught);
  assert (select count(*) from catches) = before + caught, 'every catch is in the tank';
  assert (select count(*) from fish_records) >= 3, 'records are kept';
  assert (select bool_and(kg between f.min_kg and f.max_kg) from catches c join fish f on f.id = c.fish_id), 'weights are within range';
  raise notice 'PASS 400 casts: % caught, % rare or better, % species with records', caught, rare, (select count(*) from fish_records);
end $$;

-- selling
do $$
declare before bigint; tank bigint;
begin
  select cash into before from players where id = auth.uid();
  select sum(round(value * 0.9)) into tank from catches;
  perform market_sell('cannery', 'minnow');
  assert (select count(*) from catches where fish_id = 'minnow') = 0, 'selling one kind removes only that kind';
  perform market_sell('cannery', null);
  assert (select count(*) from catches) = 0, 'sell all empties the tank';
  assert (select cash from players where id = auth.uid()) = before + tank, 'the cannery pays a steady 90%';
  assert (select count(*) from fish_records) >= 3, 'records survive selling';
  raise notice 'PASS selling fish for $%', tank;
end $$;
select pg_temp.expect_error($$select market_sell('cannery', null)$$, 'No fish to sell');

-- other players can't see your tank, but everyone sees records
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from fish_records) >= 3, 'records are public';
  raise notice 'PASS record board is public';
end $$;

-- roulette
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect_error($$select play_roulette(10, 'number', 37)$$, '0 to 36');
select pg_temp.expect_error($$select play_roulette(10, 'dozen', 4)$$, '1, 2 or 3');
select pg_temp.expect_error($$select play_roulette(10, 'purple', null)$$, 'Unknown bet');
do $$
declare r json; before bigint; net bigint := 0; ok boolean := true;
begin
  select cash into before from players where id = auth.uid();
  for i in 1..1500 loop
    r := play_roulette(10, 'red', null);
    net := net + (r->>'net')::bigint;
    if (r->>'won')::boolean <> ((r->>'color') = 'red') then ok := false; end if;
    r := play_roulette(10, 'number', 17);
    net := net + (r->>'net')::bigint;
    if (r->>'won')::boolean and (r->>'payout')::int <> 360 then ok := false; end if;
  end loop;
  assert ok, 'payouts match the spin';
  assert (select cash from players where id = auth.uid()) = before + net, 'cash matches reported results';
  raise notice 'PASS roulette: return % over 3000 bets', round(100 + net * 100.0 / 30000, 1) || '%';
end $$;
reset role;
\echo FISHING AND ROULETTE TESTS PASSED
