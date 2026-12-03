-- Cellblock database, migration 17: linking the game with the clan's Discord bot.
--
-- 1. An activity feed (public.city_feed) the bot reads every minute, to announce big moments in Discord and to
--    count game activity in the bot (shifts count as work days, catches count for fishing quests, fights, heists
--    and turf raids hit the bot's weekly raid boss). It is filled automatically by triggers, so no game function
--    had to change.
-- 2. A cash exchange with the bot (bot XP <-> game cash at a fixed rate the bot sets). Every transfer has a unique
--    reference, so a repeat (after a dropped connection) never pays twice, and is kept in public.bot_transfers.
--    Each player can move at most settings.bot_exchange_daily cash each way per day, and admins can switch the
--    exchange off with settings.bot_exchange_open.
--
-- Everything here can only be called with the service role key (the bot's secret key, kept in the bot's settings).
-- Players can't read the feed or the transfers, and can't call these functions.

-- ---------- the activity feed ----------

create table public.city_feed (
  id bigint generated always as identity primary key,
  kind text not null,          -- catch, shift, promotion, record, heist, busted, jailbreak, fight, turf
  player_id uuid references public.players (id) on delete cascade,
  data jsonb not null default '{}',
  at timestamptz not null default now()
);
create index city_feed_at_idx on public.city_feed (at);
alter table public.city_feed enable row level security;   -- no policies: only the service role reads it

create function private.feed(k text, pid uuid, d jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare new_id bigint;
begin
  insert into public.city_feed (kind, player_id, data) values (k, pid, d) returning id into new_id;
  if new_id % 500 = 0 then
    delete from public.city_feed where at < now() - interval '30 days';
  end if;
end $$;

-- Every catch.
create function private.feed_catch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare f public.fish;
begin
  select * into f from public.fish where id = new.fish_id;
  perform private.feed('catch', new.player_id, jsonb_build_object(
    'fish_id', f.id, 'fish', f.name, 'rarity', f.rarity, 'kg', new.kg, 'value', new.value));
  return new;
end $$;
create trigger catches_feed after insert on public.catches for each row execute function private.feed_catch();

-- Every job shift (job_shifts only goes up when a shift is worked).
create function private.feed_shift() returns trigger
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  if new.job_id is not null and new.job_shifts = old.job_shifts + 1 then
    select * into j from public.jobs where id = new.job_id;
    perform private.feed('shift', new.id, jsonb_build_object(
      'job_id', j.id, 'job', j.name, 'shifts', new.job_shifts, 'rank', private.job_rank(new.job_shifts)));
  end if;
  return new;
end $$;
create trigger players_shift_feed after update of job_shifts on public.players
  for each row execute function private.feed_shift();

-- Big moments, recognised from the player's activity log. If one of these messages is reworded, the matching
-- test in 12_bot_link_test.sql fails, so the feed can't silently stop.
create function private.feed_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m text[];
begin
  m := regexp_match(new.text, '^You robbed the bank for \$(\d+)\.$');
  if m is not null then
    perform private.feed('heist', new.player_id, jsonb_build_object('cash', m[1]::bigint));
    return new;
  end if;
  m := regexp_match(new.text, '^The police caught you\. (\d+) minutes in jail and \$(\d+) confiscated\.$');
  if m is not null then
    perform private.feed('busted', new.player_id, jsonb_build_object('minutes', m[1]::int, 'cash', m[2]::bigint));
    return new;
  end if;
  m := regexp_match(new.text, '^Promoted to (.+) at the (.+)\.$');
  if m is not null then
    perform private.feed('promotion', new.player_id, jsonb_build_object('title', m[1], 'job', m[2]));
    return new;
  end if;
  m := regexp_match(new.text, '^New record: a ([0-9.]+) kg (.+)!$');
  if m is not null then
    perform private.feed('record', new.player_id, jsonb_build_object('kg', m[1]::numeric, 'fish', m[2]));
    return new;
  end if;
  if new.text = 'You crawled through your tunnel and broke out of jail!' then
    perform private.feed('jailbreak', new.player_id, '{}'::jsonb);
    return new;
  end if;
  m := regexp_match(new.text, '^You beat (.+) and took \$(\d+)\.$');
  if m is not null then
    perform private.feed('fight', new.player_id, jsonb_build_object('target', m[1], 'cash', m[2]::bigint));
    return new;
  end if;
  m := regexp_match(new.text, '^You took the (.+) for (.+)\.$');
  if m is not null then
    perform private.feed('turf', new.player_id, jsonb_build_object('territory', m[1], 'gang', m[2]));
  end if;
  return new;
end $$;
create trigger events_feed after insert on public.events for each row execute function private.feed_event();

-- The feed after a given id, oldest first, with each player's Discord id and name.
create function public.bot_feed(after_id bigint, size int default 200) returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(x order by x.id), '[]'::json) from (
    select f.id, f.kind, p.discord_id, p.name, f.data, f.at
    from public.city_feed f left join public.players p on p.id = f.player_id
    where f.id > coalesce(after_id, 0)
    order by f.id
    limit least(greatest(coalesce(size, 200), 1), 500)) x;
$$;

-- ---------- the cash exchange ----------

alter table public.settings
  add column bot_exchange_open boolean not null default true,
  add column bot_exchange_daily bigint not null default 50000 check (bot_exchange_daily >= 0);

create table public.bot_transfers (
  ref text primary key,                  -- the bot's own id for the transfer
  player_id uuid not null references public.players (id) on delete cascade,
  cash bigint not null,                  -- + the player got cash (paid XP in the bot), - the player paid cash (got XP)
  xp bigint not null,                    -- the XP the bot moved the other way (for the record)
  at timestamptz not null default now()
);
create index bot_transfers_player_idx on public.bot_transfers (player_id, at);
alter table public.bot_transfers enable row level security;   -- no policies: only the service role reads it

-- Gives (cash > 0) or takes (cash < 0) game cash for an exchange the bot is making. Safe to repeat with the same ref:
-- a repeat changes nothing and returns the first result with "repeat": true.
create function public.bot_exchange(discord_id text, cash bigint, xp bigint, ref text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players;
  s public.settings;
  t public.bot_transfers;
  moved bigint;
begin
  if ref is null or char_length(ref) not between 8 and 64 then raise exception 'A transfer needs a ref (8-64 characters)'; end if;
  select * into t from public.bot_transfers where bot_transfers.ref = bot_exchange.ref;
  if found then
    select * into p from public.players where id = t.player_id;
    return json_build_object('repeat', true, 'cash', t.cash, 'xp', t.xp, 'balance', p.cash);
  end if;
  if cash is null or cash = 0 then raise exception 'Nothing to exchange'; end if;
  select * into p from public.players where players.discord_id = bot_exchange.discord_id for update;
  if not found then raise exception 'That Discord account hasn''t played Cellblock yet'; end if;
  select * into s from public.settings where id = 1;
  if not s.bot_exchange_open then raise exception 'The exchange is closed right now'; end if;
  perform private.require_free(p);
  if cash < 0 and p.cash < -cash then raise exception 'You only have $% cash on hand', p.cash; end if;
  select coalesce(sum(abs(bt.cash)), 0) into moved from public.bot_transfers bt
    where bt.player_id = p.id and bt.at > now() - interval '1 day' and sign(bt.cash) = sign(bot_exchange.cash);
  if moved + abs(cash) > s.bot_exchange_daily then
    raise exception 'Daily exchange limit: $% more today', greatest(s.bot_exchange_daily - moved, 0);
  end if;
  update public.players set cash = players.cash + bot_exchange.cash where id = p.id returning * into p;
  insert into public.bot_transfers (ref, player_id, cash, xp)
    values (bot_exchange.ref, p.id, bot_exchange.cash, coalesce(bot_exchange.xp, 0));
  perform private.log(p.id, case when cash > 0
    then format('Exchanged %s bot XP for $%s.', coalesce(xp, 0), cash)
    else format('Exchanged $%s for %s bot XP.', -cash, coalesce(xp, 0)) end);
  return json_build_object('repeat', false, 'cash', cash, 'xp', coalesce(xp, 0), 'balance', p.cash);
end $$;

-- What a player can still exchange today (each way), and whether the exchange is open.
create function public.bot_exchange_status(discord_id text) returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'open', s.bot_exchange_open, 'daily', s.bot_exchange_daily, 'cash', p.cash,
    'jailed', p.solitary_until > now() or p.infirmary_until > now(),
    'in_left', greatest(s.bot_exchange_daily - coalesce((select sum(bt.cash) from public.bot_transfers bt
      where bt.player_id = p.id and bt.cash > 0 and bt.at > now() - interval '1 day'), 0), 0),
    'out_left', greatest(s.bot_exchange_daily - coalesce((select -sum(bt.cash) from public.bot_transfers bt
      where bt.player_id = p.id and bt.cash < 0 and bt.at > now() - interval '1 day'), 0), 0))
  from public.settings s, public.players p
  where s.id = 1 and p.discord_id = bot_exchange_status.discord_id;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.bot_feed(bigint, int), public.bot_exchange(text, bigint, bigint, text),
  public.bot_exchange_status(text) from public, anon, authenticated;
grant execute on function public.bot_feed(bigint, int), public.bot_exchange(text, bigint, bigint, text),
  public.bot_exchange_status(text) to service_role;
