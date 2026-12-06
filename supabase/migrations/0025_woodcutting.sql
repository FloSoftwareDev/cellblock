-- Cellblock database, migration 25: woodcutting, a job you work at on the map.
-- The woods at the east edge of the suburbs have trees. Chop one with an axe from the store: 10 energy, once a
-- minute, and the log pays $25-50, more with a better axe and as you rank up. 5% of the time a bird's nest falls
-- out of the tree: 3 worms for fishing. Ranking up is logged as a promotion, so it reaches the clan bot's feed.

alter table public.items drop constraint items_kind_check;
alter table public.items add constraint items_kind_check
  check (kind in ('weapon', 'armor', 'food', 'medical', 'rod', 'bait', 'tool', 'bag', 'axe'));
-- An axe's luck is its pay bonus in percent. You can own one of each; your best one is used.
insert into public.items (id, name, description, kind, price, min_level, luck, sort) values
  ('hatchet', 'Hatchet', 'Small, but it gets through a log.', 'axe', 150, 1, 0, 45),
  ('felling-axe', 'Felling axe', 'A long handle and a heavy head.', 'axe', 2500, 4, 25, 46),
  ('chainsaw', 'Chainsaw', 'Loud, and very fast.', 'axe', 15000, 9, 60, 47);

alter table public.players add column logs_chopped int not null default 0;
alter table public.players add column chop_at timestamptz;

-- Woodcutting ranks by logs chopped, with the pay bonus each one gives.
create table public.wood_ranks (
  logs int primary key,
  title text not null,
  bonus int not null
);
insert into public.wood_ranks values (0, 'Greenhorn', 0), (25, 'Woodcutter', 25), (100, 'Lumberjack', 50), (300, 'Timber boss', 100);
alter table public.wood_ranks enable row level security;
create policy "wood ranks are visible to signed-in users" on public.wood_ranks for select to authenticated using (true);

create function private.wood_rank(logs int) returns public.wood_ranks
language sql stable security definer set search_path = '' as $$
  select * from public.wood_ranks r where r.logs <= wood_rank.logs order by r.logs desc limit 1;
$$;

create function public.chop_wood() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  axe public.items;
  rank public.wood_ranks;
  next_rank public.wood_ranks;
  pay bigint;
  nest boolean := random() < 0.05;
begin
  perform private.require_free(p);
  select i.* into axe from public.inventory inv join public.items i on i.id = inv.item_id
    where inv.player_id = p.id and inv.qty > 0 and i.kind = 'axe' order by i.luck desc limit 1;
  if not found then raise exception 'You need an axe. The store sells them'; end if;
  if p.chop_at > now() - interval '1 minute' then
    raise exception 'Your arms need a rest. Chop again in % seconds', ceil(extract(epoch from p.chop_at + interval '1 minute' - now()));
  end if;
  if p.energy < 10 then raise exception 'Not enough energy (chopping a tree costs 10)'; end if;

  rank := private.wood_rank(p.logs_chopped);
  next_rank := private.wood_rank(p.logs_chopped + 1);
  pay := round((25 + floor(random() * 26)) * (1 + axe.luck / 100.0) * (1 + rank.bonus / 100.0));
  update public.players set energy = energy - 10, chop_at = now(), logs_chopped = logs_chopped + 1, cash = cash + pay
    where id = p.id;
  perform private.add_xp(p.id, 4);
  if nest then
    insert into public.inventory (player_id, item_id, qty) values (p.id, 'worms', 3)
      on conflict (player_id, item_id) do update set qty = public.inventory.qty + 3;
  end if;
  if next_rank.logs > rank.logs then perform private.log(p.id, format('Promoted to %s at the woods.', next_rank.title)); end if;
  return json_build_object('pay', pay, 'logs', p.logs_chopped + 1, 'rank', next_rank.title,
    'promoted', next_rank.logs > rank.logs, 'nest', nest,
    'message', format('You chopped a log and sold it for $%s.%s%s', pay,
      case when nest then ' A bird''s nest fell out: 3 worms!' else '' end,
      case when next_rank.logs > rank.logs then format(' Promoted to %s: +%s%% for every log.', next_rank.title, next_rank.bonus) else '' end));
end $$;

-- Axes join the things you can only own one of.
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
  if i.kind in ('weapon', 'armor', 'rod', 'bag', 'axe') then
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

-- ...and on the market.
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
  if i.kind in ('weapon', 'armor', 'rod', 'bag', 'axe') then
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

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.chop_wood(), public.buy_item(text, int), public.buy_listing(bigint) from public, anon;
grant execute on function public.chop_wood(), public.buy_item(text, int), public.buy_listing(bigint) to authenticated;
