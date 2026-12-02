\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- Runs after 6_fishing_roulette_test.sql.

update players set energy = 1000, max_energy = 1000, gang_id = null, solitary_until = null, infirmary_until = null, rod_id = 'bamboo-rod'
  where name = 'Alice';
insert into inventory values ('00000000-0000-0000-0000-00000000000a', 'worms', 50)
  on conflict on constraint inventory_pkey do update set qty = 50;
update players set fish_caught = 0, fish_value_total = 0;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare caught int := 0; value bigint := 0; r json;
begin
  perform create_gang('Anglers Club', 'AC');
  for i in 1..40 loop
    r := go_fishing('lake');
    if (r->>'caught')::boolean then caught := caught + 1; value := value + (r->>'value')::bigint; end if;
  end loop;
  perform market_sell('cannery', null);
  assert (select fish_caught from players where id = auth.uid()) = caught, 'lifetime catch count survives selling';
  assert (select fish_value_total from players where id = auth.uid()) = value, 'lifetime catch value survives selling';
  assert (select fishing_total from gang_standings where tag = 'AC') = value, 'gang fishing total adds up members';
  raise notice 'PASS lifetime stats: % fish worth $%, crew total matches', caught, value;
end $$;
reset role;
\echo FISHING STATS TESTS PASSED
