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

-- hand values
do $$ begin
  assert private.hand_value(array[0, 12]) = 21, 'ace + king is 21';
  assert private.hand_value(array[0, 0, 8]) = 21, 'ace + ace + nine is 21';
  assert private.hand_value(array[12, 11, 0]) = 21, 'king + queen + ace is 21 (ace counts 1)';
  assert private.hand_value(array[12, 11, 1]) = 22, 'king + queen + two busts';
  assert private.hand_value(array[13, 26]) = 12, 'two aces from different suits are soft 12';
  assert private.hand_value(array[9, 22]) = 20, 'ten + ten (other suit) is 20';
  raise notice 'PASS hand values';
end $$;

update players set cash = 1000000, energy = 100, hp = max_hp, solitary_until = null, infirmary_until = null;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

select pg_temp.expect_error($$select blackjack_hit()$$, 'Deal a hand first');
do $$
declare v json;
begin
  v := blackjack_deal(10);
  if not (v->>'finished')::boolean then
    assert (select count(*) from blackjack_hands) = 0, 'the deck table is unreadable from the browser';
    assert json_array_length(v->'dealer_cards') = 1, 'only the dealer''s first card is shown during play';
    assert json_array_length(v->'player_cards') = 2, 'two player cards';
    perform pg_temp.expect_error($q$select blackjack_deal(10)$q$, 'Finish your current hand');
    perform blackjack_stand();
  end if;
  raise notice 'PASS dealing hides the dealer''s hole card';
end $$;

-- play 2000 hands, hitting below 17, and check the books balance and the return is sane
do $$
declare v json; before bigint; net bigint := 0; outcomes jsonb := '{}';
begin
  select cash into before from players where id = auth.uid();
  for i in 1..2000 loop
    v := blackjack_deal(10);
    while not (v->>'finished')::boolean and (v->>'player_value')::int < 17 loop
      v := blackjack_hit();
    end loop;
    if not (v->>'finished')::boolean then v := blackjack_stand(); end if;
    net := net + (v->>'net')::bigint;
    outcomes := jsonb_set(outcomes, array[v->>'outcome'], to_jsonb(coalesce((outcomes->>(v->>'outcome'))::int, 0) + 1));
  end loop;
  assert (select cash from players where id = auth.uid()) = before + net, 'cash matches reported results';
  assert (select count(*) from blackjack_state()) = 1 and blackjack_state() is null, 'no hand left open';
  raise notice 'PASS blackjack: return % over 2000 hands, %', round(100 + net * 100.0 / 20000, 1) || '%', outcomes;
end $$;

-- ---------- market ----------
reset role;
delete from inventory where player_id is not null;
delete from gear where owner_id is not null;
update players set level = 10, cash = 100000 where id is not null;
insert into inventory values ('00000000-0000-0000-0000-00000000000a', 'noodles', 2);
insert into gear (owner_id, item_id, strength, defense, speed, slot, source)
  values ('00000000-0000-0000-0000-00000000000a', 'shiv', 14, 0, 2, 'weapon', 'shop');
set role authenticated;

select pg_temp.expect_error(format('select list_gear(%s, 1000)', (select id from gear where item_id = 'shiv')), 'Take off');
select pg_temp.expect_error($$select list_item('shiv', 1000)$$, 'gear bag');
select pg_temp.expect_error($$select list_item('coffee', 100)$$, 'have any');
select pg_temp.expect_error($$select list_item('noodles', 0)$$, 'between $1');
do $$ begin
  perform equip_gear((select id from gear where item_id = 'shiv'));
  perform lock_gear((select id from gear where item_id = 'shiv'));
end $$;
select pg_temp.expect_error(format('select list_gear(%s, 1000)', (select id from gear where item_id = 'shiv')), 'Unlock');
do $$ begin
  perform lock_gear((select id from gear where item_id = 'shiv'));
  perform list_gear((select id from gear where item_id = 'shiv'), 2000);
  perform list_item('noodles', 100);
  assert (select owner_id from gear where item_id = 'shiv') = auth.uid(), 'listed gear stays with the seller';
  assert (select qty from inventory where item_id = 'noodles') = 1, 'one noodle listed, one kept';
  raise notice 'PASS listing';
end $$;
select pg_temp.expect_error(format('select list_gear(%s, 1000)', (select id from gear where item_id = 'shiv')), 'already listed');
select pg_temp.expect_error(format('select equip_gear(%s)', (select id from gear where item_id = 'shiv')), 'Cancel the listing');
select pg_temp.expect_error(format('select discard_gear(%s)', (select id from gear where item_id = 'shiv')), 'Cancel the listing');
select pg_temp.expect_error(format('select buy_listing(%s)', (select id from listings where item_id = 'shiv')), 'own listing');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare seller_before bigint; buyer_before bigint;
begin
  select cash into seller_before from players where name = 'Alice';
  select cash into buyer_before from players where name = 'Bob';
  perform buy_listing((select id from listings where item_id = 'shiv'));
  perform equip_gear((select id from gear where item_id = 'shiv'));
  assert (select cash from players where name = 'Bob') = buyer_before - 2000, 'buyer pays the price';
  assert (select cash from players where name = 'Alice') = seller_before + 1900, 'seller gets 95%';
  assert (select owner_id from gear where item_id = 'shiv') = auth.uid(), 'buyer gets the gear';
  assert (select count(*) from listings where item_id = 'shiv') = 0, 'the listing is gone';
  raise notice 'PASS buying a listing (house keeps $100)';
end $$;
select pg_temp.expect_error(format('select cancel_listing(%s)', (select id from listings where item_id = 'noodles')), 'isn''t yours');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  perform cancel_listing((select id from listings where item_id = 'noodles'));
  assert (select qty from inventory where item_id = 'noodles' and player_id = auth.uid()) = 2, 'cancelled item returns';
  assert (select count(*) from listings) = 0, 'listing removed';
  raise notice 'PASS cancelling a listing';
end $$;
reset role;
\echo CASINO AND MARKET TESTS PASSED
