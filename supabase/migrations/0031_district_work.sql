-- Work for the new districts: a farm hand's job at the farms, a factory job by the machines, the scrapyard to
-- search through, and pickup matches on the stadium pitch.

insert into public.jobs (id, name, description, min_level, base_pay, sort) values
  ('farm', 'Farm', 'Pick crops, feed the pigs, keep your boots muddy.', 2, 150, 2),
  ('factory', 'Factory', 'Run the press line. Count your fingers after.', 6, 280, 4);
update public.jobs set sort = case id when 'coffee' then 1 when 'farm' then 2 when 'warehouse' then 3
  when 'factory' then 4 when 'garage' then 5 when 'office' then 6 end;

alter table public.players add column scrap_at timestamptz;

alter table public.gear drop constraint gear_source_check,
  add constraint gear_source_check check (source in ('shop', 'dungeon', 'scrapyard'));

create or replace function public.city_action(action text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  p public.players := private.me();
  gain bigint;
  taken bigint;
  roll numeric := random();
  found_gear public.gear;
  item text;
begin
  perform private.require_free(p);

  if action in ('diner', 'hotdog') then
    gain := case action when 'diner' then 40 else 15 end;
    taken := case action when 'diner' then 60 else 25 end;
    if p.cash < taken then raise exception 'That costs $%', taken; end if;
    if p.energy >= p.max_energy then raise exception 'You''re not hungry'; end if;
    update public.players set cash = cash - taken, energy = least(max_energy, energy + gain) where id = p.id;
    return json_build_object('message', format('%s +%s energy for $%s.', case action when 'diner' then 'A real burger.' else 'A hot dog with everything.' end, gain, taken));

  elsif action = 'fountain' then
    if p.cash < 10 then raise exception 'You need $10 to toss in'; end if;
    gain := case when roll < 0.02 then 250 when roll < 0.12 then 30 else 0 end;
    update public.players set cash = cash - 10 + gain where id = p.id;
    return json_build_object('win', gain, 'message', case
      when gain = 250 then 'Your wish came true: someone dropped $250 right next to you!'
      when gain > 0 then 'You spot $30 glinting under the water. Wish granted, sort of.'
      else 'Splash. Your $10 sinks to the bottom. Maybe next time.' end);

  elsif action = 'hoops' then
    if p.energy < 5 then raise exception 'Not enough energy (shooting hoops costs 5)'; end if;
    if roll < 0.6 then
      update public.players set energy = energy - 5, speed = speed + 1 where id = p.id;
      perform private.add_xp(p.id, 2);
      return json_build_object('scored', true, 'message', 'Swish! +1 speed.');
    end if;
    update public.players set energy = energy - 5 where id = p.id;
    return json_build_object('scored', false, 'message', 'Off the rim.');

  elsif action = 'dumpster' then
    if p.dumpster_at > now() - interval '10 minutes' then
      raise exception 'You just went through it. Try again in % minutes', ceil(extract(epoch from p.dumpster_at + interval '10 minutes' - now()) / 60);
    end if;
    if p.energy < 5 then raise exception 'Not enough energy (digging through trash costs 5)'; end if;
    update public.players set energy = energy - 5, dumpster_at = now() where id = p.id;
    if roll < 0.4 then
      gain := 5 + floor(random() * 36)::bigint;
      update public.players set cash = cash + gain where id = p.id;
      return json_build_object('found', 'cash', 'cash', gain, 'message', format('Found $%s in an old jacket.', gain));
    elsif roll < 0.65 then
      insert into public.inventory (player_id, item_id, qty) values (p.id, 'bread', 3)
        on conflict (player_id, item_id) do update set qty = public.inventory.qty + 3;
      return json_build_object('found', 'bait', 'message', 'Found some stale bread: 3 bread crumbs for fishing.');
    end if;
    return json_build_object('found', 'junk', 'message', 'Just old newspapers and a broken umbrella.');

  -- 10 energy: 55% you find $20-150 in the glovebox, 30% it's empty, 15% the alarm goes off: 10 minutes in jail.
  elsif action = 'carjack' then
    if p.energy < 10 then raise exception 'Not enough energy (breaking into a car costs 10)'; end if;
    update public.players set energy = energy - 10 where id = p.id;
    if roll < 0.15 then
      update public.players set solitary_until = now() + interval '10 minutes' where id = p.id;
      perform private.log(p.id, 'A car alarm went off and the cops showed up. 10 minutes in jail.');
      return json_build_object('caught', true, 'message', 'The alarm went off! 10 minutes in jail.');
    elsif roll < 0.7 then
      gain := 20 + floor(random() * 131)::bigint;
      update public.players set cash = cash + gain where id = p.id;
      perform private.add_xp(p.id, 5);
      return json_build_object('caught', false, 'cash', gain, 'message', format('Found $%s in the glovebox.', gain));
    end if;
    return json_build_object('caught', false, 'cash', 0, 'message', 'Nothing in it but parking tickets.');

  elsif action = 'taxi' then
    if p.cash < 25 then raise exception 'A taxi costs $25'; end if;
    update public.players set cash = cash - 25 where id = p.id;
    return json_build_object('message', 'The taxi drops you off. $25.');

  elsif action = 'heist' then
    if p.level < 5 then raise exception 'You need level 5 to pull a bank job'; end if;
    if p.energy < 30 then raise exception 'Not enough energy (a heist costs 30)'; end if;
    update public.players set energy = energy - 30 where id = p.id;
    if roll >= least(0.75, 0.4 + 0.02 * (p.level - 5)) then
      taken := private.arrest(p);
      return json_build_object('caught', true, 'message', format('The alarm went off and the police were waiting. 45 minutes in jail, $%s confiscated.', taken));
    end if;
    gain := 4000 + floor(random() * 11001)::bigint;
    update public.players set cash = cash + gain where id = p.id;
    perform private.add_xp(p.id, 120);
    perform private.log(p.id, format('You robbed the bank for $%s.', gain));
    return json_build_object('caught', false, 'message', format('You cleaned out the vault: $%s!', gain));

  -- The scrapyard: 8 energy, once every 15 minutes. 10% a piece of work gear (sometimes uncommon), 45% scrap metal
  -- worth $15-60, otherwise rust. Gear that doesn't fit in a full bag is sold to the yard on the spot.
  elsif action = 'scrap' then
    if p.scrap_at > now() - interval '15 minutes' then
      raise exception 'You just picked the yard clean. Try again in % minutes', ceil(extract(epoch from p.scrap_at + interval '15 minutes' - now()) / 60);
    end if;
    if p.energy < 8 then raise exception 'Not enough energy (searching the scrapyard costs 8)'; end if;
    update public.players set energy = energy - 8, scrap_at = now() where id = p.id;
    perform private.add_xp(p.id, 3);
    if roll < 0.1 then
      item := (array['bandana', 'sneakers', 'hard-hat', 'steel-toes'])[1 + floor(random() * 4)::int];
      if (select count(*) from public.gear g where g.owner_id = p.id) >= private.gear_cap() then
        gain := (select price / 4 from public.items where id = item);
        update public.players set cash = cash + gain where id = p.id;
        return json_build_object('found', 'cash', 'cash', gain,
          'message', format('You dug out a %s, but your gear bag is full. The yard gave you $%s for it.', (select name from public.items where id = item), gain));
      end if;
      found_gear := private.give_gear(p.id, item, case when random() < 0.25 then 1 else 0 end, 'scrapyard');
      return json_build_object('found', 'gear', 'message',
        format('Under a pile of tires: %s%s!', case when found_gear.rarity = 1 then 'an uncommon ' else 'a ' end, (select name from public.items where id = item)));
    elsif roll < 0.55 then
      gain := 15 + floor(random() * 46)::bigint;
      update public.players set cash = cash + gain where id = p.id;
      return json_build_object('found', 'cash', 'cash', gain, 'message', format('You hauled scrap copper to the scale: $%s.', gain));
    end if;
    return json_build_object('found', 'junk', 'message', 'Nothing but rust and a dead raccoon.');

  -- A pickup match on the stadium pitch: 15 energy. Win half the time for +1 strength and +1 speed.
  elsif action = 'match' then
    if p.energy < 15 then raise exception 'Not enough energy (a match costs 15)'; end if;
    if roll < 0.5 then
      update public.players set energy = energy - 15, strength = strength + 1, speed = speed + 1 where id = p.id;
      perform private.add_xp(p.id, 15);
      return json_build_object('won', true, 'message', 'You scored the winner! +1 strength, +1 speed.');
    end if;
    update public.players set energy = energy - 15 where id = p.id;
    perform private.add_xp(p.id, 5);
    return json_build_object('won', false, 'message', 'Lost 2-1. Good run though.');
  end if;
  raise exception 'Unknown action';
end $$;
