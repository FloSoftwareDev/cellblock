-- Cellblock database, migration 28: houses you can walk into, with a stash for gear.
-- You can go inside a house you own (and look around one that's for sale). Every house has a stash that keeps gear
-- out of your bag: a shack holds 5 pieces, an office tower 100. Stashed gear doesn't count towards the 30 in your
-- bag, can't be worn, listed or thrown away, and stays put until you take it out. A house can't be sold with gear
-- in its stash.

alter table public.properties add column stash int not null default 0;
update public.properties set stash = case id
  when 'shack' then 5 when 'starter' then 10 when 'family' then 20 when 'duplex' then 25
  when 'apartments' then 30 when 'beach' then 40 when 'mansion' then 60 when 'tower' then 100 end
where id is not null;
alter table public.properties alter column stash drop default;

alter table public.gear add column stash_id bigint references public.holdings (id);
create index gear_stash_idx on public.gear (stash_id) where stash_id is not null;

-- The bag is the gear you carry: everything you own that isn't in a stash.
create or replace function private.bag_has_room(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) < private.gear_cap() from public.gear g where g.owner_id = pid and g.stash_id is null;
$$;

create or replace function private.check_gear_room(pid uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.bag_has_room(pid) then
    raise exception 'Your gear bag is full (% pieces). Sell, stash or throw something away first', private.gear_cap();
  end if;
end $$;

-- Gear you can wear, list or throw away: it has to be in your bag, not in a stash.
create or replace function private.my_gear(gear_id bigint, pid uuid) returns public.gear
language plpgsql security definer set search_path = '' as $$
declare g public.gear;
begin
  select * into g from public.gear where id = gear_id and owner_id = pid for update;
  if not found then raise exception 'That gear isn''t yours'; end if;
  if g.stash_id is not null then raise exception 'Take it out of your stash first'; end if;
  return g;
end $$;

create function public.stash_gear(gear_id bigint, holding_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gear := private.my_gear(gear_id, p.id);
  h public.holdings;
  room int;
  i public.items;
begin
  select * into h from public.holdings where id = holding_id and player_id = p.id;
  if not found then raise exception 'That house isn''t yours'; end if;
  select * into i from public.items where id = g.item_id;
  if g.slot is not null then raise exception 'Take off % first', i.name; end if;
  if exists (select 1 from public.listings l where l.gear_id = g.id) then raise exception 'Cancel the listing for % first', i.name; end if;
  select pr.stash into room from public.plots pl join public.properties pr on pr.id = pl.property_id where pl.id = h.plot_id;
  if (select count(*) from public.gear where stash_id = h.id) >= room then raise exception 'This stash is full (% pieces)', room; end if;
  update public.gear set stash_id = h.id where id = g.id;
  return json_build_object('message', format('Put %s in the stash.', i.name));
end $$;

create function public.unstash_gear(gear_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gear;
  i public.items;
begin
  select * into g from public.gear where id = gear_id and owner_id = p.id and stash_id is not null for update;
  if not found then raise exception 'That isn''t in your stash'; end if;
  perform private.check_gear_room(p.id);
  select * into i from public.items where id = g.item_id;
  update public.gear set stash_id = null where id = g.id;
  return json_build_object('message', format('Took %s out of the stash.', i.name));
end $$;

-- The same as migration 19, but a house with gear in its stash can't be sold.
create or replace function public.sell_property(holding_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  h public.holdings;
  pr public.properties;
  pl public.plots;
  total bigint;
begin
  perform private.require_free(p);
  select * into h from public.holdings where id = holding_id and player_id = p.id;
  if not found then raise exception 'That isn''t yours'; end if;
  if exists (select 1 from public.gear g where g.stash_id = h.id) then raise exception 'Empty the stash before you sell'; end if;
  pr := private.holding_property(h);
  select * into pl from public.plots where id = h.plot_id;
  total := round(pr.base_price * private.house_index(now()) * 0.95) + private.pending_rent(h, p.home_id);
  delete from public.holdings where id = h.id;
  update public.players set cash = cash + total where id = p.id;
  perform private.log(p.id, format('You sold %s for $%s.', pl.address, total));
  return json_build_object('message', format('Sold %s for $%s.', pl.address, total));
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.stash_gear(bigint, bigint), public.unstash_gear(bigint) from public, anon;
grant execute on function public.stash_gear(bigint, bigint), public.unstash_gear(bigint) to authenticated;
