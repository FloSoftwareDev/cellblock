-- Cellblock database, migration 11: a nap on your bunk restores energy as well as health.

-- Once every 30 minutes: +25% health and +25% energy.
create or replace function public.nap() returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  hp_gain int;
  energy_gain int;
begin
  perform private.require_free(p);
  if p.nap_at > now() - interval '30 minutes' then
    raise exception 'You''re not tired yet. Try again in % minutes', ceil(extract(epoch from p.nap_at + interval '30 minutes' - now()) / 60);
  end if;
  hp_gain := least(p.max_hp - p.hp, p.max_hp / 4);
  energy_gain := greatest(0, least(p.max_energy - p.energy, p.max_energy / 4));
  update public.players set hp = hp + hp_gain, energy = energy + energy_gain, nap_at = now() where id = p.id;
  return json_build_object('message', format('You napped on your bunk: +%s health, +%s energy.', hp_gain, energy_gain));
end $$;
