-- Cellblock database, migration 8: lifetime fishing stats per player, and fishing totals per gang (fishing crews).

alter table public.players
  add column fish_caught int not null default 0,
  add column fish_value_total bigint not null default 0;

-- Every catch counts toward the angler's lifetime totals, even after the fish are sold.
create function private.count_catch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.players set fish_caught = fish_caught + 1, fish_value_total = fish_value_total + new.value
    where id = new.player_id;
  return new;
end $$;

create trigger on_catch after insert on public.catches
  for each row execute function private.count_catch();

create or replace view public.gang_standings with (security_invoker = true) as
  select g.id, g.name, g.tag, g.leader_id, count(p.id)::int as members,
    coalesce(sum(p.level), 0)::int as total_level, coalesce(sum(p.cash), 0)::bigint as total_cash, g.bank,
    coalesce(sum(p.fish_value_total), 0)::bigint as fishing_total
  from public.gangs g left join public.players p on p.gang_id = g.id
  group by g.id;

revoke execute on all functions in schema private from public, anon, authenticated;
