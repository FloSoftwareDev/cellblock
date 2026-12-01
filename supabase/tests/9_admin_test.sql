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

update players set cash = 1000, energy = 1, hp = 1, is_admin = false, escaped_at = null,
  solitary_until = now() + interval '1 hour', infirmary_until = now() + interval '1 hour' where name = 'Bob';
update players set cash = 1000, is_admin = false, solitary_until = null, infirmary_until = null, escaped_at = null where name = 'Alice';
set role authenticated;

-- non-admins are refused, and can't read the log
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect_error($$select public.admin_grant_cash('00000000-0000-0000-0000-00000000000a', 5000)$$, 'Admins only');
select pg_temp.expect_error($$select public.admin_set_casino(true, 1, 10)$$, 'Admins only');
select pg_temp.expect_error($$select public.admin_set_admin('00000000-0000-0000-0000-00000000000a', true)$$, 'Admins only');
do $$ begin assert (select count(*) from admin_log) = 0, 'log hidden from non-admins'; end $$;
update players set is_admin = true where name = 'Alice';
do $$ begin assert not (select is_admin from players where name = 'Alice'), 'players cannot make themselves admin'; end $$;

reset role;
update players set is_admin = true where name = 'Alice';
set role authenticated;

do $$
declare bob uuid := '00000000-0000-0000-0000-00000000000b';
begin
  -- cash: give, take, never below zero
  perform public.admin_grant_cash(bob, 500);
  assert (select cash from players where id = bob) = 1500, 'gave cash';
  perform public.admin_grant_cash(bob, -200);
  assert (select cash from players where id = bob) = 1300, 'took cash';
  perform public.admin_grant_cash(bob, -999999);
  assert (select cash from players where id = bob) = 0, 'cash floors at zero';

  -- everyone
  perform public.admin_grant_cash_all(100);
  assert (select cash from players where id = bob) = 100, 'everyone got cash (bob)';
  assert (select cash from players where name = 'Alice') = 1100, 'everyone got cash (alice)';

  -- release and refill
  perform public.admin_release(bob);
  assert (select solitary_until is null and infirmary_until is null from players where id = bob), 'released';
  perform public.admin_refill(bob);
  assert (select energy = max_energy and hp = max_hp from players where id = bob), 'refilled';

  -- admins
  perform public.admin_set_admin(bob, true);
  assert (select is_admin from players where id = bob), 'bob is an admin';
  perform public.admin_set_admin(bob, false);
  assert not (select is_admin from players where id = bob), 'bob is not an admin';

  assert (select count(*) from admin_log) = 8, 'every action logged';
end $$;
select pg_temp.expect_error($$select public.admin_set_admin('00000000-0000-0000-0000-00000000000a', false)$$, 'own admin rights');
select pg_temp.expect_error($$select public.admin_grant_cash('00000000-0000-0000-0000-00000000000b', 0)$$, 'Enter an amount');

-- casino limits apply to every game
select pg_temp.expect_error($$select public.admin_set_casino(true, 50, 10)$$, 'below the minimum');
select public.admin_set_casino(true, 20, 100);
select pg_temp.expect_error($$select public.play_slots(10)$$, 'minimum bet is $20');
select pg_temp.expect_error($$select public.play_dice(101, 50)$$, 'maximum bet is $100');
select pg_temp.expect_error($$select public.poker_deal(500)$$, 'maximum bet is $100');
do $$ begin perform public.play_slots(20); end $$;
select public.admin_set_casino(false, 20, 100);
select pg_temp.expect_error($$select public.play_slots(20)$$, 'casino is closed');
select public.admin_set_casino(true, 1, 1000000);
select pg_temp.expect_error($$select public.play_slots(50000)$$, 'have that much');

reset role;
select 'ADMIN TESTS PASSED';
