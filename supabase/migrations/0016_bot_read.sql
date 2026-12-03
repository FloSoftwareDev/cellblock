-- Cellblock database, migration 16: read-only lookups for the clan's Discord bot.
--
-- The bot calls these through the API with the publishable key (role anon), so it never needs a secret key.
-- They only return what every signed-in player can already see in the game: names, levels, stats, gear,
-- jobs, gangs, turf and the fish record board. Bank savings, inventories, catches and the event log stay
-- private. Every function is `stable`, so none of them can change anything.
--
-- Players are matched to Discord members by players.discord_id (their Discord user id).

-- One player's public profile, or null if nobody with that Discord id has played.
create function public.bot_profile(discord_id text) returns json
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
    'joined', p.created_at)
  from public.players p
  left join public.items w on w.id = p.weapon_id
  left join public.items a on a.id = p.armor_id
  left join public.items r on r.id = p.rod_id
  left join public.jobs j on j.id = p.job_id
  left join public.gangs g on g.id = p.gang_id
  where p.discord_id = bot_profile.discord_id;
$$;

-- A leaderboard as a JSON array, best first. board: 'level', 'cash', 'power' (strength + defense + speed) or 'gangs'.
-- Shows at most `size` rows (1 to 25).
create function public.bot_top(board text, size int default 10) returns json
language plpgsql stable security definer set search_path = '' as $$
declare n int := least(greatest(coalesce(size, 10), 1), 25);
begin
  if board = 'gangs' then
    return coalesce((select json_agg(x order by x.total_level desc, x.members desc, x.name) from (
      select g.name, g.tag, count(p.id)::int as members, coalesce(sum(p.level), 0)::int as total_level, g.bank,
        (select count(*) from public.territories t where t.owner_gang_id = g.id)::int as turf,
        (select coalesce(sum(t.income_per_hour), 0) from public.territories t where t.owner_gang_id = g.id)::int as income_per_hour,
        l.name as leader, l.discord_id as leader_discord_id
      from public.gangs g
      left join public.players p on p.gang_id = g.id
      left join public.players l on l.id = g.leader_id
      group by g.id, l.name, l.discord_id
      order by total_level desc, members desc, g.name
      limit n) x), '[]'::json);
  end if;
  if board not in ('level', 'cash', 'power') then
    raise exception 'Unknown board % (level, cash, power or gangs)', board;
  end if;
  return coalesce((select json_agg(x order by x.score desc, x.level desc, x.xp desc, x.name) from (
    select p.name, p.discord_id, p.level, p.xp, g.tag as gang_tag,
      case board when 'level' then p.level::bigint when 'cash' then p.cash
        else (p.strength + p.defense + p.speed)::bigint end as score
    from public.players p left join public.gangs g on g.id = p.gang_id
    order by score desc, p.level desc, p.xp desc, p.name
    limit n) x), '[]'::json);
end $$;

-- The fish record board: every fish with its record holder (null if nobody has caught one yet).
create function public.bot_records() returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_object(
      'fish', f.name, 'rarity', f.rarity, 'spots', f.spots,
      'kg', r.kg, 'holder', p.name, 'holder_discord_id', p.discord_id, 'caught_at', r.caught_at)
    order by f.sort), '[]'::json)
  from public.fish f
  left join public.fish_records r on r.fish_id = f.id
  left join public.players p on p.id = r.player_id;
$$;

revoke execute on function public.bot_profile(text), public.bot_top(text, int), public.bot_records() from public;
grant execute on function public.bot_profile(text), public.bot_top(text, int), public.bot_records() to anon, authenticated;
