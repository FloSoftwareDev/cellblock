\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after the earlier tests: the backpack (migration 21). Food has to be carried: 3 in your pockets, 10 in a backpack.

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

create function pg_temp.food(who text) returns int language sql as $$
  select coalesce(sum(inv.qty), 0)::int from inventory inv join items i on i.id = inv.item_id join players p on p.id = inv.player_id
  where p.name = who and i.kind = 'food';
$$;
create function pg_temp.has(who text, item text) returns int language sql as $$
  select coalesce(sum(inv.qty), 0)::int from inventory inv join players p on p.id = inv.player_id
  where p.name = who and inv.item_id = item;
$$;
grant execute on function pg_temp.food(text), pg_temp.has(text, text) to authenticated;

-- known starting point: no food, no backpack, plenty of cash
delete from listings where true;
delete from inventory where item_id in (select id from items where kind in ('food', 'bag'));
update players set cash = 100000, level = 10, energy = 10, max_energy = 100, solitary_until = null, infirmary_until = null
  where name in ('Alice', 'Bob');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- pockets: 3 food
select buy_item('noodles', 2);
select buy_item('coffee', 1);
select pg_temp.expect_error($$select buy_item('noodles', 1)$$, 'pockets only hold 3');
do $$ begin
  assert pg_temp.food('Alice') = 3, 'pockets hold 3 food';
  raise notice 'PASS pockets hold 3 food';
end $$;
-- other things aren't limited
select buy_item('bandages', 20);
do $$ begin
  assert pg_temp.has('Alice', 'bandages') >= 20, 'medical supplies are not limited';
  raise notice 'PASS medical is not limited';
end $$;

-- the backpack: 10 food, one per player
select buy_item('backpack', 1);
select pg_temp.expect_error($$select buy_item('backpack', 1)$$, 'only own one');
select buy_item('noodles', 7);
select pg_temp.expect_error($$select buy_item('coffee', 1)$$, 'backpack is full: 10 of 10');
do $$ begin
  assert pg_temp.food('Alice') = 10, 'a backpack holds 10 food';
  assert (select cash from players where name = 'Alice') = 100000 - 2 * 60 - 150 - 20 * 80 - 500 - 7 * 60, 'paid for what she got';
  raise notice 'PASS backpack holds 10 food';
end $$;

-- eating makes room
select use_item('noodles');
select buy_item('coffee', 1);
do $$ begin
  assert pg_temp.food('Alice') = 10, 'eating one made room for one';
  raise notice 'PASS eating makes room';
end $$;

-- the market respects the limit too
reset role;
update players set energy = 10 where name = 'Bob';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select buy_item('noodles', 1);
select list_item('noodles', 50);
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect_error(format('select buy_listing(%s)', (select id from listings limit 1)), 'backpack is full');

-- can't sell the backpack while carrying more than the pockets hold
select pg_temp.expect_error($$select list_item('backpack', 100)$$, 'Eat or sell some');
reset role;
update players set energy = 0, max_energy = 1000 where name = 'Alice';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  while pg_temp.food('Alice') > 3 loop
    perform use_item((select inv.item_id from inventory inv join items i on i.id = inv.item_id
                      where inv.player_id = '00000000-0000-0000-0000-00000000000a' and i.kind = 'food' and inv.qty > 0 limit 1));
  end loop;
end $$;
select list_item('backpack', 100);
do $$ begin
  assert pg_temp.has('Alice', 'backpack') = 0, 'backpack listed';
  raise notice 'PASS backpack can only be sold when the food fits in your pockets';
end $$;
select pg_temp.expect_error(format('select buy_listing(%s)', (select id from listings where item_id = 'noodles')), 'pockets only hold 3');

-- someone who already carries more keeps it, but can't buy more food
reset role;
insert into inventory (player_id, item_id, qty) values ('00000000-0000-0000-0000-00000000000b', 'coffee', 25)
  on conflict (player_id, item_id) do update set qty = 25;
update players set energy = 0 where name = 'Bob';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select use_item('coffee');
select pg_temp.expect_error($$select buy_item('noodles', 1)$$, 'pockets only hold 3');
do $$ begin
  assert pg_temp.has('Bob', 'coffee') = 24, 'an old stockpile is kept and can be eaten';
  raise notice 'PASS old stockpiles are kept';
end $$;
reset role;
reset request.jwt.claim.sub;
select 'BACKPACK TESTS PASSED';
