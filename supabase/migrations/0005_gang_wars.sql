-- Cellblock database, migration 5: gang bank, turf that pays hourly, and turf raids.

alter table public.gangs add column bank bigint not null default 0 check (bank >= 0);

create or replace view public.gang_standings with (security_invoker = true) as
  select g.id, g.name, g.tag, g.leader_id, count(p.id)::int as members,
    coalesce(sum(p.level), 0)::int as total_level, coalesce(sum(p.cash), 0)::bigint as total_cash, g.bank
  from public.gangs g left join public.players p on p.gang_id = g.id
  group by g.id;

create table public.territories (
  id text primary key,
  name text not null,
  description text not null,
  income_per_hour int not null,
  guard_power int not null,
  sort int not null,
  owner_gang_id uuid references public.gangs (id) on delete set null,
  protected_until timestamptz,
  paid_at timestamptz not null default now()
);
create index territories_owner_idx on public.territories (owner_gang_id);

insert into public.territories (id, name, description, income_per_hour, guard_power, sort) values
  ('laundry', 'Laundry room', 'Hot, loud and nobody hears a thing.', 300, 60, 1),
  ('kitchen', 'Kitchen', 'Whoever runs the kitchen runs the black market for food.', 500, 90, 2),
  ('library', 'Library', 'Quiet corners for quiet deals.', 800, 130, 3),
  ('chapel', 'Chapel', 'Confessions are worth paying for.', 1200, 180, 4),
  ('guard-tower', 'Guard tower', 'See everything coming.', 2000, 260, 5),
  ('wardens-wing', 'Warden''s wing', 'The whole prison answers to whoever holds this.', 3500, 380, 6);

alter table public.territories enable row level security;
create policy "turf is visible to signed-in users" on public.territories
  for select to authenticated using (true);

-- ---------- helpers ----------

-- Pays a gang everything its turf has earned since it was last paid.
create function private.pay_gang(gid uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  t public.territories;
  earned bigint;
  total bigint := 0;
begin
  for t in select * from public.territories where owner_gang_id = gid for update loop
    earned := floor(t.income_per_hour * extract(epoch from now() - t.paid_at) / 3600);
    total := total + earned;
    update public.territories set paid_at = now() where id = t.id;
  end loop;
  update public.gangs set bank = bank + total where id = gid;
  return total;
end $$;

-- A gang's combined fighting power: each member's stats plus gear.
create function private.gang_power(gid uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum((e).strength + (e).defense + (e).speed), 0)::bigint
  from (select private.effective(p) as e from public.players p where p.gang_id = gid) members;
$$;

-- Raider: own stats plus gear, plus a quarter of every gangmate's.
create function private.raid_power(p public.players) returns bigint
language sql stable security definer set search_path = '' as $$
  select ((e).strength + (e).defense + (e).speed
    + (private.gang_power(p.gang_id) - ((e).strength + (e).defense + (e).speed)) / 4)::bigint
  from (select private.effective(p) as e) me;
$$;

create function private.defense_power(t public.territories) returns bigint
language sql stable security definer set search_path = '' as $$
  select case when t.owner_gang_id is null then t.guard_power::bigint
    else greatest(t.guard_power::bigint, private.gang_power(t.owner_gang_id)) end;
$$;

-- ---------- actions ----------

-- Collects turf income into your gang's bank. Returns what was collected.
create function public.collect_turf() returns bigint
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  if p.gang_id is null then raise exception 'You''re not in a gang'; end if;
  return private.pay_gang(p.gang_id);
end $$;

-- Your raid odds for every territory, so the page can show them.
create function public.raid_odds() returns table (territory_id text, attack bigint, defense bigint, chance int)
language sql security definer set search_path = '' as $$
  select t.id, private.raid_power(p), private.defense_power(t),
    round(100.0 * private.raid_power(p) / (private.raid_power(p) + private.defense_power(t)))::int
  from public.territories t, private.me() p
  where p.gang_id is not null;
$$;

-- Costs 25 energy. Win: the turf is your gang's, protected for 30 minutes. Lose: -30% health.
create function public.raid_territory(territory_id text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  t public.territories;
  g public.gangs;
  attack bigint;
  defense bigint;
  chance numeric;
  injury int;
begin
  perform private.require_free(p);
  if p.gang_id is null then raise exception 'Join a gang to raid turf'; end if;
  if p.energy < 25 then raise exception 'Not enough energy (raiding costs 25)'; end if;
  select * into t from public.territories where id = territory_id for update;
  if not found then raise exception 'Unknown territory'; end if;
  if t.owner_gang_id = p.gang_id then raise exception 'Your gang already holds %', t.name; end if;
  if t.protected_until > now() then
    raise exception '% was just taken and is protected for % more minutes', t.name, ceil(extract(epoch from t.protected_until - now()) / 60);
  end if;

  attack := private.raid_power(p);
  defense := private.defense_power(t);
  chance := attack::numeric / (attack + defense);
  select * into g from public.gangs where id = p.gang_id;

  if random() < chance then
    if t.owner_gang_id is not null then perform private.pay_gang(t.owner_gang_id); end if;
    update public.territories set owner_gang_id = p.gang_id, protected_until = now() + interval '30 minutes', paid_at = now()
      where id = t.id;
    update public.players set energy = energy - 25 where id = p.id;
    perform private.add_xp(p.id, 50);
    perform private.log(p.id, format('You took the %s for %s.', t.name, g.name));
    return json_build_object('success', true, 'message', format('You took the %s for %s!', t.name, g.name));
  end if;

  injury := greatest(1, p.max_hp * 3 / 10);
  update public.players set energy = energy - 25, hp = greatest(0, hp - injury) where id = p.id;
  perform private.log(p.id, format('Your raid on the %s failed. You lost %s health.', t.name, injury));
  return json_build_object('success', false, 'message', format('The raid on the %s failed. You lost %s health.', t.name, injury));
end $$;

create function public.deposit_to_gang(amount bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare p public.players := private.me();
begin
  if p.gang_id is null then raise exception 'You''re not in a gang'; end if;
  if amount is null or amount < 1 then raise exception 'Deposit at least $1'; end if;
  if amount > p.cash then raise exception 'You don''t have that much cash'; end if;
  update public.players set cash = cash - amount where id = p.id;
  update public.gangs set bank = bank + amount where id = p.gang_id;
  perform private.log(p.id, format('You put $%s in the gang bank.', amount));
  return json_build_object('message', format('Deposited $%s.', amount));
end $$;

create function public.withdraw_from_gang(amount bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gangs;
begin
  select * into g from public.gangs where id = p.gang_id for update;
  if not found then raise exception 'You''re not in a gang'; end if;
  if g.leader_id <> p.id then raise exception 'Only the gang leader can withdraw'; end if;
  if amount is null or amount < 1 then raise exception 'Withdraw at least $1'; end if;
  if amount > g.bank then raise exception 'The gang bank only has %', '$' || g.bank; end if;
  update public.gangs set bank = bank - amount where id = g.id;
  update public.players set cash = cash + amount where id = p.id;
  perform private.log(p.id, format('You took $%s from the gang bank.', amount));
  return json_build_object('message', format('Withdrew $%s.', amount));
end $$;

-- ---------- permissions ----------

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.collect_turf, public.raid_odds, public.raid_territory,
  public.deposit_to_gang, public.withdraw_from_gang from public, anon;
grant execute on function public.collect_turf, public.raid_odds, public.raid_territory,
  public.deposit_to_gang, public.withdraw_from_gang to authenticated;
