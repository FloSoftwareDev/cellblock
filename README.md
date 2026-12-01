# Cellblock

**Play:** https://flosoftwaredev.github.io/cellblock/

A browser game for the clan: do time, commit crimes, train, gear up, fight other inmates for cash, gamble it away, and run with a gang. Players sign in with Discord.

- **Page:** a static site hosted on GitHub Pages. `app.js` is the shell: the map fills the window, with your stats and buttons floating over it. Pop-ups opened from the map live in `views/`.
- **Server:** Supabase. Every game action is a database function in `supabase/migrations/`, so players can't change their own cash or stats from the browser.

## The prison map

The whole game is a top-down prison (`views/map.js`, with the layout in `map/world.js` and the drawing in `map/draw.js`). Walk with the arrow keys or WASD, or click or tap where you want to go. A minimap in the corner (M toggles it, desktop only by default) shows the guards and other inmates. Stand next to something and press E (or tap the button that appears) to use it:

- **Gym:** the bench press trains strength, the weight rack defense and the punching bag speed, right on the map.
- **Hustle board** (cell block): crimes. **Commissary counter:** shop and market. **Card tables and slot machines:** the casino. **Notice board** (hall): rankings. **Gang wall** (yard): gangs.
- **Fishing pond** (yard): cast a line with a rod and bait from the commissary. Your catch goes to the **fish tank** in the cell block corridor, where you sell it and see the record board.
- **Other inmates:** click one to see their profile, attack or pickpocket. Stand next to one and press E to pickpocket.
- **Cells** (A block on the left, B block on the right): the bunk takes a nap (+25% health and energy, every 30 minutes), the loose floor tile is where you dig your tunnel.
- **Guards** patrol both cell block corridors. They catch you digging if they're within 3 tiles, but you can lift their pockets as they pass.
- **The outside:** finish the tunnel and crawl out. There's a road with a police cruiser, a diner (eat for energy), a warehouse (work shifts), a bank (heist the vault, level 5+), a lake (better fishing) and a delivery truck that sneaks you back in.

Chat, your gang and the daily ration are buttons on screen. Solitary and the infirmary lock you inside their rooms; the pay button on your stats card gets you out early.

Other players' positions and animations travel over Supabase Realtime broadcast and presence, so nothing about movement is stored in the database. New chat messages appear as speech bubbles.

## Game rules

- **Energy and health** refill every 5 minutes: +5 energy, +10% health.
- **Crimes** cost energy and pay cash and xp. Get caught and you sit in solitary, unable to act.
- **Gym:** 5 energy per session, +1 strength, defense or speed.
- **Commissary:** weapons and armor add to your fight stats; one of each can be equipped. Food restores energy and medical supplies restore health, even while locked up.
- **Fights** cost 10 energy. The faster fighter swings first, strength sets damage, defense reduces it and speed helps dodge. The loser hands over 10% of their cash and spends 15 minutes in the infirmary. You can't attack your own gang.
- **Getting out early:** bribe a guard (solitary) or pay the medic (infirmary) for minutes left × level × $40.
- **Daily ration:** every 20 hours, $250 + $50 per level and +50 energy.
- **Casino:** blackjack (3:2, dealer stands on 17, double down on your first two cards), video poker (Jacks or Better, royal flush pays 250×), European roulette, slots (three of a kind pays 9× to 300×) and dice (pick a number, win 95/number × your bet). All return a bit under 100% on average.
- **Fishing:** a cast costs 10 energy and one bait (your best one is used). Rod and bait luck raise the bite chance and the odds of rare fish. Nine fish across four rarities, each with a random weight; heavier fish are worth more.
- **Tunnel:** buy a spoon ($300) or shovel ($5,000, level 5) at the commissary; a keyring lifted off a guard digs fastest. Each dig costs 15 energy and adds 6–12% plus half the tool's luck. 10% of the time you're caught: 20 minutes in solitary and the tunnel loses 25%.
- **Naps:** once every 30 minutes, +25% health and +25% energy.
- **On the run:** you start with 10% heat. Every outside job adds heat, and after each one there's a heat/2 % chance the cops pick you up: 45 minutes in solitary and they take 10% of your cash. Fishing at the lake gets +25 luck. Take the truck back to clear your heat.
- **Pickpocketing:** 5 energy. Inmates: speed sets your odds (20–85%), you take 1–3% of their cash, never your own gang. Guards: 45% odds, $40–250 and an 8% chance of a keyring. Fail and you go to solitary.
- **Gangs:** starting one costs $5,000 and needs a 2–4 letter tag. Anyone can join. If the leader leaves, the highest-level member takes over; an empty gang is disbanded.
- **Yard chat:** live chat for everyone, at most one message every 3 seconds.
- **Levels:** each level needs level × 100 xp and adds 5 max energy and 10 max health.

## Admin panel

Players with `is_admin` get an **Admin** button. The panel (`views/admin.js`) can give or take cash from one player or give cash to everyone, release players from solitary or the infirmary, refill energy and health, make or remove admins, and open or close the casino and set its minimum and maximum bet (`public.settings`). Every admin action goes to `admin_log`, which only admins can read. Admins can't remove their own admin rights.

## Discord bot merger

Every player has a `discord_id` (their Discord user id, from the login), so the game's players can later be matched to the clan bot's users for a shared economy.

## Changing the database

Database changes are numbered files in `supabase/migrations/`. Each one runs once, in order, on top of the previous ones. Never edit a migration that's already been applied; add a new one instead.

To apply a new migration, use the Supabase connector, or paste the file into Supabase's **SQL Editor** and click **Run**.

Crimes and commissary items are rows in the `crimes` and `items` tables. Add or edit them in Supabase's **Table Editor**.

## Tests

The database tests run every migration and then every `*_test.sql` file against a local Postgres, with a small stand-in for Supabase's login layer:

```bash
bash supabase/tests/run.sh
```

## Setup from scratch

1. **Supabase project:** create a free project at supabase.com and run each file in `supabase/migrations/` in order.
2. **Discord app:** at discord.com/developers/applications click **New Application**. Under **OAuth2**, copy the Client ID and Client Secret, and add this redirect:
   `https://YOUR-PROJECT.supabase.co/auth/v1/callback`
3. **Discord login in Supabase:** under **Authentication → Sign In / Providers → Discord**, turn it on and paste the Client ID and Secret.
4. **Site address:** under **Authentication → URL Configuration**, set **Site URL** to the GitHub Pages address and add it under **Redirect URLs**.
5. **Connect the page:** under **Project Settings → API Keys**, copy the Project URL and the publishable key into `config.js`. The publishable key is safe to publish; it can only do what the database rules allow.
6. **GitHub Pages:** in the repo's **Settings → Pages**, deploy from branch `main`, folder `/ (root)`.
