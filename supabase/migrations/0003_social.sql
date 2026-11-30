-- Cellblock database, migration 3: yard chat and gangs.

-- ---------- gangs ----------

create table public.gangs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 3 and 24),
  tag text not null check (tag ~ '^[A-Z0-9]{2,4}$'),
  leader_id uuid not null references public.players (id),
  created_at timestamptz not null default now()
);
create unique index gangs_name_idx on public.gangs (lower(name));
create unique index gangs_tag_idx on public.gangs (tag);

alter table public.players add column gang_id uuid references public.gangs (id) on delete set null;
create index players_gang_idx on public.players (gang_id);

alter table public.gangs enable row level security;
create policy "gangs are visible to signed-in users" on public.gangs
  for select to authenticated using (true);

-- Members, total level and total cash per gang, for the rankings.
create view public.gang_standings with (security_invoker = true) as
  select g.id, g.name, g.tag, g.leader_id, count(p.id)::int as members,
    coalesce(sum(p.level), 0)::int as total_level, coalesce(sum(p.cash), 0)::bigint as total_cash
  from public.gangs g left join public.players p on p.gang_id = g.id
  group by g.id;
grant select on public.gang_standings to authenticated;

-- ---------- yard chat ----------

create table public.messages (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index messages_created_idx on public.messages (created_at desc);

alter table public.messages enable row level security;
create policy "chat is visible to signed-in users" on public.messages
  for select to authenticated using (true);
alter publication supabase_realtime add table public.messages;

-- ---------- actions ----------

-- Starting a gang costs $5,000. Names are 3-24 characters; tags are 2-4 letters or digits.
create function public.create_gang(gang_name text, gang_tag text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gangs;
  clean_name text := btrim(gang_name);
  clean_tag text := upper(btrim(gang_tag));
begin
  if p.gang_id is not null then raise exception 'Leave your gang first'; end if;
  if clean_name is null or char_length(clean_name) not between 3 and 24 then raise exception 'Gang names are 3 to 24 characters'; end if;
  if clean_tag is null or clean_tag !~ '^[A-Z0-9]{2,4}$' then raise exception 'Tags are 2 to 4 letters or digits'; end if;
  if exists (select 1 from public.gangs where lower(name) = lower(clean_name)) then raise exception 'That gang name is taken'; end if;
  if exists (select 1 from public.gangs where tag = clean_tag) then raise exception 'That tag is taken'; end if;
  if p.cash < 5000 then raise exception 'Starting a gang costs $5000'; end if;
  insert into public.gangs (name, tag, leader_id) values (clean_name, clean_tag, p.id) returning * into g;
  update public.players set cash = cash - 5000, gang_id = g.id where id = p.id;
  perform private.log(p.id, format('You started the gang %s [%s].', g.name, g.tag));
  return json_build_object('message', format('You started %s [%s].', g.name, g.tag));
end $$;

create function public.join_gang(gang_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gangs;
begin
  if p.gang_id is not null then raise exception 'Leave your gang first'; end if;
  select * into g from public.gangs where id = gang_id;
  if not found then raise exception 'That gang no longer exists'; end if;
  update public.players set gang_id = g.id where id = p.id;
  perform private.log(p.id, format('You joined %s [%s].', g.name, g.tag));
  return json_build_object('message', format('You joined %s.', g.name));
end $$;

-- When the leader leaves, the highest-level member takes over; an empty gang is disbanded.
create function public.leave_gang() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  g public.gangs;
  heir uuid;
begin
  select * into g from public.gangs where id = p.gang_id for update;
  if not found then raise exception 'You''re not in a gang'; end if;
  update public.players set gang_id = null where id = p.id;
  if g.leader_id = p.id then
    select id into heir from public.players where players.gang_id = g.id order by level desc, xp desc limit 1;
    if heir is null then
      delete from public.gangs where id = g.id;
    else
      update public.gangs set leader_id = heir where id = g.id;
      perform private.log(heir, format('You are now the leader of %s.', g.name));
    end if;
  end if;
  perform private.log(p.id, format('You left %s.', g.name));
  return json_build_object('message', format('You left %s.', g.name));
end $$;

-- At most one message every 3 seconds per player.
create function public.send_message(body text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  clean text := btrim(body);
begin
  if clean is null or char_length(clean) = 0 then raise exception 'Type a message first'; end if;
  if char_length(clean) > 300 then raise exception 'Messages are at most 300 characters'; end if;
  if exists (select 1 from public.messages m where m.player_id = p.id and m.created_at > now() - interval '3 seconds') then
    raise exception 'Slow down: one message every 3 seconds';
  end if;
  insert into public.messages (player_id, body) values (p.id, clean);
end $$;

-- ---------- no attacking your own gang ----------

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
  if them.solitary_until > now() then raise exception '% is in solitary', them.name; end if;
  if them.infirmary_until > now() then raise exception '% is in the infirmary', them.name; end if;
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

-- ---------- permissions ----------

revoke execute on function public.create_gang, public.join_gang, public.leave_gang, public.send_message from public, anon;
grant execute on function public.create_gang, public.join_gang, public.leave_gang, public.send_message to authenticated;
