-- Cellblock database, migration 21: the backpack.
--
-- Food has to be carried now. Your pockets hold 3 food; a Little backpack ($500 at the store) holds 10. The limit
-- counts every food item together (noodles, coffee, …) and applies to the shop and the player market. Medical
-- supplies, bait and everything else are not limited.
--
-- Players who already carry more than their limit keep it and can eat it down; they just can't buy more food until
-- they're under. You can't sell your backpack while carrying more food than your pockets hold.

alter table public.items drop constraint items_kind_check;
alter table public.items add constraint items_kind_check
  check (kind in ('weapon', 'armor', 'food', 'medical', 'rod', 'bait', 'tool', 'bag'));
alter table public.items add column holds int not null default 0;   -- bags: how much food they carry

insert into public.items (id, name, description, kind, price, min_level, holds, sort) values
  ('backpack', 'Little backpack', 'Carry up to 10 food instead of the 3 that fit in your pockets.', 'bag', 500, 1, 10, 50);

-- How much food a player can carry: their best bag, or 3 in their pockets.
create function private.food_cap(pid uuid) returns int
language sql stable security definer set search_path = '' as $$
  select greatest(3, coalesce((select max(i.holds) from public.inventory inv join public.items i on i.id = inv.item_id
                               where inv.player_id = pid and i.kind = 'bag' and inv.qty > 0), 0));
$$;

-- How much food a player is carrying.
create function private.food_held(pid uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(inv.qty), 0)::int from public.inventory inv join public.items i on i.id = inv.item_id
  where inv.player_id = pid and i.kind = 'food';
$$;

-- Stops a purchase that would carry more food than fits.
create function private.check_food_room(pid uuid, adding int) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  held int := private.food_held(pid);
  cap int := private.food_cap(pid);
begin
  if held + adding <= cap then return; end if;
  if cap <= 3 then
    raise exception 'Your pockets only hold 3 food (you have %). Buy a Little backpack to carry 10', held;
  end if;
  raise exception 'Your backpack is full: % of % food. Eat something first', held, cap;
end $$;

create or replace function public.buy_item(item_id text, qty int) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
  owned int;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if qty is null or qty < 1 then raise exception 'Buy at least one'; end if;
  if p.level < i.min_level then raise exception 'You need level % for this', i.min_level; end if;
  if i.kind in ('weapon', 'armor', 'rod', 'bag') then
    select coalesce(sum(inv.qty), 0) into owned from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id;
    if owned > 0 or qty > 1 then raise exception 'You can only own one %', i.name; end if;
  end if;
  if i.kind = 'food' then perform private.check_food_room(p.id, qty); end if;
  if p.cash < i.price::bigint * qty then raise exception 'You need % for this', '$' || (i.price::bigint * qty); end if;

  update public.players set cash = cash - i.price::bigint * qty where id = p.id;
  insert into public.inventory (player_id, item_id, qty) values (p.id, i.id, qty)
    on conflict on constraint inventory_pkey do update set qty = public.inventory.qty + excluded.qty;
  perform private.log(p.id, format('Bought %s× %s for $%s.', qty, i.name, i.price::bigint * qty));
  return json_build_object('message', format('Bought %s× %s.', qty, i.name));
end $$;

create or replace function public.buy_listing(listing_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  l public.listings;
  i public.items;
  owned int;
  proceeds bigint;
begin
  select * into l from public.listings where id = listing_id for update;
  if not found then raise exception 'That listing is already gone'; end if;
  if l.seller_id = p.id then raise exception 'That''s your own listing'; end if;
  select * into i from public.items where id = l.item_id;
  if p.level < i.min_level then raise exception 'You need level % for %', i.min_level, i.name; end if;
  if i.kind in ('weapon', 'armor', 'rod', 'bag') then
    select coalesce(sum(inv.qty), 0) into owned from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id;
    if owned > 0 then raise exception 'You can only own one %', i.name; end if;
  end if;
  if i.kind = 'food' then perform private.check_food_room(p.id, 1); end if;
  if p.cash < l.price then raise exception 'You need % for this', '$' || l.price; end if;

  proceeds := l.price * 95 / 100;
  delete from public.listings where id = l.id;
  update public.players set cash = cash - l.price where id = p.id;
  update public.players set cash = cash + proceeds where id = l.seller_id;
  insert into public.inventory (player_id, item_id, qty) values (p.id, i.id, 1)
    on conflict on constraint inventory_pkey do update set qty = public.inventory.qty + 1;
  perform private.log(p.id, format('Bought %s on the market for $%s.', i.name, l.price));
  perform private.log(l.seller_id, format('Sold %s on the market for $%s (you got $%s after the 5%% cut).', i.name, l.price, proceeds));
  return json_build_object('message', format('Bought %s for $%s.', i.name, l.price));
end $$;

create or replace function public.list_item(item_id text, price bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if price is null or price < 1 or price > 100000000 then raise exception 'Price must be between $1 and $100,000,000'; end if;
  if p.weapon_id = i.id or p.armor_id = i.id or p.rod_id = i.id then raise exception 'Take off % before selling it', i.name; end if;
  if i.kind = 'bag' and private.food_held(p.id) > 3 then
    raise exception 'Your pockets only hold 3 food. Eat or sell some before selling your %', i.name;
  end if;
  update public.inventory inv set qty = qty - 1 where inv.player_id = p.id and inv.item_id = i.id and inv.qty > 0;
  if not found then raise exception 'You don''t have any %', i.name; end if;
  delete from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id and inv.qty = 0;
  insert into public.listings (seller_id, item_id, price) values (p.id, i.id, price);
  return json_build_object('message', format('Listed %s for $%s.', i.name, price));
end $$;

revoke execute on function private.food_cap(uuid), private.food_held(uuid), private.check_food_room(uuid, int)
  from public, anon, authenticated;
