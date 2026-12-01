-- Cellblock database, migration 6: blackjack and the player market.

-- ---------- blackjack ----------

-- One hand in progress per player. Cards are 0-51: rank is card % 13 (0 = ace, 10-12 = face cards).
create table public.blackjack_hands (
  player_id uuid primary key references public.players (id) on delete cascade,
  bet bigint not null check (bet > 0),
  deck int[] not null,
  player_cards int[] not null,
  dealer_cards int[] not null
);
alter table public.blackjack_hands enable row level security;
-- No select policy: the deck stays hidden. Players see their hand through the functions below.

create function private.hand_value(cards int[]) returns int
language sql immutable set search_path = '' as $$
  -- aces count 11 when that doesn't bust the hand
  select case when total + 10 <= 21 and aces > 0 then total + 10 else total end
  from (
    select coalesce(sum(case when c % 13 = 0 then 1 when c % 13 >= 9 then 10 else c % 13 + 1 end), 0)::int as total,
      count(*) filter (where c % 13 = 0)::int as aces
    from unnest(cards) c
  ) h;
$$;

-- What the player is allowed to see: their cards, and only the dealer's first card while the hand is live.
create function private.hand_view(h public.blackjack_hands, finished boolean) returns json
language sql stable set search_path = '' as $$
  select json_build_object(
    'bet', h.bet,
    'player_cards', h.player_cards,
    'player_value', private.hand_value(h.player_cards),
    'dealer_cards', case when finished then h.dealer_cards else h.dealer_cards[1:1] end,
    'dealer_value', case when finished then private.hand_value(h.dealer_cards) else private.hand_value(h.dealer_cards[1:1]) end,
    'finished', finished);
$$;

-- Dealer draws to 17, pays out, logs, and clears the hand. Returns the final view with the outcome.
create function private.settle(h public.blackjack_hands) returns json
language plpgsql security definer set search_path = '' as $$
declare
  me int := private.hand_value(h.player_cards);
  dealer int;
  payout bigint;
  outcome text;
  is_natural boolean := array_length(h.player_cards, 1) = 2 and me = 21;
begin
  if me <= 21 and not is_natural then
    while private.hand_value(h.dealer_cards) < 17 loop
      h.dealer_cards := h.dealer_cards || h.deck[1];
      h.deck := h.deck[2:];
    end loop;
  end if;
  dealer := private.hand_value(h.dealer_cards);
  if me > 21 then outcome := 'bust'; payout := 0;
  elsif is_natural and not (array_length(h.dealer_cards, 1) = 2 and dealer = 21) then outcome := 'blackjack'; payout := h.bet + h.bet * 3 / 2;
  elsif dealer > 21 or me > dealer then outcome := 'win'; payout := h.bet * 2;
  elsif me = dealer then outcome := 'push'; payout := h.bet;
  else outcome := 'loss'; payout := 0;
  end if;
  update public.players set cash = cash + payout where id = h.player_id;
  delete from public.blackjack_hands where player_id = h.player_id;
  if payout > h.bet then perform private.log(h.player_id, format('Blackjack: won $%s.', payout - h.bet)); end if;
  return private.hand_view(h, true)::jsonb || jsonb_build_object('outcome', outcome, 'net', payout - h.bet);
end $$;

create function public.blackjack_state() returns json
language sql security definer set search_path = '' as $$
  select private.hand_view(h, false) from public.blackjack_hands h where h.player_id = auth.uid();
$$;

create function public.blackjack_deal(bet bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  deck int[];
  h public.blackjack_hands;
begin
  perform private.require_free(p);
  perform private.require_bet(p, bet);
  if exists (select 1 from public.blackjack_hands where player_id = p.id) then raise exception 'Finish your current hand first'; end if;
  select array_agg(c order by random()) into deck from generate_series(0, 51) c;
  update public.players set cash = cash - bet where id = p.id;
  insert into public.blackjack_hands values (p.id, bet, deck[5:], array[deck[1], deck[3]], array[deck[2], deck[4]])
    returning * into h;
  if private.hand_value(h.player_cards) = 21 then return private.settle(h); end if;
  return private.hand_view(h, false);
end $$;

create function public.blackjack_hit() returns json
language plpgsql security definer set search_path = '' as $$
declare h public.blackjack_hands;
begin
  select * into h from public.blackjack_hands where player_id = auth.uid() for update;
  if not found then raise exception 'Deal a hand first'; end if;
  update public.blackjack_hands set player_cards = player_cards || deck[1], deck = deck[2:]
    where player_id = h.player_id returning * into h;
  if private.hand_value(h.player_cards) >= 21 then return private.settle(h); end if;
  return private.hand_view(h, false);
end $$;

create function public.blackjack_stand() returns json
language plpgsql security definer set search_path = '' as $$
declare h public.blackjack_hands;
begin
  select * into h from public.blackjack_hands where player_id = auth.uid() for update;
  if not found then raise exception 'Deal a hand first'; end if;
  return private.settle(h);
end $$;

-- ---------- player market ----------

create table public.listings (
  id bigint generated always as identity primary key,
  seller_id uuid not null references public.players (id) on delete cascade,
  item_id text not null references public.items (id),
  price bigint not null check (price between 1 and 100000000),
  created_at timestamptz not null default now()
);
create index listings_seller_idx on public.listings (seller_id);
create index listings_item_idx on public.listings (item_id);
alter table public.listings enable row level security;
create policy "listings are visible to signed-in users" on public.listings
  for select to authenticated using (true);

-- Moves one item from your inventory onto the market. Equipped gear has to be taken off first.
create function public.list_item(item_id text, price bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  i public.items;
begin
  select * into i from public.items where id = item_id;
  if not found then raise exception 'Unknown item'; end if;
  if price is null or price < 1 or price > 100000000 then raise exception 'Price must be between $1 and $100,000,000'; end if;
  if p.weapon_id = i.id or p.armor_id = i.id then raise exception 'Take off % before selling it', i.name; end if;
  update public.inventory inv set qty = qty - 1 where inv.player_id = p.id and inv.item_id = i.id and inv.qty > 0;
  if not found then raise exception 'You don''t have any %', i.name; end if;
  delete from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id and inv.qty = 0;
  insert into public.listings (seller_id, item_id, price) values (p.id, i.id, price);
  return json_build_object('message', format('Listed %s for $%s.', i.name, price));
end $$;

create function public.cancel_listing(listing_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  l public.listings;
begin
  delete from public.listings where id = listing_id and seller_id = p.id returning * into l;
  if not found then raise exception 'That listing isn''t yours or is already gone'; end if;
  insert into public.inventory (player_id, item_id, qty) values (p.id, l.item_id, 1)
    on conflict on constraint inventory_pkey do update set qty = public.inventory.qty + 1;
  return json_build_object('message', 'Listing cancelled. The item is back in your inventory.');
end $$;

-- The buyer pays the price; the seller gets 95% and the house keeps 5%.
create function public.buy_listing(listing_id bigint) returns json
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
  if i.kind in ('weapon', 'armor') then
    select coalesce(sum(inv.qty), 0) into owned from public.inventory inv where inv.player_id = p.id and inv.item_id = i.id;
    if owned > 0 then raise exception 'You can only own one %', i.name; end if;
  end if;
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

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.blackjack_state, public.blackjack_deal, public.blackjack_hit, public.blackjack_stand,
  public.list_item, public.cancel_listing, public.buy_listing from public, anon;
grant execute on function public.blackjack_state, public.blackjack_deal, public.blackjack_hit, public.blackjack_stand,
  public.list_item, public.cancel_listing, public.buy_listing to authenticated;
