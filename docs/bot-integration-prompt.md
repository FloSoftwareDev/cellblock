# Prompt: connect the clan bot to Cellblock

Paste everything below the line into Claude (Claude Code works best, opened in the bot's repository).

---

I maintain our clan's Discord bot. My clan mate built a browser game for the clan called **Cellblock**, and I want the bot and the game to work together. Read this whole brief, look at the game's repository, then tell me which integration you recommend first and why, before writing any code.

## What Cellblock is

- **Play:** https://flosoftwaredev.github.io/cellblock/
- **Code:** https://github.com/FloSoftwareDev/cellblock. Read `README.md` first; it lists every game rule.
- A top-down multiplayer city you walk around in the browser. Players sign in with Discord. Things to do:
  - **Work:** jobs with a shift every 4 hours and promotions.
  - **Crime:** crimes from a fixer's board, pickpocketing other players, robbing the bank vault. Fail one and you go to **jail**, where you can wait it out, post bail, or dig a tunnel out.
  - **Fight:** fights between players. The loser loses 10% of their cash and goes to hospital.
  - **Train** at the gym, and buy gear at the store or on a player market.
  - **Gamble:** blackjack, video poker, roulette, slots and dice.
  - **Fish** at four spots with 18 fish, then sell the catch from a tank. There's a record board for the biggest of each fish.
  - **Gangs** that raid parts of town for hourly income, a bank account, and weather that changes every 3 hours.
- **Front end:** a static site (plain ES modules, no build step) on GitHub Pages.
- **Back end:** Supabase (Postgres).
  - Project URL: `https://cfjnggnwjkkpuchzidzf.supabase.co`
  - The public key `sb_publishable_o02EEAUFbsDdi7lXBSZl_Q_VOmE_4dB` is in `config.js` and is meant to be public.
  - A server-side integration needs the **service role key**. Ask the game's owner for it; never commit it or put it in client code.

## How the game's database works

The schema is in `supabase/migrations/0001_*.sql` to `0015_*.sql`, applied in order. Later migrations redefine earlier functions, so the newest definition wins.

- **Players** (`public.players`): one row per Discord account. `id` is the Supabase auth user id, and `discord_id` is the player's **Discord user id** (unique). Use `discord_id` to match game players to bot users.
- **Player columns:**
  - money and progress: `cash`, `savings` (bank), `level`, `xp`
  - stats: `energy`/`max_energy`, `hp`/`max_hp`, `strength`, `defense`, `speed`
  - fishing rod and gang: `rod_id`, `gang_id`
  - work: `job_id`, `job_shifts`
  - lockups: `solitary_until` means **in jail until**, and `infirmary_until` means **in hospital until**. These are old names from when the game was set in a prison.
- **Other tables:**
  - `items` and `inventory` (counted things: food, bait, rods, axes)
  - `gear`: one row per piece of gear, with its `rarity` (0 common to 4 legendary), its own `strength`/`defense`/`speed`, and the `slot` it's worn in (`weapon`, `armor`, `head`, `feet`, `trinket`; null while it's in the bag)
  - `fish`, which has a `spots` array, plus `catches` and `fish_records`
  - `gangs` and the `gang_standings` view
  - `territories`, `jobs`, `crimes`
  - `events`: a per-player activity log, e.g. "You robbed the bank for $9,000", "New record: a 3.1 kg Golden koi!"
  - `messages`: city chat
  - `settings`: casino open or closed, and the min and max bet
  - `admin_log`
- **Rules the game enforces:**
  - Every game action is a `security definer` Postgres function in `public` (e.g. `commit_crime`, `go_fishing(spot)`, `work_shift`, `bank_deposit`). Helpers live in the `private` schema.
  - Players can only read tables (row-level security). They can't write to them directly.
  - The action functions identify the player with `auth.uid()`, so they **don't work from a server using the service role key**. A bot needs its own functions that take a Discord id (see below).
  - Supabase runs `pg_safeupdate`: every `UPDATE`/`DELETE` needs a `WHERE` clause, or it's rejected.
- **Tests:**
  - `supabase/tests/run.sh` loads `mock_supabase.sql` and all migrations into a throwaway local Postgres, then runs the `*_test.sql` files in numeric order. Run it as the postgres user: `su postgres -c "bash supabase/tests/run.sh"`.
  - Every schema change in that repo comes with a test.

## Ways the bot could connect, simplest first

1. **Read-only commands** (no game changes needed). Query with the service role key from the bot's server:
   - `/city profile [member]`: look the member up by `discord_id`, then show level, cash, bank, job, gang, and whether they're in jail or hospital.
   - `/city top`: the richest players, the highest levels, and the gangs from `gang_standings`.
   - `/city records`: the fish record board from `fish_records` joined to `fish` and `players`.
2. **Announcements in Discord.** Post game moments to a channel, such as bank robberies, jail time, new fish records, legendary catches and promotions. Two ways to do it:
   - Use a Supabase database webhook on inserts into `public.events`, pointed at a bot endpoint.
   - Or subscribe to Realtime / poll `events` from the bot.

   Filter by text or add a `kind` column with a migration. Keep it opt-in per channel.
3. **Commands that act in the game**, e.g. collecting the daily bonus or checking a job shift timer from Discord. Add a `bot` schema to the game in a new migration (`supabase/migrations/0016_bot.sql`):
   - functions like `bot.claim_daily(discord_id text)` that look the player up by `discord_id` and reuse the same rules as the public functions
   - `execute` granted only to `service_role`
   - a test file next to them
4. **Shared economy** (bot XP ↔ game cash). The game's owner said this is "decide later", so don't build it without both owners agreeing. If they do agree:
   - an exchange function with a fixed rate and a daily cap per player
   - an audit table recording every transfer, so neither economy can be inflated from the other side
   - the bot's own anti-inflation rules (jump tax, inflation) applied to transfers

## The bot side (to fill in from this repository)

Look at this bot's code. The bot already has its own economy (XP), fishing, a bank, jobs, weather and a website. Map each one to the game's version and point out overlaps, e.g. both have fishing and jobs. Suggest whether each should be linked, mirrored or kept separate.

## How to work

- Don't write to the game's tables directly from the bot. Go through functions so the game's rules stay in one place.
- Changes to the game's database go in a pull request to `FloSoftwareDev/cellblock`: a new migration plus a test, with `run.sh` passing. The game's owner applies migrations to the live Supabase project.
- Keep the service role key in the bot's environment variables only.
- Start with option 1 or 2. Show me the plan and the files you'll touch before writing code.
