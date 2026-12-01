-- Cellblock database, migration 13: the city.
-- The game moves from a prison to a city you roam. Jail is where you end up when you're caught:
-- `solitary_until` now means "in jail until" and `infirmary_until` "in hospital until" (the column names stay).
-- In jail you can nap, lift a guard's keys and dig your way out; escaping makes you wanted.
-- While you're wanted (heat > 0, fading 20 points an hour) every crime, job or shift risks a heat/2 % arrest.
-- Also new: city jobs (a shift every 4 hours, promotions) and weather (every 3 hours, adds fishing luck).

-- ---------- wording: jail and hospital ----------

create or replace function private.require_free(p public.players) returns void
language plpgsql set search_path = '' as $$
begin
  if p.solitary_until > now() then
    raise exception 'You''re in jail for % more minutes', ceil(extract(epoch from p.solitary_until - now()) / 60);
  end if;
  if p.infirmary_until > now() then
    raise exception 'You''re in hospital for % more minutes', ceil(extract(epoch from p.infirmary_until - now()) / 60);
  end if;
end $$;

update public.crimes set name = 'Pickpocket a tourist', description = 'Lift a wallet on the busy sidewalk.' where id = 'pickpocket';
update public.crimes set name = 'Shoplift', description = 'Walk out of the corner store with your pockets full.' where id = 'canteen';
update public.crimes set name = 'Deal contraband', description = 'Move a package across town without the cops noticing.' where id = 'smuggle';
update public.crimes set name = 'Steal a car', description = 'Hot-wire something nice and sell it to a chop shop.' where id = 'bribe';
update public.crimes set name = 'Run a card ring', description = 'Rig a back-room poker night.' where id = 'card-ring';
update public.crimes set name = 'Rob a jewelry store', description = 'Smash the cases and run before the alarm brings the cops.' where id = 'warden';

update public.territories set name = 'Laundromat', description = 'Hot, loud and nobody hears a thing.' where id = 'laundry';
update public.territories set name = 'Food trucks', description = 'Whoever runs the food trucks runs the street.' where id = 'kitchen';
update public.territories set name = 'Docks', description = 'Quiet piers for quiet deals.' where id = 'library';
update public.territories set name = 'Nightclub', description = 'Everyone talks after midnight.' where id = 'chapel';
update public.territories set name = 'Train station', description = 'See everything coming into town.' where id = 'guard-tower';
update public.territories set name = 'City hall', description = 'The whole city answers to whoever holds this.' where id = 'wardens-wing';

-- Once every 20 hours: $250 + $50 per level, and +50 energy.
create or replace function public.claim_daily() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  gain bigint;
begin
  if p.daily_at > now() - interval '20 hours' then
    raise exception 'Your next daily bonus is ready in % hours', ceil(extract(epoch from p.daily_at + interval '20 hours' - now()) / 3600);
  end if;
  gain := 250 + 50 * p.level;
  update public.players set cash = cash + gain, energy = least(max_energy, energy + 50), daily_at = now() where id = p.id;
  perform private.log(p.id, format('Collected your daily bonus: $%s and 50 energy.', gain));
  return json_build_object('message', format('Daily bonus: $%s and +50 energy.', gain));
end $$;

-- ---------- wanted level ----------

alter table public.players add column heat_at timestamptz;
alter table public.players drop column escaped_at;

-- Heat fades by one point every 3 minutes.
create function private.heat(p public.players) returns int
language sql stable set search_path = '' as $$
  select greatest(0, p.heat - floor(extract(epoch from now() - coalesce(p.heat_at, now())) / 180))::int;
$$;

create function private.add_heat(p public.players, gain int) returns int
language plpgsql security definer set search_path = '' as $$
declare h int := least(100, private.heat(p) + gain);
begin
  update public.players set heat = h, heat_at = now() where id = p.id;
  return h;
end $$;

-- The police pick you up: 45 minutes in jail, and 10% of your cash is confiscated.
create or replace function private.arrest(p public.players) returns bigint
language plpgsql security definer set search_path = '' as $$
declare taken bigint := p.cash / 10;
begin
  update public.players set heat = 0, heat_at = now(), cash = cash - taken,
    solitary_until = now() + interval '45 minutes' where id = p.id;
  perform private.log(p.id, format('The police caught you. 45 minutes in jail and $%s confiscated.', taken));
  return taken;
end $$;

-- While wanted, a heat/2 % chance the cops grab you before you do anything. Returns the arrest result, or null.
create function private.cop_check(p public.players) returns json
language plpgsql security definer set search_path = '' as $$
declare
  h int := private.heat(p);
  taken bigint;
begin
  if h = 0 or random() * 100 >= h / 2.0 then return null; end if;
  taken := private.arrest(p);
  return json_build_object('caught', true, 'success', false,
    'message', format('A patrol car spotted you! 45 minutes in jail and $%s confiscated.', taken));
end $$;

-- ---------- crimes ----------

create or replace function public.commit_crime(crime_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  c public.crimes;
  chance numeric;
  gain int;
  busted json;
begin
  perform private.require_free(p);
  select * into c from public.crimes where id = crime_id;
  if not found then raise exception 'Unknown crime'; end if;
  if p.level < c.min_level then raise exception 'You need level % for this', c.min_level; end if;
  if p.energy < c.energy_cost then raise exception 'Not enough energy'; end if;
  busted := private.cop_check(p);
  if busted is not null then return busted; end if;

  chance := least(0.95, c.success_chance + (p.level - c.min_level) * 0.01);
  if random() < chance then
    gain := c.cash_min + floor(random() * (c.cash_max - c.cash_min + 1))::int;
    update public.players set energy = energy - c.energy_cost, cash = cash + gain where id = p.id;
    perform private.add_xp(p.id, c.xp);
    perform private.log(p.id, format('%s: success, you got $%s.', c.name, gain));
    return json_build_object('success', true, 'cash', gain, 'xp', c.xp,
      'message', format('Success! You got $%s and %s xp.', gain, c.xp));
  end if;

  update public.players set
    energy = energy - c.energy_cost,
    solitary_until = now() + c.solitary_minutes * interval '1 minute'
  where id = p.id;
  perform private.log(p.id, format('%s: caught, %s minutes in jail.', c.name, c.solitary_minutes));
  return json_build_object('success', false,
    'message', format('The cops caught you! %s minutes in jail.', c.solitary_minutes));
end $$;

create or replace function public.pickpocket(target_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  me public.players;
  them public.players;
  me_e public.players;
  them_e public.players;
  chance numeric;
  loot bigint;
  busted json;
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
  busted := private.cop_check(me);
  if busted is not null then return busted; end if;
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
  perform private.log(me.id, format('%s caught you going through their pockets. 5 minutes in jail.', them.name));
  perform private.log(them.id, format('You caught %s trying to pick your pocket.', me.name));
  return json_build_object('success', false, 'message', format('%s caught your hand in their pocket! 5 minutes in jail.', them.name));
end $$;

create or replace function public.attack(target_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  me public.players;
  them public.players;
  me_e public.players;
  them_e public.players;
  my_hp int;
  their_hp int;
  my_turn boolean;
  dmg int;
  rounds text[] := '{}';
  loot bigint;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if target_id = auth.uid() then raise exception 'You can''t attack yourself'; end if;
  -- lock both rows in id order so two fights between the same players can't deadlock
  if auth.uid() < target_id then
    me := private.me(); them := private.load(target_id);
  else
    them := private.load(target_id); me := private.me();
  end if;

  perform private.require_free(me);
  if me.energy < 10 then raise exception 'Not enough energy (fighting costs 10)'; end if;
  if me.hp < me.max_hp / 4 then raise exception 'You are too hurt to fight'; end if;
  if them.solitary_until > now() then raise exception '% is in jail', them.name; end if;
  if them.infirmary_until > now() then raise exception '% is in hospital', them.name; end if;
  if me.gang_id = them.gang_id then raise exception 'You can''t attack your own gang'; end if;

  me_e := private.effective(me);
  them_e := private.effective(them);
  my_hp := me.hp;
  their_hp := them.hp;
  my_turn := me_e.speed >= them_e.speed;
  for i in 1..40 loop
    if my_turn then
      dmg := private.hit(me_e, them_e);
      their_hp := greatest(0, their_hp - dmg);
      rounds := rounds || case when dmg = 0 then format('%s dodged your swing.', them.name)
        else format('You hit %s for %s.', them.name, dmg) end;
    else
      dmg := private.hit(them_e, me_e);
      my_hp := greatest(0, my_hp - dmg);
      rounds := rounds || case when dmg = 0 then format('You dodged %s.', them.name)
        else format('%s hit you for %s.', them.name, dmg) end;
    end if;
    exit when my_hp = 0 or their_hp = 0;
    my_turn := not my_turn;
  end loop;

  update public.players set energy = energy - 10, hp = my_hp where id = me.id;
  update public.players set hp = their_hp where id = them.id;

  if my_hp > 0 and their_hp > 0 then
    perform private.log(me.id, format('You fought %s to a standstill.', them.name));
    perform private.log(them.id, format('%s attacked you; nobody won.', me.name));
    return json_build_object('result', 'draw', 'rounds', rounds, 'message', 'Nobody went down. Draw.');
  end if;

  if their_hp = 0 then
    loot := them.cash / 10;
    update public.players set cash = cash + loot where id = me.id;
    update public.players set cash = cash - loot, infirmary_until = now() + interval '15 minutes' where id = them.id;
    perform private.add_xp(me.id, 20 + 5 * them.level);
    perform private.log(me.id, format('You beat %s and took $%s.', them.name, loot));
    perform private.log(them.id, format('%s beat you and took $%s. You''re in hospital.', me.name, loot));
    return json_build_object('result', 'win', 'rounds', rounds, 'cash', loot,
      'message', format('You beat %s and took $%s!', them.name, loot));
  end if;

  loot := me.cash / 10;
  update public.players set cash = cash - loot, infirmary_until = now() + interval '15 minutes' where id = me.id;
  update public.players set cash = cash + loot where id = them.id;
  perform private.add_xp(them.id, 20 + 5 * me.level);
  perform private.log(me.id, format('%s beat you and took $%s. You''re in hospital.', them.name, loot));
  perform private.log(them.id, format('%s attacked you and lost. You took $%s.', me.name, loot));
  return json_build_object('result', 'loss', 'rounds', rounds, 'cash', loot,
    'message', format('%s beat you and took $%s. 15 minutes in hospital.', them.name, loot));
end $$;

-- ---------- in jail ----------

create function private.require_jailed(p public.players) returns void
language plpgsql set search_path = '' as $$
begin
  if coalesce(p.solitary_until, '-infinity') <= now() then raise exception 'You''re not in jail'; end if;
end $$;

-- Works anywhere: your apartment or your jail cell. Once every 30 minutes: +25% health and energy.
create or replace function public.nap() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  hp_gain int;
  energy_gain int;
begin
  if p.nap_at > now() - interval '30 minutes' then
    raise exception 'You''re not tired yet. Try again in % minutes', ceil(extract(epoch from p.nap_at + interval '30 minutes' - now()) / 60);
  end if;
  hp_gain := least(p.max_hp - p.hp, p.max_hp / 4);
  energy_gain := greatest(0, least(p.max_energy - p.energy, p.max_energy / 4));
  update public.players set hp = hp + hp_gain, energy = energy + energy_gain, nap_at = now() where id = p.id;
  return json_build_object('message', format('You took a nap: +%s health, +%s energy.', hp_gain, energy_gain));
end $$;

-- Only from a jail cell. Costs 15 energy and needs a digging tool. A guard catches you 10% of the time:
-- 20 more minutes inside, and the tunnel caves in a bit.
create or replace function public.dig_tunnel() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  tool public.items;
  gain int;
begin
  perform private.require_jailed(p);
  if p.tunnel >= 100 then raise exception 'The tunnel is finished. Crawl through it'; end if;
  if p.energy < 15 then raise exception 'Not enough energy (digging costs 15)'; end if;
  select i.* into tool from public.inventory inv join public.items i on i.id = inv.item_id
    where inv.player_id = p.id and inv.qty > 0 and i.kind = 'tool' order by i.luck desc limit 1;
  if not found then raise exception 'You need something to dig with (the store sells spoons)'; end if;

  update public.players set energy = energy - 15 where id = p.id;
  if random() < 0.10 then
    update public.players set tunnel = greatest(0, tunnel - 25), solitary_until = solitary_until + interval '20 minutes' where id = p.id;
    perform private.log(p.id, 'A guard caught you digging. 20 more minutes in jail, and part of the tunnel caved in.');
    return json_build_object('caught', true, 'message', 'A guard caught you digging! 20 more minutes in jail.');
  end if;
  gain := 6 + floor(random() * 7)::int + tool.luck / 2;
  update public.players set tunnel = least(100, tunnel + gain) where id = p.id returning * into p;
  perform private.add_xp(p.id, 5);
  return json_build_object('caught', false, 'gain', gain, 'tunnel', p.tunnel,
    'message', case when p.tunnel >= 100 then 'You broke through! The tunnel is finished.' else format('You dug %s%% further. The tunnel is %s%% done.', gain, p.tunnel) end);
end $$;

-- Out early, but wanted: heat 40.
create or replace function public.escape_prison() returns json
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  perform private.require_jailed(p);
  if p.tunnel < 100 then raise exception 'The tunnel is only % percent done', p.tunnel; end if;
  update public.players set solitary_until = null, tunnel = 0, heat = 40, heat_at = now() where id = p.id;
  perform private.add_xp(p.id, 50);
  perform private.log(p.id, 'You crawled through your tunnel and broke out of jail!');
  return json_build_object('message', 'You''re out! The cops are looking for you: lie low until your wanted level fades.');
end $$;

-- Costs 5 energy, 45% odds. Success: $40-250, and 8% of the time their keyring (if you don't have one).
-- Getting caught: 10 more minutes inside.
create or replace function public.pickpocket_guard() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  loot bigint;
  got_keys boolean := false;
begin
  perform private.require_jailed(p);
  if p.energy < 5 then raise exception 'Not enough energy (pickpocketing costs 5)'; end if;
  update public.players set energy = energy - 5 where id = p.id;
  if random() >= 0.45 then
    update public.players set solitary_until = solitary_until + interval '10 minutes' where id = p.id;
    perform private.log(p.id, 'A guard felt your hand in his pocket. 10 more minutes in jail.');
    return json_build_object('success', false, 'message', 'The guard grabbed your wrist! 10 more minutes in jail.');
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

drop function public.return_to_prison();
drop function public.outside_job(text);

-- ---------- around town ----------

-- diner: $60 for +40 energy. heist: level 5+, 30 energy; success pays $4,000-15,000 and +30 heat, failure is jail.
create function public.city_job(job text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  gain bigint;
  taken bigint;
  busted json;
begin
  perform private.require_free(p);
  busted := private.cop_check(p);
  if busted is not null then return busted; end if;

  if job = 'diner' then
    if p.cash < 60 then raise exception 'A meal costs $60'; end if;
    if p.energy >= p.max_energy then raise exception 'You''re not hungry'; end if;
    update public.players set cash = cash - 60, energy = least(max_energy, energy + 40) where id = p.id;
    return json_build_object('caught', false, 'message', 'A real burger. +40 energy for $60.');
  elsif job = 'heist' then
    if p.level < 5 then raise exception 'You need level 5 to pull a bank job'; end if;
    if p.energy < 30 then raise exception 'Not enough energy (a heist costs 30)'; end if;
    update public.players set energy = energy - 30 where id = p.id;
    if random() >= least(0.75, 0.4 + 0.02 * (p.level - 5)) then
      taken := private.arrest(p);
      return json_build_object('caught', true, 'message', format('The alarm went off and the police were waiting. 45 minutes in jail, $%s confiscated.', taken));
    end if;
    gain := 4000 + floor(random() * 11001)::bigint;
    update public.players set cash = cash + gain where id = p.id;
    perform private.add_xp(p.id, 120);
    perform private.log(p.id, format('You robbed the bank for $%s.', gain));
    return json_build_object('caught', false, 'heat', private.add_heat(p, 30), 'message', format('You cleaned out the vault: $%s! The cops are looking for you.', gain));
  end if;
  raise exception 'Unknown job';
end $$;

-- ---------- jobs ----------
-- Take a job at city hall and work a shift at your workplace every 4 hours. Every 5 / 15 / 30 shifts in the same job
-- promotes you, and each promotion pays 40% more. Switching jobs starts you over as a trainee.

create table public.jobs (
  id text primary key,
  name text not null,
  description text not null,
  min_level int not null,
  base_pay int not null,
  sort int not null
);
alter table public.jobs enable row level security;
create policy "jobs are visible to signed-in users" on public.jobs for select to authenticated using (true);
insert into public.jobs (id, name, description, min_level, base_pay, sort) values
  ('coffee', 'Coffee shop', 'Pull espresso shots for the morning rush.', 1, 120, 1),
  ('warehouse', 'Warehouse', 'Load trucks. Some boxes fall off them.', 3, 180, 2),
  ('garage', 'Garage', 'Fix cars, and don''t ask where they came from.', 5, 240, 3),
  ('office', 'Office', 'A desk, a tie and the best pay in town.', 8, 320, 4);

alter table public.players
  add column job_id text references public.jobs (id),
  add column job_shifts int not null default 0,
  add column shift_at timestamptz;

-- 0 Trainee, 1 Worker, 2 Senior, 3 Manager.
create function private.job_rank(shifts int) returns int
language sql immutable set search_path = '' as $$
  select case when shifts >= 30 then 3 when shifts >= 15 then 2 when shifts >= 5 then 1 else 0 end;
$$;

create function public.take_job(job_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  j public.jobs;
begin
  perform private.require_free(p);
  select * into j from public.jobs where id = take_job.job_id;
  if not found then raise exception 'Unknown job'; end if;
  if p.job_id = j.id then raise exception 'You already work at the %', lower(j.name); end if;
  if p.level < j.min_level then raise exception 'The % hires from level %', lower(j.name), j.min_level; end if;
  update public.players set job_id = j.id, job_shifts = 0 where id = p.id;
  return json_build_object('message', format('You''re hired at the %s as a trainee.', lower(j.name)));
end $$;

create function public.quit_job() returns json
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  if p.job_id is null then raise exception 'You don''t have a job'; end if;
  update public.players set job_id = null, job_shifts = 0 where id = p.id;
  return json_build_object('message', 'You quit your job.');
end $$;

-- Costs 10 energy, once every 4 hours.
create function public.work_shift() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  j public.jobs;
  rank int;
  new_rank int;
  pay bigint;
  busted json;
  titles text[] := array['Trainee', 'Worker', 'Senior', 'Manager'];
begin
  perform private.require_free(p);
  if p.job_id is null then raise exception 'Get a job at city hall first'; end if;
  if p.shift_at > now() - interval '4 hours' then
    raise exception 'Your next shift starts in % minutes', ceil(extract(epoch from p.shift_at + interval '4 hours' - now()) / 60);
  end if;
  if p.energy < 10 then raise exception 'Not enough energy (a shift costs 10)'; end if;
  busted := private.cop_check(p);
  if busted is not null then return busted; end if;
  select * into j from public.jobs where id = p.job_id;
  rank := private.job_rank(p.job_shifts);
  pay := round(j.base_pay * (1 + 0.4 * rank));
  new_rank := private.job_rank(p.job_shifts + 1);
  update public.players set energy = energy - 10, cash = cash + pay, job_shifts = job_shifts + 1, shift_at = now() where id = p.id;
  perform private.add_xp(p.id, 10 + 5 * rank);
  if new_rank > rank then
    perform private.log(p.id, format('Promoted to %s at the %s.', titles[new_rank + 1], lower(j.name)));
  end if;
  return json_build_object('caught', false, 'pay', pay, 'promoted', new_rank > rank, 'rank', new_rank,
    'message', case when new_rank > rank
      then format('Shift done: $%s. You''ve been promoted to %s!', pay, titles[new_rank + 1])
      else format('Shift done: $%s.', pay) end);
end $$;

-- ---------- weather ----------

-- The same formula runs in the browser (map/weather.js), so everyone sees the same sky.
create function private.weather(at timestamptz) returns text
language sql immutable set search_path = '' as $$
  select case
    when r < 40 then 'sunny' when r < 65 then 'cloudy' when r < 85 then 'rain' when r < 95 then 'fog' else 'storm' end
  from (select ((floor(extract(epoch from at) / 10800)::bigint * 7919 + 13) % 100) as r) w;
$$;

create function private.weather_luck(at timestamptz) returns int
language sql immutable set search_path = '' as $$
  select case private.weather(at) when 'cloudy' then 5 when 'rain' then 15 when 'fog' then 10 when 'storm' then 35 else 0 end;
$$;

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
  if p.rod_id is null then raise exception 'Equip a fishing rod first (the store sells them)'; end if;
  if p.energy < 10 then raise exception 'Not enough energy (fishing costs 10)'; end if;
  select * into rod from public.items where id = p.rod_id;
  select i.* into bait from public.inventory inv join public.items i on i.id = inv.item_id
    where inv.player_id = p.id and inv.qty > 0 and i.kind = 'bait' order by i.luck desc limit 1;
  if not found then raise exception 'You''re out of bait (the store sells it)'; end if;

  update public.inventory inv set qty = qty - 1 where inv.player_id = p.id and inv.item_id = bait.id;
  update public.players set energy = energy - 10 where id = p.id;
  luck := rod.luck + bait.luck + private.weather_luck(now());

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

-- ---------- admin wording ----------

create or replace function public.admin_grant_cash(target_id uuid, amount bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  a public.players := private.require_admin();
  t public.players := private.load(target_id);
  change bigint;
begin
  if amount is null or amount = 0 then raise exception 'Enter an amount'; end if;
  change := greatest(amount, -t.cash);
  update public.players set cash = cash + change where id = t.id;
  perform private.admin_log(a.id, t.id, format('%s %s $%s %s %s', a.name, case when change >= 0 then 'gave' else 'took' end,
    abs(change), case when change >= 0 then 'to' else 'from' end, t.name));
  perform private.log(t.id, case when change >= 0 then format('An admin gave you $%s.', change) else format('An admin took $%s from you.', -change) end);
  return json_build_object('message', format('%s now has $%s.', t.name, t.cash + change));
end $$;

create or replace function public.admin_grant_cash_all(amount bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  a public.players := private.require_admin();
  n int;
begin
  if amount is null or amount < 1 then raise exception 'Enter an amount of at least $1'; end if;
  update public.players set cash = cash + amount where id is not null;
  get diagnostics n = row_count;
  insert into public.events (player_id, text) select id, format('An admin handed everyone $%s.', amount) from public.players;
  perform private.admin_log(a.id, null, format('%s gave everyone $%s', a.name, amount));
  return json_build_object('message', format('Gave $%s to %s players.', amount, n));
end $$;

-- Lets a player out of jail and hospital, and clears their wanted level.
create or replace function public.admin_release(target_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  a public.players := private.require_admin();
  t public.players := private.load(target_id);
begin
  update public.players set solitary_until = null, infirmary_until = null, heat = 0, heat_at = now() where id = t.id;
  perform private.admin_log(a.id, t.id, format('%s released %s', a.name, t.name));
  perform private.log(t.id, 'An admin let you out.');
  return json_build_object('message', format('%s is free.', t.name));
end $$;

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.city_job, public.take_job, public.quit_job, public.work_shift from public, anon;
grant execute on function public.city_job, public.take_job, public.quit_job, public.work_shift to authenticated;
