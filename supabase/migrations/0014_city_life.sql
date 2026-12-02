-- Cellblock database, migration 14: city life.
-- The wanted level is gone: the police only matter when a crime goes wrong (then it's jail), and breaking out of jail
-- just gets you out. In its place, more things to do around town: a hot dog stand, a wishing fountain, basketball,
-- dumpsters to search, and a bank account that keeps your money safe from muggers and fines.

-- ---------- no more wanted level ----------

-- The police pick you up after a failed bank job: 45 minutes in jail, and 10% of your cash is confiscated.
create or replace function private.arrest(p public.players) returns bigint
language plpgsql security definer set search_path = '' as $$
declare taken bigint := p.cash / 10;
begin
  update public.players set cash = cash - taken, solitary_until = now() + interval '45 minutes' where id = p.id;
  perform private.log(p.id, format('The police caught you. 45 minutes in jail and $%s confiscated.', taken));
  return taken;
end $$;

create or replace function public.commit_crime(crime_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  c public.crimes;
  chance numeric;
  gain int;
begin
  perform private.require_free(p);
  select * into c from public.crimes where id = crime_id;
  if not found then raise exception 'Unknown crime'; end if;
  if p.level < c.min_level then raise exception 'You need level % for this', c.min_level; end if;
  if p.energy < c.energy_cost then raise exception 'Not enough energy'; end if;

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
  perform private.log(me.id, format('%s caught you going through their pockets. 5 minutes in jail.', them.name));
  perform private.log(them.id, format('You caught %s trying to pick your pocket.', me.name));
  return json_build_object('success', false, 'message', format('%s caught your hand in their pocket! 5 minutes in jail.', them.name));
end $$;

create or replace function public.escape_prison() returns json
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  perform private.require_jailed(p);
  if p.tunnel < 100 then raise exception 'The tunnel is only % percent done', p.tunnel; end if;
  update public.players set solitary_until = null, tunnel = 0 where id = p.id;
  perform private.add_xp(p.id, 50);
  perform private.log(p.id, 'You crawled through your tunnel and broke out of jail!');
  return json_build_object('message', 'You''re out! You crawl up through a manhole across the street.');
end $$;

create or replace function public.work_shift() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  j public.jobs;
  rank int;
  new_rank int;
  pay bigint;
  titles text[] := array['Trainee', 'Worker', 'Senior', 'Manager'];
begin
  perform private.require_free(p);
  if p.job_id is null then raise exception 'Get a job at city hall first'; end if;
  if p.shift_at > now() - interval '4 hours' then
    raise exception 'Your next shift starts in % minutes', ceil(extract(epoch from p.shift_at + interval '4 hours' - now()) / 60);
  end if;
  if p.energy < 10 then raise exception 'Not enough energy (a shift costs 10)'; end if;
  select * into j from public.jobs where id = p.job_id;
  rank := private.job_rank(p.job_shifts);
  pay := round(j.base_pay * (1 + 0.4 * rank));
  new_rank := private.job_rank(p.job_shifts + 1);
  update public.players set energy = energy - 10, cash = cash + pay, job_shifts = job_shifts + 1, shift_at = now() where id = p.id;
  perform private.add_xp(p.id, 10 + 5 * rank);
  if new_rank > rank then
    perform private.log(p.id, format('Promoted to %s at the %s.', titles[new_rank + 1], lower(j.name)));
  end if;
  return json_build_object('pay', pay, 'promoted', new_rank > rank, 'rank', new_rank,
    'message', case when new_rank > rank
      then format('Shift done: $%s. You''ve been promoted to %s!', pay, titles[new_rank + 1])
      else format('Shift done: $%s.', pay) end);
end $$;

create or replace function public.admin_release(target_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  a public.players := private.require_admin();
  t public.players := private.load(target_id);
begin
  update public.players set solitary_until = null, infirmary_until = null where id = t.id;
  perform private.admin_log(a.id, t.id, format('%s released %s', a.name, t.name));
  perform private.log(t.id, 'An admin let you out.');
  return json_build_object('message', format('%s is free.', t.name));
end $$;

drop function public.city_job(text);
drop function private.cop_check(public.players);
drop function private.add_heat(public.players, int);
drop function private.heat(public.players);
alter table public.players drop column heat, drop column heat_at;

-- ---------- around town ----------

alter table public.players
  add column dumpster_at timestamptz,
  add column savings bigint not null default 0 check (savings >= 0);

-- Small things to do at spots on the map:
--   diner     $60 for +40 energy          hotdog    $25 for +15 energy
--   fountain  toss $10: 2% wins $250, 10% wins $30
--   hoops     5 energy: 60% to score, which gives +1 speed
--   dumpster  5 energy, once every 10 minutes: some cash, some bait, or junk
--   heist     level 5+, 30 energy: $4,000-15,000, or 45 minutes in jail and 10% of your cash
create function public.city_action(action text) returns json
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

-- ---------- bank account ----------
-- Money in the bank can't be taken in a fight, by a pickpocket or by the police. You have to visit the bank to use it.

create function public.bank_deposit(amount bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  perform private.require_free(p);
  if amount is null or amount < 1 then raise exception 'Enter an amount of at least $1'; end if;
  if amount > p.cash then raise exception 'You only have $% on you', p.cash; end if;
  update public.players set cash = cash - amount, savings = savings + amount where id = p.id;
  return json_build_object('message', format('Deposited $%s. Your balance is $%s.', amount, p.savings + amount));
end $$;

create function public.bank_withdraw(amount bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  perform private.require_free(p);
  if amount is null or amount < 1 then raise exception 'Enter an amount of at least $1'; end if;
  if amount > p.savings then raise exception 'Your balance is only $%', p.savings; end if;
  update public.players set cash = cash + amount, savings = savings - amount where id = p.id;
  return json_build_object('message', format('Withdrew $%s. Your balance is $%s.', amount, p.savings - amount));
end $$;

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.city_action, public.bank_deposit, public.bank_withdraw from public, anon;
grant execute on function public.city_action, public.bank_deposit, public.bank_withdraw to authenticated;
