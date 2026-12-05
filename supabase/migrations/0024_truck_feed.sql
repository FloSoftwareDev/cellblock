-- Cellblock database, migration 24: truck robberies go into the bot's activity feed (kind 'truck', with the cash),
-- so the clan bot can announce them and count them like bank heists.

create or replace function private.feed_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m text[];
begin
  m := regexp_match(new.text, '^You robbed the bank for \$(\d+)\.$');
  if m is not null then
    perform private.feed('heist', new.player_id, jsonb_build_object('cash', m[1]::bigint));
    return new;
  end if;
  m := regexp_match(new.text, '^You robbed the armoured truck for \$(\d+)\.$');
  if m is not null then
    perform private.feed('truck', new.player_id, jsonb_build_object('cash', m[1]::bigint));
    return new;
  end if;
  m := regexp_match(new.text, '^The police caught you\. (\d+) minutes in jail and \$(\d+) confiscated\.$');
  if m is not null then
    perform private.feed('busted', new.player_id, jsonb_build_object('minutes', m[1]::int, 'cash', m[2]::bigint));
    return new;
  end if;
  m := regexp_match(new.text, '^Promoted to (.+) at the (.+)\.$');
  if m is not null then
    perform private.feed('promotion', new.player_id, jsonb_build_object('title', m[1], 'job', m[2]));
    return new;
  end if;
  m := regexp_match(new.text, '^New record: a ([0-9.]+) kg (.+)!$');
  if m is not null then
    perform private.feed('record', new.player_id, jsonb_build_object('kg', m[1]::numeric, 'fish', m[2]));
    return new;
  end if;
  if new.text = 'You crawled through your tunnel and broke out of jail!' then
    perform private.feed('jailbreak', new.player_id, '{}'::jsonb);
    return new;
  end if;
  m := regexp_match(new.text, '^You beat (.+) and took \$(\d+)\.$');
  if m is not null then
    perform private.feed('fight', new.player_id, jsonb_build_object('target', m[1], 'cash', m[2]::bigint));
    return new;
  end if;
  m := regexp_match(new.text, '^You took the (.+) for (.+)\.$');
  if m is not null then
    perform private.feed('turf', new.player_id, jsonb_build_object('territory', m[1], 'gang', m[2]));
  end if;
  return new;
end $$;
