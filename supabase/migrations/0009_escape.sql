-- Cellblock database, migration 9: digging a tunnel, escaping, life on the outside, naps, pickpocketing,
-- doubling down in blackjack, and video poker.

alter table public.players
  add column escaped_at timestamptz,          -- set while you're on the run outside the walls
  add column tunnel int not null default 0 check (tunnel between 0 and 100),
  add column heat int not null default 0 check (heat between 0 and 100),
  add column nap_at timestamptz;

-- Digging tools: luck is extra tunnel progress per dig.
alter table public.items drop constraint items_kind_check;
alter table public.items add constraint items_kind_check
  check (kind in ('weapon', 'armor', 'food', 'medical', 'rod', 'bait', 'tool'));
insert into public.items (id, name, description, kind, price, min_level, luck, sort) values
  ('spoon', 'Sharpened spoon', 'Slow, but it gets through concrete eventually.', 'tool', 300, 1, 0, 40),
  ('shovel', 'Smuggled shovel', 'Folds up small enough to hide under a mattress.', 'tool', 5000, 5, 10, 41),
  -- not sold anywhere: lifted off a guard
  ('keyring', 'Guard''s keyring', 'Lifted off a guard. Opens the maintenance hatches: digging goes much faster.', 'tool', 25000, 1, 30, 42);

-- ---------- pickpocketing ----------

-- Costs 5 energy. Faster hands than theirs means better odds. Success lifts 1-3% of their cash (max $5,000);
-- getting caught means 5 minutes in solitary.
create function public.pickpocket(target_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  me public.players;
  them public.players;
  me_e public.players;
  them_e public.players;
  chance numeric;
  loot bigint;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if target_id = auth.uid() then raise exception 'You can''t pick your own pocket'; end if;
  if auth.uid() < target_id then
    me := private.me(); them := private.load(target_id);
  else
    them := private.load(target_id); me := private.me();
  end if;
  perform private.require_free(me);
  if me.energy < 5 then raise exception 'Not enough energy (pickpocketing costs 5)'; end if;
  if me.gang_id = them.gang_id then raise exception 'You don''t steal from your own gang'; end if;
  if them.cash < 10 then raise exception '% has nothing worth taking', them.name; end if;
  me_e := private.effective(me);
  them_e := private.effective(them);
  chance := least(0.85, greatest(0.2, 0.5 + (me_e.speed - them_e.speed)::numeric / (me_e.speed + them_e.speed)));
  update public.players set energy = energy - 5 where id = me.id;
  if random() < chance then
    loot := least(5000, greatest(1, floor(them.cash * (0.01 + random() * 0.02))))::bigint;
    update public.players set cash = cash - loot where id = them.id;
    update public.players set cash = cash + loot where id = me.id;
    perform private.add_xp(me.id, 8);
    perform private.log(me.id, format('You picked %s''s pocket for $%s.', them.name, loot));
    perform private.log(them.id, format('Someone picked your pocket: $%s gone.', loot));
    return json_build_object('success', true, 'cash', loot, 'message', format('You lifted $%s from %s.', loot, them.name));
  end if;
  update public.players set solitary_until = now() + interval '5 minutes' where id = me.id;
  perform private.log(me.id, format('%s caught you going through their pockets. 5 minutes in solitary.', them.name));
  perform private.log(them.id, format('You caught %s trying to pick your pocket.', me.name));
  return json_build_object('success', false, 'message', format('%s caught your hand in their pocket! 5 minutes in solitary.', them.name));
end $$;

-- Costs 5 energy, 45% odds. Success: $40-250, and 8% of the time their keyring (if you don't have one).
-- Getting caught: 10 minutes in solitary.
create function public.pickpocket_guard() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  loot bigint;
  got_keys boolean := false;
begin
  perform private.require_free(p);
  if p.escaped_at is not null then raise exception 'There are no guards out here'; end if;
  if p.energy < 5 then raise exception 'Not enough energy (pickpocketing costs 5)'; end if;
  update public.players set energy = energy - 5 where id = p.id;
  if random() >= 0.45 then
    update public.players set solitary_until = now() + interval '10 minutes' where id = p.id;
    perform private.log(p.id, 'A guard felt your hand in his pocket. 10 minutes in solitary.');
    return json_build_object('success', false, 'message', 'The guard grabbed your wrist! 10 minutes in solitary.');
  end if;
  loot := 40 + floor(random() * 211)::bigint;
  update public.players set cash = cash + loot where id = p.id;
  if random() < 0.08 and not exists (select 1 from public.inventory inv where inv.player_id = p.id and inv.item_id = 'keyring') then
    insert into public.inventory (player_id, item_id, qty) values (p.id, 'keyring', 1);
    got_keys := true;
    perform private.log(p.id, 'You lifted a guard''s keyring! Digging will go much faster.');
  end if;
  perform private.add_xp(p.id, 10);
  return json_build_object('success', true, 'cash', loot, 'keys', got_keys,
    'message', case when got_keys then format('You lifted $%s and the guard''s keyring!', loot) else format('You lifted $%s from the guard.', loot) end);
end $$;

-- ---------- in your cell ----------

-- Once every 30 minutes: +25% health.
create function public.nap() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  gain int;
begin
  perform private.require_free(p);
  if p.nap_at > now() - interval '30 minutes' then
    raise exception 'You''re not tired yet. Try again in % minutes', ceil(extract(epoch from p.nap_at + interval '30 minutes' - now()) / 60);
  end if;
  gain := least(p.max_hp - p.hp, p.max_hp / 4);
  update public.players set hp = hp + gain, nap_at = now() where id = p.id;
  return json_build_object('message', format('You napped on your bunk: +%s health.', gain));
end $$;

-- Costs 15 energy and needs a digging tool. A guard catches you 10% of the time: solitary, and the tunnel caves in a bit.
create function public.dig_tunnel() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  tool public.items;
  gain int;
begin
  perform private.require_free(p);
  if p.escaped_at is not null then raise exception 'You''re already outside'; end if;
  if p.tunnel >= 100 then raise exception 'The tunnel is finished. Crawl through it'; end if;
  if p.energy < 15 then raise exception 'Not enough energy (digging costs 15)'; end if;
  select i.* into tool from public.inventory inv join public.items i on i.id = inv.item_id
    where inv.player_id = p.id and inv.qty > 0 and i.kind = 'tool' order by i.luck desc limit 1;
  if not found then raise exception 'You need something to dig with (the commissary sells spoons)'; end if;

  update public.players set energy = energy - 15 where id = p.id;
  if random() < 0.10 then
    update public.players set tunnel = greatest(0, tunnel - 25), solitary_until = now() + interval '20 minutes' where id = p.id;
    perform private.log(p.id, 'A guard caught you digging. 20 minutes in solitary, and part of the tunnel caved in.');
    return json_build_object('caught', true, 'message', 'A guard caught you digging! 20 minutes in solitary.');
  end if;
  gain := 6 + floor(random() * 7)::int + tool.luck / 2;
  update public.players set tunnel = least(100, tunnel + gain) where id = p.id returning * into p;
  perform private.add_xp(p.id, 5);
  return json_build_object('caught', false, 'gain', gain, 'tunnel', p.tunnel,
    'message', case when p.tunnel >= 100 then 'You broke through! The tunnel is finished.' else format('You dug %s%% further. The tunnel is %s%% done.', gain, p.tunnel) end);
end $$;

create function public.escape_prison() returns json
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  perform private.require_free(p);
  if p.escaped_at is not null then raise exception 'You''re already outside'; end if;
  if p.tunnel < 100 then raise exception 'The tunnel is only % percent done', p.tunnel; end if;
  update public.players set escaped_at = now(), tunnel = 0, heat = 10 where id = p.id;
  perform private.add_xp(p.id, 50);
  perform private.log(p.id, 'You crawled through your tunnel and escaped the prison!');
  return json_build_object('message', 'You''re out! Keep your head down: the more you do out here, the more heat you draw.');
end $$;

create function public.return_to_prison() returns json
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  if p.escaped_at is null then raise exception 'You''re not outside'; end if;
  update public.players set escaped_at = null, heat = 0 where id = p.id;
  perform private.log(p.id, 'You slipped back into the prison before anyone noticed.');
  return json_build_object('message', 'You slipped back in through the delivery gate. Nobody noticed.');
end $$;

-- The police pick you up: back to solitary for 45 minutes, and 10% of your cash is confiscated.
create function private.arrest(p public.players) returns bigint
language plpgsql security definer set search_path = '' as $$
declare taken bigint := p.cash / 10;
begin
  update public.players set escaped_at = null, heat = 0, cash = cash - taken,
    solitary_until = now() + interval '45 minutes' where id = p.id;
  perform private.log(p.id, format('The police caught you outside. 45 minutes in solitary and $%s confiscated.', taken));
  return taken;
end $$;

-- Things to do outside. Every job adds heat; heat is the percent chance (halved) of getting picked up afterwards.
create function public.outside_job(job text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  gain bigint := 0;
  msg text;
  heat_gain int;
  taken bigint;
begin
  perform private.require_free(p);
  if p.escaped_at is null then raise exception 'You have to be outside the walls for that'; end if;

  if job = 'diner' then
    if p.cash < 60 then raise exception 'A meal costs $60'; end if;
    if p.energy >= p.max_energy then raise exception 'You''re not hungry'; end if;
    update public.players set cash = cash - 60, energy = least(max_energy, energy + 40) where id = p.id;
    msg := 'A real burger. +40 energy for $60.';
    heat_gain := 3;
  elsif job = 'odd_job' then
    if p.energy < 10 then raise exception 'Not enough energy (a shift costs 10)'; end if;
    gain := 150 + floor(random() * 301)::bigint;
    update public.players set energy = energy - 10, cash = cash + gain where id = p.id;
    perform private.add_xp(p.id, 10);
    msg := format('You unloaded trucks for cash: $%s.', gain);
    heat_gain := 6;
  elsif job = 'heist' then
    if p.level < 5 then raise exception 'You need level 5 to pull a bank job'; end if;
    if p.energy < 30 then raise exception 'Not enough energy (a heist costs 30)'; end if;
    update public.players set energy = energy - 30 where id = p.id;
    if random() >= least(0.75, 0.4 + 0.02 * (p.level - 5)) then
      taken := private.arrest(p);
      return json_build_object('caught', true, 'message', format('The alarm went off and the police were waiting. 45 minutes in solitary, $%s confiscated.', taken));
    end if;
    gain := 4000 + floor(random() * 11001)::bigint;
    update public.players set cash = cash + gain where id = p.id;
    perform private.add_xp(p.id, 120);
    perform private.log(p.id, format('You robbed the bank for $%s.', gain));
    msg := format('You cleaned out the vault: $%s!', gain);
    heat_gain := 30;
  else
    raise exception 'Unknown job';
  end if;

  update public.players set heat = least(100, heat + heat_gain) where id = p.id returning * into p;
  if random() * 100 < p.heat / 2.0 then
    taken := private.arrest(p);
    return json_build_object('caught', true, 'message', format('%s But a patrol car spotted you. 45 minutes in solitary, $%s confiscated.', msg, taken));
  end if;
  return json_build_object('caught', false, 'heat', p.heat, 'message', msg);
end $$;

-- ---------- fishing: the lake outside bites better ----------

create or replace function public.go_fishing() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  rod public.items;
  bait public.items;
  luck int;
  f public.fish;
  kg numeric;
  value bigint;
  record_kg numeric;
begin
  perform private.require_free(p);
  if p.rod_id is null then raise exception 'Equip a fishing rod first (the commissary sells them)'; end if;
  if p.energy < 10 then raise exception 'Not enough energy (fishing costs 10)'; end if;
  select * into rod from public.items where id = p.rod_id;
  select i.* into bait from public.inventory inv join public.items i on i.id = inv.item_id
    where inv.player_id = p.id and inv.qty > 0 and i.kind = 'bait' order by i.luck desc limit 1;
  if not found then raise exception 'You''re out of bait (the commissary sells it)'; end if;

  update public.inventory inv set qty = qty - 1 where inv.player_id = p.id and inv.item_id = bait.id;
  update public.players set energy = energy - 10 where id = p.id;
  luck := rod.luck + bait.luck + case when p.escaped_at is not null then 25 else 0 end;

  if random() >= least(0.85, 0.55 + luck / 200.0) then
    return json_build_object('caught', false, 'bait', bait.name, 'message', format('Nothing bit. You lost your %s.', lower(bait.name)));
  end if;

  select fx.* into f from (
    select fi.*, sum(fi.spawn_weight * (1 + luck / 100.0 * fi.rarity)) over (order by fi.sort) as upto,
      sum(fi.spawn_weight * (1 + luck / 100.0 * fi.rarity)) over () as total
    from public.fish fi
  ) fx, (select random() as r) roll
  where fx.upto >= roll.r * fx.total
  order by fx.sort limit 1;

  kg := round((f.min_kg + random() * (f.max_kg - f.min_kg))::numeric, 2);
  value := round(f.base_value * (0.5 + (kg - f.min_kg) / (f.max_kg - f.min_kg)));
  insert into public.catches (player_id, fish_id, kg, value) values (p.id, f.id, kg, value);
  perform private.add_xp(p.id, 5 + f.rarity * 15);

  select r.kg into record_kg from public.fish_records r where r.fish_id = f.id for update;
  if record_kg is null or kg > record_kg then
    insert into public.fish_records (fish_id, player_id, kg) values (f.id, p.id, kg)
      on conflict (fish_id) do update set player_id = excluded.player_id, kg = excluded.kg, caught_at = now();
    perform private.log(p.id, format('New record: a %s kg %s!', kg, f.name));
  end if;
  if f.rarity >= 2 then perform private.log(p.id, format('You caught a %s (%s kg).', f.name, kg)); end if;

  return json_build_object('caught', true, 'fish', f.name, 'rarity', f.rarity, 'kg', kg, 'value', value,
    'record', record_kg is null or kg > record_kg, 'bait', bait.name,
    'message', format('You caught a %s! %s kg, worth $%s.', f.name, kg, value));
end $$;


-- ---------- blackjack: doubling down ----------

-- Only on your first two cards: the bet doubles, you take exactly one more card, and the hand settles.
create function public.blackjack_double() returns json
language plpgsql security definer set search_path = '' as $$
declare
  h public.blackjack_hands;
  p public.players := private.me();
begin
  select * into h from public.blackjack_hands where player_id = p.id for update;
  if not found then raise exception 'Deal a hand first'; end if;
  if array_length(h.player_cards, 1) <> 2 then raise exception 'You can only double down on your first two cards'; end if;
  if p.cash < h.bet then raise exception 'Doubling needs another %', '$' || h.bet; end if;
  update public.players set cash = cash - h.bet where id = p.id;
  update public.blackjack_hands set bet = bet * 2, player_cards = player_cards || deck[1], deck = deck[2:]
    where player_id = p.id returning * into h;
  return private.settle(h);
end $$;

-- ---------- video poker (Jacks or Better) ----------

create table public.poker_hands (
  player_id uuid primary key references public.players (id) on delete cascade,
  bet bigint not null check (bet > 0),
  deck int[] not null,
  cards int[] not null
);
alter table public.poker_hands enable row level security;
-- No select policy: the deck stays hidden.

-- Names a five-card hand and its payout (total returned, times the bet). Cards are 0-51: rank card % 13 (0 = ace), suit card / 13.
create function private.poker_rank(cards int[], out hand text, out mult int)
language plpgsql immutable set search_path = '' as $$
declare
  ranks int[];
  counts int[];
  flush boolean;
  straight boolean;
  royal boolean;
  high_pair boolean;
begin
  select array_agg(c % 13 order by c % 13) into ranks from unnest(cards) c;
  select array_agg(n order by n desc), bool_or(n = 2 and (r = 0 or r >= 10)) into counts, high_pair
    from (select c % 13 as r, count(*)::int as n from unnest(cards) c group by c % 13) g;
  flush := (select count(distinct c / 13) = 1 from unnest(cards) c);
  royal := ranks = array[0, 9, 10, 11, 12];
  straight := array_length(counts, 1) = 5 and (ranks[5] - ranks[1] = 4 or royal);
  if straight and flush and royal then hand := 'Royal flush'; mult := 250;
  elsif straight and flush then hand := 'Straight flush'; mult := 50;
  elsif counts[1] = 4 then hand := 'Four of a kind'; mult := 25;
  elsif counts[1] = 3 and counts[2] = 2 then hand := 'Full house'; mult := 9;
  elsif flush then hand := 'Flush'; mult := 6;
  elsif straight then hand := 'Straight'; mult := 4;
  elsif counts[1] = 3 then hand := 'Three of a kind'; mult := 3;
  elsif counts[1] = 2 and counts[2] = 2 then hand := 'Two pair'; mult := 2;
  elsif high_pair then hand := 'Jacks or better'; mult := 1;
  else hand := 'Nothing'; mult := 0;
  end if;
end $$;

create function public.poker_state() returns json
language sql security definer set search_path = '' as $$
  select json_build_object('bet', h.bet, 'cards', h.cards) from public.poker_hands h where h.player_id = auth.uid();
$$;

create function public.poker_deal(bet bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  deck int[];
begin
  perform private.require_free(p);
  perform private.require_bet(p, bet);
  if exists (select 1 from public.poker_hands where player_id = p.id) then raise exception 'Finish your current hand first'; end if;
  select array_agg(c order by random()) into deck from generate_series(0, 51) c;
  update public.players set cash = cash - bet where id = p.id;
  insert into public.poker_hands values (p.id, bet, deck[6:], deck[1:5]);
  return json_build_object('bet', bet, 'cards', deck[1:5]);
end $$;

-- holds: five booleans, true for each card you keep. The rest are replaced, then the hand pays out.
create function public.poker_draw(holds boolean[]) returns json
language plpgsql security definer set search_path = '' as $$
declare
  h public.poker_hands;
  final int[] := '{}';
  next_card int := 1;
  r record;
  payout bigint;
begin
  select * into h from public.poker_hands where player_id = auth.uid() for update;
  if not found then raise exception 'Deal a hand first'; end if;
  if holds is null or array_length(holds, 1) <> 5 then raise exception 'Choose which of the five cards to hold'; end if;
  for i in 1..5 loop
    if holds[i] then final := final || h.cards[i];
    else final := final || h.deck[next_card]; next_card := next_card + 1;
    end if;
  end loop;
  select * into r from private.poker_rank(final);
  payout := h.bet * r.mult;
  update public.players set cash = cash + payout where id = h.player_id;
  delete from public.poker_hands where player_id = h.player_id;
  if payout > h.bet then perform private.log(h.player_id, format('Poker: %s, won $%s.', lower(r.hand), payout - h.bet)); end if;
  return json_build_object('cards', final, 'hand', r.hand, 'mult', r.mult, 'payout', payout, 'net', payout - h.bet);
end $$;

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.nap, public.dig_tunnel, public.escape_prison, public.return_to_prison, public.outside_job,
  public.pickpocket, public.pickpocket_guard, public.blackjack_double, public.poker_state, public.poker_deal, public.poker_draw
  from public, anon;
grant execute on function public.nap, public.dig_tunnel, public.escape_prison, public.return_to_prison, public.outside_job,
  public.pickpocket, public.pickpocket_guard, public.blackjack_double, public.poker_state, public.poker_deal, public.poker_draw
  to authenticated;
