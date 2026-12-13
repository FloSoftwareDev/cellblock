-- Cellblock database, migration 27: dungeons.
-- Three dungeons under and around the city: the sewers (manhole in the alley), the old subway (downtown) and the
-- old prison wing (next to the jail gate). A run costs energy and starts with a random seed. You play it in the
-- browser, which sends what you pressed, tick by tick, to the dungeon Edge Function (supabase/functions/dungeon).
-- That function replays the inputs with the same simulation (supabase/functions/_shared/dungeon.js) and saves the
-- result here through public.dungeon_save, which only the service role can call. So nothing the browser claims
-- counts: only what the replay says happened.
--
-- Climb out the ladder and the cash and gear you picked up are yours; gear that doesn't fit in your bag goes to the
-- fence for half its shop price. Die and the run is over with nothing. A run you walk away from is kept for 30
-- minutes, so a reload picks it up again.

create table public.dungeons (
  id text primary key, -- the key in TIERS in supabase/functions/_shared/dungeon.js
  name text not null,
  description text not null,
  min_level int not null,
  energy int not null,
  sort int not null
);
insert into public.dungeons values
  ('sewers', 'The sewers', 'Rats and junkies in the tunnels under the alley. A gator lives at the bottom.', 3, 15, 1),
  ('subway', 'The old subway', 'A closed line under downtown. Stray dogs, taggers, and the conductor.', 8, 20, 2),
  ('wing', 'The old prison wing', 'The wing they shut down. Lifers, crooked guards, and the old warden.', 14, 25, 3);
alter table public.dungeons enable row level security;
create policy "dungeons are visible to signed-in users" on public.dungeons for select to authenticated using (true);

create table public.dungeon_runs (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players (id) on delete cascade,
  dungeon_id text not null references public.dungeons (id),
  seed int not null,
  stats jsonb not null, -- strength, defense, speed (with gear) and maxHp when the run started
  state jsonb, -- the simulation as of `tick`; null until the first inputs arrive
  tick int not null default 0,
  status text not null default 'active' check (status in ('active', 'escaped', 'dead', 'abandoned')),
  started_at timestamptz not null default now(),
  saved_at timestamptz not null default now()
);
create unique index dungeon_runs_active_idx on public.dungeon_runs (player_id) where status = 'active';
alter table public.dungeon_runs enable row level security;
create policy "players see their own runs" on public.dungeon_runs for select to authenticated using (player_id = auth.uid());

create function private.run_json(r public.dungeon_runs) returns json
language sql stable set search_path = '' as $$
  select json_build_object('id', r.id, 'dungeon_id', r.dungeon_id, 'seed', r.seed, 'stats', r.stats,
    'state', r.state, 'tick', r.tick, 'status', r.status);
$$;

-- Starts a run, or picks up the one you left less than 30 minutes ago.
create function public.start_dungeon(dungeon_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  d public.dungeons;
  r public.dungeon_runs;
  e public.players;
begin
  perform private.require_free(p);
  select * into r from public.dungeon_runs where player_id = p.id and status = 'active' for update;
  if found and r.saved_at > now() - interval '30 minutes' then return private.run_json(r); end if;
  if found then update public.dungeon_runs set status = 'abandoned' where id = r.id; end if;

  select * into d from public.dungeons where id = start_dungeon.dungeon_id;
  if not found then raise exception 'Unknown dungeon'; end if;
  if p.level < d.min_level then raise exception 'You need level % for %', d.min_level, d.name; end if;
  if p.energy < d.energy then raise exception 'Not enough energy (% costs %)', d.name, d.energy; end if;
  e := private.effective(p);
  update public.players set energy = energy - d.energy where id = p.id;
  insert into public.dungeon_runs (player_id, dungeon_id, seed, stats)
  values (p.id, d.id, floor(random() * 2147483647)::int,
    jsonb_build_object('strength', e.strength, 'defense', e.defense, 'speed', e.speed, 'maxHp', p.max_hp))
  returning * into r;
  return private.run_json(r);
end $$;

-- Saves a run the dungeon Edge Function has replayed up to `tick`. Service role only.
create function public.dungeon_save(run_id bigint, from_tick int, tick int, state jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare
  r public.dungeon_runs;
  new_status text := state->>'status';
begin
  select * into r from public.dungeon_runs where id = run_id for update;
  if not found or r.status <> 'active' then raise exception 'That run is over'; end if;
  if r.tick <> from_tick then raise exception 'Out of step: the run is at tick %', r.tick; end if;
  -- 20 ticks a second can't be outrun, give or take a few seconds of clock difference
  if tick > extract(epoch from now() - r.started_at) * 20 + 100 then raise exception 'Faster than the clock'; end if;
  if new_status not in ('active', 'escaped', 'dead') then raise exception 'Bad run status %', new_status; end if;
  update public.dungeon_runs set state = dungeon_save.state, tick = dungeon_save.tick, status = new_status, saved_at = now()
    where id = r.id returning * into r;
  if new_status = 'escaped' then return private.dungeon_reward(r); end if;
  if new_status = 'dead' then
    perform private.log(r.player_id, format('You blacked out in %s and lost everything you found.',
      (select lower(d.name) from public.dungeons d where d.id = r.dungeon_id)));
    return json_build_object('message', 'You blacked out. Everything you found is gone.');
  end if;
  return json_build_object('message', null);
end $$;

-- Whether a player's gear bag has room for one more piece.
create function private.bag_has_room(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) < private.gear_cap() from public.gear g where g.owner_id = pid;
$$;

-- Hands over what the run found: cash, gear (or the fence's price for gear that doesn't fit), and xp.
create function private.dungeon_reward(r public.dungeon_runs) returns json
language plpgsql security definer set search_path = '' as $$
declare
  d public.dungeons;
  g jsonb;
  i public.items;
  found_cash bigint := (r.state->'loot'->>'cash')::bigint;
  kills int := (r.state->>'kills')::int;
  boss boolean := (r.state->>'boss')::boolean;
  kept int := 0;
  fenced bigint := 0;
  best int := -1;
  best_item text;
begin
  select * into d from public.dungeons where id = r.dungeon_id;
  for g in select * from jsonb_array_elements(r.state->'loot'->'gear') loop
    select * into i from public.items where id = g->>'item';
    if private.bag_has_room(r.player_id) then
      perform private.give_gear(r.player_id, i.id, (g->>'rarity')::int, 'dungeon');
      kept := kept + 1;
    else
      fenced := fenced + i.price / 2;
    end if;
    if (g->>'rarity')::int > best then best := (g->>'rarity')::int; best_item := i.name; end if;
  end loop;
  update public.players set cash = cash + found_cash + fenced where id = r.player_id;
  perform private.add_xp(r.player_id, kills * 3 + case when boss then 50 else 0 end);
  perform private.log(r.player_id, format('You climbed out of %s with $%s%s%s.', lower(d.name), found_cash + fenced,
    case when kept > 0 then format(' and %s piece%s of gear', kept, case when kept = 1 then '' else 's' end) else '' end,
    case when fenced > 0 then ' (the fence took what didn''t fit in your bag)' else '' end));
  if boss or best >= 3 then
    perform private.feed('dungeon', r.player_id, jsonb_build_object('dungeon', d.name, 'boss', boss,
      'rarity', case when best >= 0 then (array['common', 'uncommon', 'rare', 'epic', 'legendary'])[best + 1] end,
      'item', best_item));
  end if;
  return json_build_object('message', format('You made it out with $%s%s.', found_cash + fenced,
    case when kept > 0 then format(' and %s piece%s of gear', kept, case when kept = 1 then '' else 's' end) else '' end),
    'cash', found_cash + fenced, 'gear', kept, 'fenced', fenced);
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.start_dungeon(text), public.dungeon_save(bigint, int, int, jsonb) from public, anon, authenticated;
grant execute on function public.start_dungeon(text) to authenticated;
grant execute on function public.dungeon_save(bigint, int, int, jsonb) to service_role;
