-- Cellblock database. Run this whole file once in the Supabase SQL editor.
-- All game actions are functions running on the server, so players cannot change
-- their own cash or stats from the browser.

create schema if not exists private;

-- ---------- tables ----------

create table public.players (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  avatar_url text,
  cash bigint not null default 500 check (cash >= 0),
  level int not null default 1,
  xp int not null default 0,
  energy int not null default 100,
  max_energy int not null default 100,
  hp int not null default 100,
  max_hp int not null default 100,
  strength int not null default 10,
  defense int not null default 10,
  speed int not null default 10,
  solitary_until timestamptz,
  infirmary_until timestamptz,
  regen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.crimes (
  id text primary key,
  name text not null,
  description text not null,
  energy_cost int not null,
  min_level int not null,
  success_chance numeric not null,
  cash_min int not null,
  cash_max int not null,
  xp int not null,
  solitary_minutes int not null,
  sort int not null
);

create table public.events (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players (id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now()
);
create index events_player_idx on public.events (player_id, created_at desc);

insert into public.crimes values
  ('pickpocket', 'Pickpocket an inmate', 'Lift a few bucks from someone in the chow line.', 5, 1, 0.80, 10, 40, 5, 2, 1),
  ('canteen', 'Raid the canteen', 'Sneak snacks out of the canteen to sell.', 10, 2, 0.70, 40, 120, 12, 5, 2),
  ('smuggle', 'Smuggle contraband', 'Move a package past the guards during visiting hours.', 15, 4, 0.60, 120, 350, 25, 10, 3),
  ('bribe', 'Bribe a guard', 'Pay off a guard and resell the favor.', 20, 7, 0.55, 300, 900, 45, 15, 4),
  ('card-ring', 'Run a card ring', 'Rig the cell block poker night.', 25, 10, 0.50, 800, 2200, 80, 20, 5),
  ('warden', 'Rob the warden''s office', 'Crack the safe in the warden''s office.', 40, 15, 0.40, 3000, 8000, 160, 30, 6);

-- ---------- row level security: read only, writes go through functions ----------

alter table public.players enable row level security;
alter table public.crimes enable row level security;
alter table public.events enable row level security;

create policy "players are visible to signed-in users" on public.players
  for select to authenticated using (true);
create policy "crimes are visible to signed-in users" on public.crimes
  for select to authenticated using (true);
create policy "players see their own events" on public.events
  for select to authenticated using (player_id = auth.uid());

-- ---------- new players ----------

create function private.create_player() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.players (id, name, avatar_url)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data -> 'custom_claims' ->> 'global_name',
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      'Inmate'
    ),
    new.raw_user_meta_data ->> 'avatar_url'
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.create_player();

-- ---------- internal helpers ----------

-- Every full 5 minutes: +5 energy and +10% max hp.
create function private.regen(pid uuid) returns void
language sql security definer set search_path = '' as $$
  update public.players p set
    energy = least(p.max_energy, p.energy + 5 * t.ticks),
    hp = least(p.max_hp, p.hp + (p.max_hp / 10) * t.ticks),
    regen_at = p.regen_at + t.ticks * interval '5 minutes'
  from (
    select floor(extract(epoch from now() - regen_at) / 300)::int as ticks
    from public.players where id = pid
  ) t
  where p.id = pid and t.ticks > 0;
$$;

-- Locks and returns a player after applying regen.
create function private.load(pid uuid) returns public.players
language plpgsql security definer set search_path = '' as $$
declare p public.players;
begin
  perform private.regen(pid);
  select * into p from public.players where id = pid for update;
  if not found then raise exception 'Player not found'; end if;
  return p;
end $$;

create function private.me() returns public.players
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  return private.load(auth.uid());
end $$;

create function private.require_free(p public.players) returns void
language plpgsql set search_path = '' as $$
begin
  if p.solitary_until > now() then
    raise exception 'You are in solitary for % more minutes', ceil(extract(epoch from p.solitary_until - now()) / 60);
  end if;
  if p.infirmary_until > now() then
    raise exception 'You are in the infirmary for % more minutes', ceil(extract(epoch from p.infirmary_until - now()) / 60);
  end if;
end $$;

create function private.log(pid uuid, msg text) returns void
language sql security definer set search_path = '' as $$
  insert into public.events (player_id, text) values (pid, msg);
$$;

-- Adds xp; each level needs level * 100 xp and gives +5 max energy and +10 max hp.
create function private.add_xp(pid uuid, amount int) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.players;
begin
  update public.players set xp = xp + amount where id = pid returning * into p;
  while p.xp >= p.level * 100 loop
    update public.players set
      xp = xp - level * 100, level = level + 1,
      max_energy = max_energy + 5, max_hp = max_hp + 10
    where id = pid returning * into p;
    perform private.log(pid, format('You reached level %s.', p.level));
  end loop;
end $$;

create function private.require_bet(p public.players, bet bigint) returns void
language plpgsql set search_path = '' as $$
begin
  if bet is null or bet < 1 then raise exception 'Bet must be at least $1'; end if;
  if bet > p.cash then raise exception 'You don''t have that much cash'; end if;
end $$;

-- ---------- player actions ----------

create function public.refresh_me() returns public.players
language sql security definer set search_path = '' as $$
  select private.me();
$$;

create function public.commit_crime(crime_id text) returns json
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
  perform private.log(p.id, format('%s: caught, %s minutes in solitary.', c.name, c.solitary_minutes));
  return json_build_object('success', false,
    'message', format('Caught by the guards! %s minutes in solitary.', c.solitary_minutes));
end $$;

-- Every 5 energy spent gives +1 to the chosen stat.
create function public.train(stat text, sessions int) returns json
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  perform private.require_free(p);
  if sessions is null or sessions < 1 then raise exception 'Train at least once'; end if;
  if stat not in ('strength', 'defense', 'speed') then raise exception 'Unknown stat'; end if;
  if p.energy < sessions * 5 then raise exception 'Not enough energy'; end if;
  update public.players set
    energy = energy - sessions * 5,
    strength = strength + case when stat = 'strength' then sessions else 0 end,
    defense = defense + case when stat = 'defense' then sessions else 0 end,
    speed = speed + case when stat = 'speed' then sessions else 0 end
  where id = p.id;
  return json_build_object('message', format('You trained %s %s times: +%s %s.', stat, sessions, sessions, stat));
end $$;

create function private.hit(attacker public.players, defender public.players) returns int
language sql set search_path = '' as $$
  select case
    when random() < least(0.4, 0.1 * defender.speed::numeric / attacker.speed) then 0
    else greatest(1, round(attacker.strength * (0.75 + random() * 0.5) * 3
      * attacker.strength::numeric / (attacker.strength + defender.defense)))::int
  end;
$$;

-- Turn-based fight. The faster fighter swings first. Max 40 swings, then nobody wins.
create function public.attack(target_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  me public.players;
  them public.players;
  my_hp int;
  their_hp int;
  my_turn boolean;
  dmg int;
  rounds text[] := '{}';
  loot bigint;
  won boolean;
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
  if them.solitary_until > now() then raise exception '% is in solitary', them.name; end if;
  if them.infirmary_until > now() then raise exception '% is in the infirmary', them.name; end if;

  my_hp := me.hp;
  their_hp := them.hp;
  my_turn := me.speed >= them.speed;
  for i in 1..40 loop
    if my_turn then
      dmg := private.hit(me, them);
      their_hp := greatest(0, their_hp - dmg);
      rounds := rounds || case when dmg = 0 then format('%s dodged your swing.', them.name)
        else format('You hit %s for %s.', them.name, dmg) end;
    else
      dmg := private.hit(them, me);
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

  won := their_hp = 0;
  if won then
    loot := them.cash / 10;
    update public.players set cash = cash + loot where id = me.id;
    update public.players set cash = cash - loot, infirmary_until = now() + interval '15 minutes' where id = them.id;
    perform private.add_xp(me.id, 20 + 5 * them.level);
    perform private.log(me.id, format('You beat %s and took $%s.', them.name, loot));
    perform private.log(them.id, format('%s beat you and took $%s. You are in the infirmary.', me.name, loot));
    return json_build_object('result', 'win', 'rounds', rounds, 'cash', loot,
      'message', format('You beat %s and took $%s!', them.name, loot));
  end if;

  loot := me.cash / 10;
  update public.players set cash = cash - loot, infirmary_until = now() + interval '15 minutes' where id = me.id;
  update public.players set cash = cash + loot where id = them.id;
  perform private.add_xp(them.id, 20 + 5 * me.level);
  perform private.log(me.id, format('%s beat you and took $%s. You are in the infirmary.', them.name, loot));
  perform private.log(them.id, format('%s attacked you and lost. You took $%s.', me.name, loot));
  return json_build_object('result', 'loss', 'rounds', rounds, 'cash', loot,
    'message', format('%s beat you and took $%s. 15 minutes in the infirmary.', them.name, loot));
end $$;

-- ---------- casino ----------

-- Three reels. Symbol weights out of 16; three of a kind pays the multiplier (about 93% return).
create function public.play_slots(bet bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  reels text[] := '{}';
  r int;
  mult int := 0;
  payout bigint;
begin
  perform private.require_free(p);
  perform private.require_bet(p, bet);
  for i in 1..3 loop
    r := floor(random() * 16)::int;
    reels := reels || case
      when r < 5 then 'cherry' when r < 10 then 'lemon' when r < 13 then 'bar'
      when r < 15 then 'seven' else 'diamond' end;
  end loop;
  if reels[1] = reels[2] and reels[2] = reels[3] then
    mult := case reels[1] when 'cherry' then 9 when 'lemon' then 9 when 'bar' then 25
      when 'seven' then 75 else 300 end;
  end if;
  payout := bet * mult;
  update public.players set cash = cash - bet + payout where id = p.id;
  if mult > 0 then perform private.log(p.id, format('Slots: won $%s.', payout - bet)); end if;
  return json_build_object('reels', reels, 'payout', payout, 'net', payout - bet);
end $$;

-- Roll 1-100; win when the roll is at or under your target. Pays 95/target times the bet.
create function public.play_dice(bet bigint, target int) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  roll int := 1 + floor(random() * 100)::int;
  payout bigint := 0;
begin
  perform private.require_free(p);
  perform private.require_bet(p, bet);
  if target is null or target < 2 or target > 95 then raise exception 'Target must be between 2 and 95'; end if;
  if roll <= target then payout := floor(bet * 95.0 / target); end if;
  update public.players set cash = cash - bet + payout where id = p.id;
  if payout > 0 then perform private.log(p.id, format('Dice: won $%s.', payout - bet)); end if;
  return json_build_object('roll', roll, 'payout', payout, 'net', payout - bet);
end $$;

-- ---------- permissions ----------

revoke all on schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.refresh_me, public.commit_crime, public.train, public.attack,
  public.play_slots, public.play_dice from public, anon;
grant execute on function public.refresh_me, public.commit_crime, public.train, public.attack,
  public.play_slots, public.play_dice to authenticated;
