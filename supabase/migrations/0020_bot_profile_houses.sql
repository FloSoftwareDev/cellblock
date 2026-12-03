-- Cellblock database, migration 20: the bot's /city profile shows the houses a player owns.
-- Who owns which house is already public in the game (owners' names show over the roofs), so this stays a
-- publishable-key lookup. Rent, prices paid and bank savings stay private.

create or replace function public.bot_profile(discord_id text) returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'name', p.name,
    'discord_id', p.discord_id,
    'avatar_url', p.avatar_url,
    'level', p.level,
    'xp', p.xp,
    'xp_next', p.level * 100,
    'cash', p.cash,
    'hp', p.hp, 'max_hp', p.max_hp,
    'energy', p.energy, 'max_energy', p.max_energy,
    'strength', p.strength, 'defense', p.defense, 'speed', p.speed,
    'weapon', w.name, 'armor', a.name, 'rod', r.name,
    'job', j.name,
    'job_rank', case when j.id is null then null
      else (array['Trainee', 'Worker', 'Senior', 'Manager'])[private.job_rank(p.job_shifts) + 1] end,
    'job_shifts', p.job_shifts,
    'gang', g.name, 'gang_tag', g.tag,
    'jail_until', case when p.solitary_until > now() then p.solitary_until end,
    'hospital_until', case when p.infirmary_until > now() then p.infirmary_until end,
    'records', (select count(*) from public.fish_records fr where fr.player_id = p.id),
    'houses', coalesce((select json_agg(json_build_object('address', pl.address, 'kind', pr.name, 'home', h.id = p.home_id) order by pl.sort)
      from public.holdings h join public.plots pl on pl.id = h.plot_id join public.properties pr on pr.id = pl.property_id
      where h.player_id = p.id), '[]'::json),
    'joined', p.created_at)
  from public.players p
  left join public.items w on w.id = p.weapon_id
  left join public.items a on a.id = p.armor_id
  left join public.items r on r.id = p.rod_id
  left join public.jobs j on j.id = p.job_id
  left join public.gangs g on g.id = p.gang_id
  where p.discord_id = bot_profile.discord_id;
$$;
