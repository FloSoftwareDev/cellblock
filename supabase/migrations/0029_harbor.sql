-- Cellblock database, migration 29: the harbor, a new district east of the suburbs.
--
-- Ten more houses to buy, and a pawn shop that buys gear you don't want for half its shop price (the same as the
-- dungeon fence pays).

insert into public.plots (id, property_id, address, sort) values
  ('harbor-apartments', 'apartments', '2 Harbor Street', 17),
  ('harbor-family-1', 'family', '7 Harbor Street', 18),
  ('harbor-duplex-1', 'duplex', '1 Quay Road', 19),
  ('harbor-starter-1', 'starter', '5 Quay Road', 20),
  ('harbor-starter-2', 'starter', '9 Quay Road', 21),
  ('harbor-family-2', 'family', '13 Quay Road', 22),
  ('harbor-mansion', 'mansion', '1 Lighthouse Hill', 23),
  ('harbor-shack-1', 'shack', '3 Net Row', 24),
  ('harbor-shack-2', 'shack', '5 Net Row', 25),
  ('harbor-beach', 'beach', '9 Boardwalk', 26);

create function public.pawn_gear(gear_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gear := private.my_gear(gear_id, p.id);
  i public.items;
begin
  select * into i from public.items where id = g.item_id;
  if g.locked then raise exception 'Unlock % first', i.name; end if;
  if g.slot is not null then raise exception 'Take off % first', i.name; end if;
  if exists (select 1 from public.listings l where l.gear_id = g.id) then raise exception 'Cancel the listing for % first', i.name; end if;
  delete from public.gear where id = g.id;
  update public.players set cash = cash + i.price / 2 where id = p.id;
  return json_build_object('message', format('The pawnbroker gave you $%s for %s.', i.price / 2, i.name));
end $$;

revoke execute on function public.pawn_gear from public, anon;
grant execute on function public.pawn_gear to authenticated;
