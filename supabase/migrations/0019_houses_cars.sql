-- Cellblock database, migration 19: houses on the map, parked cars and taxis.
--
-- Every property is now a real house on the map (a plot) with its own address, and each one has at most one owner.
-- You buy a house by walking up to its sign (or at the realtor). Rent, living there and selling work as before.
-- Also: break into parked cars, and take a taxi across town.

create table public.plots (
  id text primary key,
  property_id text not null references public.properties (id),
  address text not null,
  sort int not null
);
alter table public.plots enable row level security;
create policy "plots are visible to signed-in users" on public.plots for select to authenticated using (true);
insert into public.plots (id, property_id, address, sort) values
  ('tower', 'tower', '1 Tower Plaza', 1),
  ('apartments', 'apartments', '4 Elm Court', 2),
  ('family-1', 'family', '9 Elm Court', 3),
  ('mansion', 'mansion', '1 Hill Road', 4),
  ('duplex-1', 'duplex', '6 Hill Road', 5),
  ('family-2', 'family', '8 Hill Road', 6),
  ('starter-1', 'starter', '12 Hill Road', 7),
  ('starter-2', 'starter', '14 Hill Road', 8),
  ('duplex-2', 'duplex', '16 Hill Road', 9),
  ('family-3', 'family', '18 Hill Road', 10),
  ('shack-1', 'shack', '2 Dock Lane', 11),
  ('shack-2', 'shack', '4 Dock Lane', 12),
  ('starter-3', 'starter', '6 Dock Lane', 13),
  ('beach-1', 'beach', '1 Boardwalk', 14),
  ('beach-2', 'beach', '3 Boardwalk', 15),
  ('beach-3', 'beach', '5 Boardwalk', 16);

-- Existing holdings move into a free house of the same kind (or are refunded what they paid if none is free).
alter table public.holdings add column plot_id text unique references public.plots (id);
update public.holdings h set plot_id = (
  select pl.id from public.plots pl
  where pl.property_id = h.property_id and not exists (select 1 from public.holdings x where x.plot_id = pl.id)
  order by pl.sort limit 1)
where h.plot_id is null;
update public.players p set cash = cash + h.paid from public.holdings h where h.player_id = p.id and h.plot_id is null;
delete from public.holdings where plot_id is null;
alter table public.holdings alter column plot_id set not null;
alter table public.holdings drop column property_id;

-- The kind of property a holding is, through its plot.
create function private.holding_property(h public.holdings) returns public.properties
language sql stable set search_path = '' as $$
  select pr.* from public.plots pl join public.properties pr on pr.id = pl.property_id where pl.id = h.plot_id;
$$;

create or replace function private.pending_rent(h public.holdings, home_id bigint) returns bigint
language sql stable set search_path = '' as $$
  select case when h.id = home_id then 0 else
    floor((private.holding_property(h)).base_price * 0.008 * least(72, extract(epoch from now() - h.collected_at) / 3600) / 24)::bigint end;
$$;

drop function public.realty_market();
create function public.realty_market() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'index', round(private.house_index(now()), 3),
    'plots', (select json_agg(json_build_object('id', pl.id, 'address', pl.address, 'property_id', pr.id, 'name', pr.name,
        'description', pr.description, 'price', round(pr.base_price * private.house_index(now())), 'rent', round(pr.base_price * 0.008),
        'owner', o.name, 'mine', h.player_id = p.id) order by pl.sort)
      from public.plots pl join public.properties pr on pr.id = pl.property_id
      left join public.holdings h on h.plot_id = pl.id left join public.players o on o.id = h.player_id),
    'holdings', coalesce((select json_agg(json_build_object('id', h.id, 'plot_id', h.plot_id, 'address', pl.address, 'name', pr.name,
        'paid', h.paid, 'home', h.id = p.home_id, 'pending', private.pending_rent(h, p.home_id),
        'value', round(pr.base_price * private.house_index(now()) * 0.95)) order by h.bought_at)
      from public.holdings h join public.plots pl on pl.id = h.plot_id join public.properties pr on pr.id = pl.property_id
      where h.player_id = p.id), '[]'::json))
  from public.players p where p.id = auth.uid();
$$;

drop function public.buy_property(text);
create function public.buy_property(plot_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  pl public.plots;
  pr public.properties;
  price bigint;
begin
  perform private.require_free(p);
  select * into pl from public.plots where id = buy_property.plot_id for update;
  if not found then raise exception 'Unknown house'; end if;
  if exists (select 1 from public.holdings h where h.plot_id = pl.id) then raise exception 'That house isn''t for sale'; end if;
  if (select count(*) from public.holdings h where h.player_id = p.id) >= 10 then raise exception 'You can own at most 10 properties'; end if;
  select * into pr from public.properties where id = pl.property_id;
  price := round(pr.base_price * private.house_index(now()));
  if p.cash < price then raise exception 'You need $% on you', price; end if;
  update public.players set cash = cash - price where id = p.id;
  insert into public.holdings (player_id, plot_id, paid) values (p.id, pl.id, price);
  perform private.log(p.id, format('You bought %s (%s) for $%s.', pl.address, lower(pr.name), price));
  return json_build_object('message', format('You bought %s for $%s. Tenants move in right away.', pl.address, price));
end $$;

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
  pr := private.holding_property(h);
  select * into pl from public.plots where id = h.plot_id;
  total := round(pr.base_price * private.house_index(now()) * 0.95) + private.pending_rent(h, p.home_id);
  delete from public.holdings where id = h.id;
  update public.players set cash = cash + total where id = p.id;
  perform private.log(p.id, format('You sold %s for $%s.', pl.address, total));
  return json_build_object('message', format('Sold %s for $%s.', pl.address, total));
end $$;

-- ---------- parked cars and taxis ----------

create or replace function public.city_action(action text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  gain bigint;
  taken bigint;
  roll numeric := random();
begin
  perform private.require_free(p);

  if action in ('diner', 'hotdog') then
    gain := case action when 'diner' then 40 else 15 end;
    taken := case action when 'diner' then 60 else 25 end;
    if p.cash < taken then raise exception 'That costs $%', taken; end if;
    if p.energy >= p.max_energy then raise exception 'You''re not hungry'; end if;
    update public.players set cash = cash - taken, energy = least(max_energy, energy + gain) where id = p.id;
    return json_build_object('message', format('%s +%s energy for $%s.', case action when 'diner' then 'A real burger.' else 'A hot dog with everything.' end, gain, taken));

  elsif action = 'fountain' then
    if p.cash < 10 then raise exception 'You need $10 to toss in'; end if;
    gain := case when roll < 0.02 then 250 when roll < 0.12 then 30 else 0 end;
    update public.players set cash = cash - 10 + gain where id = p.id;
    return json_build_object('win', gain, 'message', case
      when gain = 250 then 'Your wish came true: someone dropped $250 right next to you!'
      when gain > 0 then 'You spot $30 glinting under the water. Wish granted, sort of.'
      else 'Splash. Your $10 sinks to the bottom. Maybe next time.' end);

  elsif action = 'hoops' then
    if p.energy < 5 then raise exception 'Not enough energy (shooting hoops costs 5)'; end if;
    if roll < 0.6 then
      update public.players set energy = energy - 5, speed = speed + 1 where id = p.id;
      perform private.add_xp(p.id, 2);
      return json_build_object('scored', true, 'message', 'Swish! +1 speed.');
    end if;
    update public.players set energy = energy - 5 where id = p.id;
    return json_build_object('scored', false, 'message', 'Off the rim.');

  elsif action = 'dumpster' then
    if p.dumpster_at > now() - interval '10 minutes' then
      raise exception 'You just went through it. Try again in % minutes', ceil(extract(epoch from p.dumpster_at + interval '10 minutes' - now()) / 60);
    end if;
    if p.energy < 5 then raise exception 'Not enough energy (digging through trash costs 5)'; end if;
    update public.players set energy = energy - 5, dumpster_at = now() where id = p.id;
    if roll < 0.4 then
      gain := 5 + floor(random() * 36)::bigint;
      update public.players set cash = cash + gain where id = p.id;
      return json_build_object('found', 'cash', 'cash', gain, 'message', format('Found $%s in an old jacket.', gain));
    elsif roll < 0.65 then
      insert into public.inventory (player_id, item_id, qty) values (p.id, 'bread', 3)
        on conflict (player_id, item_id) do update set qty = public.inventory.qty + 3;
      return json_build_object('found', 'bait', 'message', 'Found some stale bread: 3 bread crumbs for fishing.');
    end if;
    return json_build_object('found', 'junk', 'message', 'Just old newspapers and a broken umbrella.');

  -- 10 energy: 55% you find $20-150 in the glovebox, 30% it's empty, 15% the alarm goes off: 10 minutes in jail.
  elsif action = 'carjack' then
    if p.energy < 10 then raise exception 'Not enough energy (breaking into a car costs 10)'; end if;
    update public.players set energy = energy - 10 where id = p.id;
    if roll < 0.15 then
      update public.players set solitary_until = now() + interval '10 minutes' where id = p.id;
      perform private.log(p.id, 'A car alarm went off and the cops showed up. 10 minutes in jail.');
      return json_build_object('caught', true, 'message', 'The alarm went off! 10 minutes in jail.');
    elsif roll < 0.7 then
      gain := 20 + floor(random() * 131)::bigint;
      update public.players set cash = cash + gain where id = p.id;
      perform private.add_xp(p.id, 5);
      return json_build_object('caught', false, 'cash', gain, 'message', format('Found $%s in the glovebox.', gain));
    end if;
    return json_build_object('caught', false, 'cash', 0, 'message', 'Nothing in it but parking tickets.');

  elsif action = 'taxi' then
    if p.cash < 25 then raise exception 'A taxi costs $25'; end if;
    update public.players set cash = cash - 25 where id = p.id;
    return json_build_object('message', 'The taxi drops you off. $25.');

  elsif action = 'heist' then
    if p.level < 5 then raise exception 'You need level 5 to pull a bank job'; end if;
    if p.energy < 30 then raise exception 'Not enough energy (a heist costs 30)'; end if;
    update public.players set energy = energy - 30 where id = p.id;
    if roll >= least(0.75, 0.4 + 0.02 * (p.level - 5)) then
      taken := private.arrest(p);
      return json_build_object('caught', true, 'message', format('The alarm went off and the police were waiting. 45 minutes in jail, $%s confiscated.', taken));
    end if;
    gain := 4000 + floor(random() * 11001)::bigint;
    update public.players set cash = cash + gain where id = p.id;
    perform private.add_xp(p.id, 120);
    perform private.log(p.id, format('You robbed the bank for $%s.', gain));
    return json_build_object('caught', false, 'message', format('You cleaned out the vault: $%s!', gain));
  end if;
  raise exception 'Unknown action';
end $$;

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.realty_market, public.buy_property(text) from public, anon;
grant execute on function public.realty_market, public.buy_property(text) to authenticated;
