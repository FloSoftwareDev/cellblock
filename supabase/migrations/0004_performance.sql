-- Cellblock database, migration 4: faster row-level security checks and chat rate limit lookups.

-- (select auth.uid()) is evaluated once per query instead of once per row.
alter policy "players see their own events" on public.events using (player_id = (select auth.uid()));
alter policy "players see their own inventory" on public.inventory using (player_id = (select auth.uid()));

-- send_message looks up a player's latest message to enforce the 3-second limit.
create index messages_player_created_idx on public.messages (player_id, created_at desc);
