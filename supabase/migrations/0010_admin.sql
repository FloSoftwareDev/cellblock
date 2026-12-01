-- Cellblock database, migration 10: admins and game settings.
-- Admins can give or take cash, release players from solitary or the infirmary, refill energy and health,
-- appoint other admins, and change the casino limits. Every admin action is written to admin_log.

alter table public.players add column is_admin boolean not null default false;

-- The game's owner (SleepyFlo) is the first admin. Skipped where that player doesn't exist (local tests).
update public.players set is_admin = true where id = 'dca4cd30-7c1a-480d-a2b7-cca7245a3c88';

-- One row of settings the whole game reads.
create table public.settings (
  id int primary key default 1 check (id = 1),
  casino_open boolean not null default true,
  min_bet bigint not null default 1 check (min_bet >= 1),
  max_bet bigint not null default 1000000 check (max_bet >= 1),
  check (min_bet <= max_bet)
);
insert into public.settings default values;
alter table public.settings enable row level security;
create policy "settings are visible to signed-in users" on public.settings for select to authenticated using (true);

create table public.admin_log (
  id bigint generated always as identity primary key,
  admin_id uuid not null references public.players (id) on delete cascade,
  target_id uuid references public.players (id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now()
);
alter table public.admin_log enable row level security;
create policy "admins see the admin log" on public.admin_log for select to authenticated
  using (exists (select 1 from public.players p where p.id = (select auth.uid()) and p.is_admin));

-- ---------- casino limits ----------

create or replace function private.require_bet(p public.players, bet bigint) returns void
language plpgsql set search_path = '' as $$
declare s public.settings;
begin
  select * into s from public.settings;
  if not s.casino_open then raise exception 'The casino is closed right now'; end if;
  if bet is null or bet < s.min_bet then raise exception 'The minimum bet is $%', s.min_bet; end if;
  if bet > s.max_bet then raise exception 'The maximum bet is $%', s.max_bet; end if;
  if bet > p.cash then raise exception 'You don''t have that much cash'; end if;
end $$;

-- ---------- admin helpers ----------

create function private.require_admin() returns public.players
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  if not p.is_admin then raise exception 'Admins only'; end if;
  return p;
end $$;

create function private.admin_log(admin_id uuid, target_id uuid, msg text) returns void
language sql security definer set search_path = '' as $$
  insert into public.admin_log (admin_id, target_id, text) values (admin_id, target_id, msg);
$$;

-- ---------- admin actions ----------

-- A positive amount gives cash, a negative one takes it (never below $0).
create function public.admin_grant_cash(target_id uuid, amount bigint) returns json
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
  perform private.log(t.id, case when change >= 0 then format('The warden gave you $%s.', change) else format('The warden took $%s from you.', -change) end);
  return json_build_object('message', format('%s now has $%s.', t.name, t.cash + change));
end $$;

create function public.admin_grant_cash_all(amount bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  a public.players := private.require_admin();
  n int;
begin
  if amount is null or amount < 1 then raise exception 'Enter an amount of at least $1'; end if;
  update public.players set cash = cash + amount;
  get diagnostics n = row_count;
  insert into public.events (player_id, text) select id, format('The warden handed everyone $%s.', amount) from public.players;
  perform private.admin_log(a.id, null, format('%s gave everyone $%s', a.name, amount));
  return json_build_object('message', format('Gave $%s to %s players.', amount, n));
end $$;

-- Lets a player out of solitary and the infirmary.
create function public.admin_release(target_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  a public.players := private.require_admin();
  t public.players := private.load(target_id);
begin
  update public.players set solitary_until = null, infirmary_until = null where id = t.id;
  perform private.admin_log(a.id, t.id, format('%s released %s', a.name, t.name));
  perform private.log(t.id, 'The warden let you out.');
  return json_build_object('message', format('%s is free.', t.name));
end $$;

create function public.admin_refill(target_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  a public.players := private.require_admin();
  t public.players := private.load(target_id);
begin
  update public.players set energy = max_energy, hp = max_hp where id = t.id;
  perform private.admin_log(a.id, t.id, format('%s refilled %s''s energy and health', a.name, t.name));
  return json_build_object('message', format('%s has full energy and health.', t.name));
end $$;

create function public.admin_set_admin(target_id uuid, value boolean) returns json
language plpgsql security definer set search_path = '' as $$
declare
  a public.players := private.require_admin();
  t public.players := private.load(target_id);
begin
  if value is null then raise exception 'Choose yes or no'; end if;
  if t.id = a.id and not value then raise exception 'You can''t remove your own admin rights'; end if;
  update public.players set is_admin = value where id = t.id;
  perform private.admin_log(a.id, t.id, format('%s %s %s', a.name, case when value then 'made an admin:' else 'removed admin from' end, t.name));
  return json_build_object('message', format('%s %s.', t.name, case when value then 'is now an admin' else 'is no longer an admin' end));
end $$;

create function public.admin_set_casino(open boolean, min_bet bigint, max_bet bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare a public.players := private.require_admin();
begin
  if open is null or min_bet is null or max_bet is null then raise exception 'Fill in every field'; end if;
  if min_bet < 1 then raise exception 'The minimum bet must be at least $1'; end if;
  if max_bet < min_bet then raise exception 'The maximum bet can''t be below the minimum'; end if;
  update public.settings s set casino_open = open, min_bet = admin_set_casino.min_bet, max_bet = admin_set_casino.max_bet where s.id = 1;
  perform private.admin_log(a.id, null, format('%s set the casino %s, bets $%s to $%s', a.name, case when open then 'open' else 'closed' end, min_bet, max_bet));
  return json_build_object('message', format('Casino %s. Bets from $%s to $%s.', case when open then 'open' else 'closed' end, min_bet, max_bet));
end $$;

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.admin_grant_cash, public.admin_grant_cash_all, public.admin_release, public.admin_refill,
  public.admin_set_admin, public.admin_set_casino from public, anon;
grant execute on function public.admin_grant_cash, public.admin_grant_cash_all, public.admin_release, public.admin_refill,
  public.admin_set_admin, public.admin_set_casino to authenticated;
