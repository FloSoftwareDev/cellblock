-- Cellblock database, migration 23: the armoured bank truck.
-- Like the clan bot's bank truck, it comes twice a week: Tuesday and Friday from 19:00 to 19:45 Amsterdam time it
-- drives along the main road. Walk up to it and try to rob it: one try per player per run, 10 energy.
-- 25% of the time you grab $3,000-8,000; otherwise the guards catch you: 30 minutes in jail.

-- Which run of the truck is on the road at this moment (its date), or null when it isn't in town.
create function private.truck_run(at timestamptz) returns date
language sql immutable set search_path = '' as $$
  select case when extract(isodow from l) in (2, 5) and l::time >= '19:00' and l::time < '19:45' then l::date end
  from (select at at time zone 'Europe/Amsterdam' as l) x;
$$;

create table public.truck_attempts (
  run date not null,
  player_id uuid not null references public.players (id) on delete cascade,
  primary key (run, player_id)
);
alter table public.truck_attempts enable row level security;   -- no policies: only the functions use it

create function public.rob_truck() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  run date := private.truck_run(now());
  gain bigint;
begin
  perform private.require_free(p);
  if run is null then raise exception 'The bank truck isn''t in town. It comes Tuesdays and Fridays, 19:00-19:45'; end if;
  if p.energy < 10 then raise exception 'Not enough energy (robbing the truck costs 10)'; end if;
  insert into public.truck_attempts (run, player_id) values (run, p.id) on conflict do nothing;
  if not found then raise exception 'You already tried this truck. Wait for the next one'; end if;
  update public.players set energy = energy - 10 where id = p.id;
  if random() < 0.25 then
    gain := 3000 + floor(random() * 5001)::bigint;
    update public.players set cash = cash + gain where id = p.id;
    perform private.add_xp(p.id, 60);
    perform private.log(p.id, format('You robbed the armoured truck for $%s.', gain));
    return json_build_object('success', true, 'cash', gain, 'message', format('You grabbed $%s from the armoured truck!', gain));
  end if;
  update public.players set solitary_until = now() + interval '30 minutes' where id = p.id;
  perform private.log(p.id, 'The truck guards caught you. 30 minutes in jail.');
  return json_build_object('success', false, 'caught', true, 'message', 'The guards jumped out and caught you! 30 minutes in jail.');
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.rob_truck() from public, anon;
grant execute on function public.rob_truck() to authenticated;
