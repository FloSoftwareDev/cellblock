-- Cellblock database, migration 18: real estate and the fish market.
--
-- Real estate: buy property at the realtor and collect rent, or live in one (naps then restore twice as much).
-- Prices follow a housing index that changes every day (0.85-1.15). Rent is 0.8% of a property's list price a day,
-- piling up for at most 3 days, so landlords have to come by and collect. Selling pays today's price minus 5%.
--
-- Fish market: four vendors by the lake buy your catch. Prices per rarity drift every 6 hours (x0.5-1.5), each vendor
-- pays extra for some rarities, and wants fish from one spot per 6 hours (x1.25). The Cannery ignores all that and
-- pays a steady 90%. The fixed-price sell_fish is gone: all selling goes through the market.

-- ---------- real estate ----------

create table public.properties (
  id text primary key,
  name text not null,
  description text not null,
  base_price bigint not null,
  sort int not null
);
alter table public.properties enable row level security;
create policy "properties are visible to signed-in users" on public.properties for select to authenticated using (true);
insert into public.properties (id, name, description, base_price, sort) values
  ('shack', 'Shack', 'A roof, mostly.', 5000, 1),
  ('starter', 'Starter home', 'Two rooms and a patch of lawn.', 15000, 2),
  ('family', 'Family house', 'Room for the whole crew.', 40000, 3),
  ('duplex', 'Duplex', 'Live on one side, rent out the other. Or rent out both.', 80000, 4),
  ('apartments', 'Apartment building', 'Twelve tenants, twelve rent checks.', 160000, 5),
  ('beach', 'Beach house', 'Right on the boardwalk.', 300000, 6),
  ('mansion', 'Mansion', 'Gates, a pool and a butler who judges you.', 600000, 7),
  ('tower', 'Office tower', 'Every company in town pays you rent.', 1500000, 8);

create table public.holdings (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players (id) on delete cascade,
  property_id text not null references public.properties (id),
  paid bigint not null,
  bought_at timestamptz not null default now(),
  collected_at timestamptz not null default now()
);
create index holdings_player_idx on public.holdings (player_id);
alter table public.holdings enable row level security;
create policy "holdings are visible to signed-in users" on public.holdings for select to authenticated using (true);

alter table public.players add column home_id bigint references public.holdings (id) on delete set null;

-- Today's housing index, the same for everyone.
create function private.house_index(at timestamptz) returns numeric
language sql immutable set search_path = '' as $$
  select 0.85 + ((floor(extract(epoch from at) / 86400)::bigint * 7919 + 29) % 301) / 1000.0;
$$;

-- Rent waiting on a property: 0.8% of its list price a day, at most 3 days' worth. Nothing while you live there.
create function private.pending_rent(h public.holdings, home_id bigint) returns bigint
language sql stable set search_path = '' as $$
  select case when h.id = home_id then 0 else
    floor(pr.base_price * 0.008 * least(72, extract(epoch from now() - h.collected_at) / 3600) / 24)::bigint end
  from public.properties pr where pr.id = h.property_id;
$$;

create function public.realty_market() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'index', round(private.house_index(now()), 3),
    'properties', (select json_agg(json_build_object('id', pr.id, 'name', pr.name, 'description', pr.description,
        'price', round(pr.base_price * private.house_index(now())), 'rent', round(pr.base_price * 0.008)) order by pr.sort)
      from public.properties pr),
    'holdings', coalesce((select json_agg(json_build_object('id', h.id, 'property_id', h.property_id, 'name', pr.name, 'paid', h.paid,
        'home', h.id = p.home_id, 'pending', private.pending_rent(h, p.home_id),
        'value', round(pr.base_price * private.house_index(now()) * 0.95)) order by h.bought_at)
      from public.holdings h join public.properties pr on pr.id = h.property_id where h.player_id = p.id), '[]'::json))
  from public.players p where p.id = auth.uid();
$$;

create function public.buy_property(property_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  pr public.properties;
  price bigint;
begin
  perform private.require_free(p);
  select * into pr from public.properties where id = buy_property.property_id;
  if not found then raise exception 'Unknown property'; end if;
  if (select count(*) from public.holdings h where h.player_id = p.id) >= 10 then raise exception 'You can own at most 10 properties'; end if;
  price := round(pr.base_price * private.house_index(now()));
  if p.cash < price then raise exception 'You need $% on you', price; end if;
  update public.players set cash = cash - price where id = p.id;
  insert into public.holdings (player_id, property_id, paid) values (p.id, pr.id, price);
  perform private.log(p.id, format('You bought a %s for $%s.', lower(pr.name), price));
  return json_build_object('message', format('You bought a %s for $%s. Tenants move in right away.', lower(pr.name), price));
end $$;

create function public.collect_rent() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  total bigint;
begin
  perform private.require_free(p);
  select coalesce(sum(private.pending_rent(h, p.home_id)), 0) into total from public.holdings h where h.player_id = p.id;
  if total = 0 then raise exception 'No rent to collect yet'; end if;
  update public.holdings h set collected_at = now() where h.player_id = p.id and h.id is distinct from p.home_id;
  update public.players set cash = cash + total where id = p.id;
  return json_build_object('cash', total, 'message', format('Collected $%s in rent.', total));
end $$;

-- Sells for today's price minus 5%, plus any rent still waiting on it.
create function public.sell_property(holding_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  h public.holdings;
  pr public.properties;
  total bigint;
begin
  perform private.require_free(p);
  select * into h from public.holdings where id = holding_id and player_id = p.id;
  if not found then raise exception 'That isn''t yours'; end if;
  select * into pr from public.properties where id = h.property_id;
  total := round(pr.base_price * private.house_index(now()) * 0.95) + private.pending_rent(h, p.home_id);
  delete from public.holdings where id = h.id;
  update public.players set cash = cash + total where id = p.id;
  perform private.log(p.id, format('You sold your %s for $%s.', lower(pr.name), total));
  return json_build_object('message', format('Sold your %s for $%s.', lower(pr.name), total));
end $$;

-- Live in one of your properties (or none, with null). Rent stops while you live there.
create function public.move_in(holding_id bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  h public.holdings;
  owed bigint := 0;
begin
  perform private.require_free(p);
  if holding_id is not null then
    select * into h from public.holdings where id = holding_id and player_id = p.id;
    if not found then raise exception 'That isn''t yours'; end if;
    owed := private.pending_rent(h, p.home_id);
  end if;
  update public.holdings x set collected_at = now() where x.id in (p.home_id, holding_id);
  update public.players set home_id = holding_id, cash = cash + owed where id = p.id;
  return json_build_object('message', case when holding_id is null then 'You moved out. Tenants move back in.'
    else 'Home sweet home. Naps here restore twice as much.' end);
end $$;

-- Once every 30 minutes: +25% health and energy, or +50% if you own the place you live in.
create or replace function public.nap() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  share int := case when p.home_id is not null then 2 else 4 end;
  hp_gain int;
  energy_gain int;
begin
  if p.nap_at > now() - interval '30 minutes' then
    raise exception 'You''re not tired yet. Try again in % minutes', ceil(extract(epoch from p.nap_at + interval '30 minutes' - now()) / 60);
  end if;
  hp_gain := least(p.max_hp - p.hp, p.max_hp / share);
  energy_gain := greatest(0, least(p.max_energy - p.energy, p.max_energy / share));
  update public.players set hp = hp + hp_gain, energy = energy + energy_gain, nap_at = now() where id = p.id;
  return json_build_object('message', format('You took a nap: +%s health, +%s energy.', hp_gain, energy_gain));
end $$;

-- ---------- fish market ----------

create table public.vendors (
  id text primary key,
  name text not null,
  description text not null,
  bonus_rarities int[] not null,
  bonus numeric not null,
  follows_market boolean not null, -- false: ignores the market swings and the wanted spot
  sort int not null
);
alter table public.vendors enable row level security;
create policy "vendors are visible to signed-in users" on public.vendors for select to authenticated using (true);
insert into public.vendors (id, name, description, bonus_rarities, bonus, follows_market, sort) values
  ('salty', 'Old Salty', 'Pays 25% extra for commons and uncommons.', '{0,1}', 1.25, true, 1),
  ('sato', 'Chef Sato', 'Pays 30% extra for rare fish.', '{2}', 1.3, true, 2),
  ('collector', 'The Collector', 'Pays 30% extra for legendaries.', '{3}', 1.3, true, 3),
  ('cannery', 'The Cannery', 'Takes everything at a steady 90%. Doesn''t care about the market.', '{0,1,2,3}', 0.9, false, 4);

-- The market changes every 6 hours.
create function private.market_slot(at timestamptz) returns bigint
language sql immutable set search_path = '' as $$
  select floor(extract(epoch from at) / 21600)::bigint;
$$;

-- This slot's price multiplier for a rarity: 0.5 to 1.5.
create function private.market_mult(slot bigint, rarity int) returns numeric
language sql immutable set search_path = '' as $$
  select 0.5 + ((slot * 7919 + rarity * 104729 + 17) % 1000) / 1000.0;
$$;

-- The spot a vendor wants fish from this slot.
create function private.wanted_spot(slot bigint, v public.vendors) returns text
language sql immutable set search_path = '' as $$
  select case when v.follows_market then (array['drain', 'pond', 'lake', 'sea'])[((slot + v.sort) % 4) + 1] end;
$$;

-- What a vendor pays for one caught fish right now.
create function private.vendor_price(v public.vendors, f public.fish, value bigint, slot bigint) returns bigint
language sql immutable set search_path = '' as $$
  select round(value
    * case when v.follows_market then private.market_mult(slot, f.rarity) else 1 end
    * case when f.rarity = any (v.bonus_rarities) then v.bonus else 1 end
    * case when private.wanted_spot(slot, v) = any (f.spots) then 1.25 else 1 end)::bigint;
$$;

create function public.fish_market() returns json
language sql stable security definer set search_path = '' as $$
  with s as (select private.market_slot(now()) as slot)
  select json_build_object(
    'ends_at', to_timestamp((s.slot + 1) * 21600),
    'rarities', (select json_agg(json_build_object('rarity', r, 'mult', round(private.market_mult(s.slot, r), 2),
        'prev', round(private.market_mult(s.slot - 1, r), 2)) order by r) from generate_series(0, 3) r),
    'vendors', (select json_agg(json_build_object('id', v.id, 'name', v.name, 'description', v.description,
        'wanted_spot', private.wanted_spot(s.slot, v)) order by v.sort) from public.vendors v),
    'quotes', coalesce((select json_agg(q) from (
        select v.id as vendor, c.fish_id, count(*) as count, sum(private.vendor_price(v, f, c.value, s.slot)) as total
        from public.catches c join public.fish f on f.id = c.fish_id cross join public.vendors v
        where c.player_id = auth.uid() group by v.id, c.fish_id) q), '[]'::json))
  from s;
$$;

-- Sells every caught fish of one kind (or all of them, with null) to a vendor.
create function public.market_sell(vendor_id text, fish_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  v public.vendors;
  slot bigint := private.market_slot(now());
  total bigint;
  n int;
begin
  perform private.require_free(p);
  select * into v from public.vendors where id = vendor_id;
  if not found then raise exception 'Unknown vendor'; end if;
  with sold as (
    delete from public.catches c using public.fish f
    where f.id = c.fish_id and c.player_id = p.id and (market_sell.fish_id is null or c.fish_id = market_sell.fish_id)
    returning private.vendor_price(v, f, c.value, slot) as price
  )
  select coalesce(sum(price), 0), count(*) into total, n from sold;
  if n = 0 then raise exception 'No fish to sell'; end if;
  update public.players set cash = cash + total where id = p.id;
  perform private.log(p.id, format('Sold %s fish to %s for $%s.', n, v.name, total));
  return json_build_object('cash', total, 'message', format('%s bought %s fish for $%s.', v.name, n, total));
end $$;

drop function public.sell_fish(text);

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.realty_market, public.buy_property, public.collect_rent, public.sell_property, public.move_in,
  public.fish_market, public.market_sell from public, anon;
grant execute on function public.realty_market, public.buy_property, public.collect_rent, public.sell_property, public.move_in,
  public.fish_market, public.market_sell to authenticated;
