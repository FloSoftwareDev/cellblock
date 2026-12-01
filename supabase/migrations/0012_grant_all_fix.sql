-- Cellblock database, migration 12: Supabase refuses an UPDATE without a WHERE clause (pg_safeupdate),
-- so "give everyone cash" names every player explicitly.

create or replace function public.admin_grant_cash_all(amount bigint) returns json
language plpgsql security definer set search_path = '' as $$
declare
  a public.players := private.require_admin();
  n int;
begin
  if amount is null or amount < 1 then raise exception 'Enter an amount of at least $1'; end if;
  update public.players set cash = cash + amount where id is not null;
  get diagnostics n = row_count;
  insert into public.events (player_id, text) select id, format('The warden handed everyone $%s.', amount) from public.players;
  perform private.admin_log(a.id, null, format('%s gave everyone $%s', a.name, amount));
  return json_build_object('message', format('Gave $%s to %s players.', amount, n));
end $$;
