# Cellblock

**Play:** https://flosoftwaredev.github.io/cellblock/

A browser game for the clan: roam the city, work a job, commit crimes, train, gear up, fight other players for cash, gamble it away, and run with a gang. Get caught and you do time in jail. Players sign in with Discord.

- **Page:** a static site hosted on GitHub Pages. `app.js` is the shell: the map fills the window, with your stats and buttons floating over it. Pop-ups opened from the map live in `views/`.
- **Server:** Supabase. Every game action is a database function in `supabase/migrations/`, so players can't change their own cash or stats from the browser.

## The city

The whole game is a top-down city (`views/map.js`, with the layout in `map/world.js` and the drawing in `map/draw.js`). It's 200 x 200 tiles, drawn in 16 x 16-tile pieces as they come on screen. Walk with the arrow keys or WASD, or click or tap where you want to go. Cars drive the roads. A minimap in the corner (M toggles it, desktop only by default) shows the city around you, traffic, the jail guard and other players. Stand next to something and press E (or tap the button that appears) to use it:

- **Apartments:** where you start. The beds take a nap (+25% health and energy, every 30 minutes).
- **City hall:** the job desk (jobs) and the notice board (rankings). **Realtor** (next to the bank): every house for sale, and your properties.
- **Suburbs** (the right-hand column): 16 houses, from shacks to an office tower, plus beach houses by the boardwalk. Walk up to a house's sign to buy it or manage it; owners' names show over their roofs. Each house has one owner (`public.plots`).
- **Harbor** (east of the suburbs): 10 more houses, the lighthouse dock, and the **pawn shop**, which buys loose gear for half its store price.
- **Uptown** (east of the harbor): towers, mansions and duplexes for sale; the **mall** (store, diner, coffee shop job, slots); a second gym; the hotel (bank teller); and a park with a koi pond.
- **Industrial zone:** a second warehouse and garage (jobs), the factory (a job from level 6), a scrapyard to dig through, with dumpsters and cars to break into, and a trailer park.
- **Stadium**, between uptown and the forest: play pickup matches on the pitch.
- **South of the bay** (two bridges): beach houses on the south shore, the market square (fish market, fountain, hot dogs), the old alley (fixer, gang wall), a diner and coffee shop, then the **old town**'s streets of houses, the **farms**, and the **forest** with trees to chop, a big lake and cabins. Taxi stands in every district.
- **Parked cars:** break in for what's in the glovebox. **Taxi stands** (downtown, park, lake, suburbs): $25 to any other stand.
- **Traffic** blocks you: you can't walk into a moving car, and it honks.
- **Bank truck:** Tuesdays and Fridays, 19:00–19:45 Amsterdam time (like the clan bot's bank truck), an armoured truck drives along the main road. Walk up to it to rob it: one try per player per run, 10 energy, 25% for $3,000–8,000, otherwise 30 minutes in jail. Successful robberies go into the clan bot's feed (kind `truck`). **Workplaces** (coffee shop, warehouse, garage, office): work a shift at yours.
- **Gym:** the bench press trains strength, the weight rack defense and the punching bag speed.
- **Store counter:** shop and market. **Casino:** card tables and slot machines. **Diner:** a meal for energy. **Bank:** the teller keeps your money safe; or rob the vault (level 5+).
- **Park:** a hot dog stand, a wishing fountain and a basketball hoop.
- **Dumpsters** in the alley: search them for cash or bait.
- **Alley:** the fixer's board (crimes) and the gang wall (gangs).
- **Woods** (the east edge of the suburbs): chop a tree with an axe from the store.
- **Fishing spots:** the storm drain in the alley, the koi pond in the park, the lake, and the sea off the boardwalk at the bottom of the map. Each has its own fish. Your catch goes to the **fish tanks** in the aquarium in the park (and the record board); sell it at the **fish market** stalls by the lake.
- **Other players:** click one to see their profile, attack or pickpocket. Stand next to one and press E to pickpocket.
- **Jail** (top left, walled off): while you're locked up you're inside it. Nap on your bunk, lift the guard's pockets as he patrols, or dig from the loose tile in your cell and crawl out through a manhole across the street. The guard stops you digging when he's within 3 tiles.
- **Hospital:** where you wake up after losing a fight.
- **Dungeons:** the manhole in the alley leads down to **the sewers** (level 3), the stairs downtown next to the bank to **the old subway** (level 8), and the steel door in the jail wall to **the old prison wing** (level 14). See *Dungeons* below.
- **Night** is 10 PM to 6 AM Amsterdam time, the same clock as the clan bot's night fishing (`map/weather.js` `isNight` and `private.is_night`): the city goes dark and five night fish bite at the water.
- **Weather** changes every 3 hours, the same for everyone (`map/weather.js` and `private.weather`): rain, fog and storms show over the streets and make fish bite better.

Chat, your gang and the daily bonus are buttons on screen. The pay button on your stats card posts bail or pays the hospital to get out early.

Other players' positions and animations travel over Supabase Realtime broadcast and presence, so nothing about movement is stored in the database. New chat messages appear as speech bubbles.

In the database, `solitary_until` means "in jail until" and `infirmary_until` "in hospital until"; the column names are from the game's prison days.

## Game rules

- **Energy and health** refill every 5 minutes: +5 energy, +10% health.
- **Crimes** cost energy and pay cash and xp. Get caught and you go to jail, unable to act.
- **Jobs:** apply at the job desk (coffee shop from level 1, farm 2, warehouse 3, garage 5, factory 6, office 8). A shift costs 10 energy, once every 4 hours, and pays $120–320. After 5, 15 and 30 shifts in the same job you're promoted (Worker, Senior, Manager), each paying 40% more. Switching jobs starts you over.
- **Gym:** 5 energy per session, +1 strength, defense or speed.
- **Gear:** five slots: weapon, armor, head, feet and a trinket. What you wear adds to your fight stats. Every piece of gear is its own item (`public.gear`) with a rarity: common, uncommon, rare, epic or legendary. Shop gear is common; each rarity above multiplies the stats (×1.2, ×1.45, ×1.75, ×2.1, give or take 10%). You carry at most 30 pieces, worn ones included. The **Gear** button opens your slots and bag: equip, lock (so it can't be sold or thrown away), throw away, or sell on the market. Listed gear stays in your bag until it sells.
- **Store:** food restores energy and medical supplies restore health, even while locked up. Food has to be carried: your pockets hold 3, and a Little backpack ($500) holds 10. That limit covers the shop and the market; medical supplies aren't limited.
- **Fights** cost 10 energy. The faster fighter swings first, strength sets damage, defense reduces it and speed helps dodge. The loser hands over 10% of their cash and spends 15 minutes in hospital. You can't attack your own gang.
- **Getting out early:** post bail (jail) or pay the hospital for minutes left × level × $40.
- **Daily bonus:** every 20 hours, $250 + $50 per level and +50 energy.
- **Bank heist:** level 5+, 30 energy. Success (40%, +2% per level above 5, at most 75%) pays $4,000–15,000. Failure: 45 minutes in jail and 10% of your cash confiscated.
- **Bank account:** deposit and withdraw at the bank teller. Money in the bank can't be lost in a fight, to a pickpocket or to the police.
- **Around town:** parked car 10 energy (55% $20–150, 15% the alarm: 10 minutes in jail); taxi $25; hot dog $25 for +15 energy; diner $60 for +40 energy; wishing fountain $10 (2% chance of $250, 10% of $30); basketball 5 energy (60% to score, +1 speed); dumpster 5 energy once every 10 minutes ($5–40, 3 bread crumbs, or junk); scrapyard 8 energy once every 15 minutes (10% a piece of work gear, sometimes uncommon, 45% $15–60); stadium match 15 energy (50% to win, +1 strength and +1 speed).
- **Casino:** blackjack (3:2, dealer stands on 17, double down on your first two cards), video poker (Jacks or Better, royal flush pays 250×), European roulette, slots (three of a kind pays 9× to 300×) and dice (pick a number, win 95/number × your bet). All return a bit under 100% on average.
- **Woodcutting:** needs an axe (Hatchet $150, Felling axe $2,500 at level 4 for +25% pay, Chainsaw $15,000 at level 9 for +60%; your best one is used). Chopping a tree costs 10 energy, once a minute, and the log sells for $25–50 plus the axe's bonus and your rank's: Greenhorn, Woodcutter at 25 logs (+25%), Lumberjack at 100 (+50%), Timber boss at 300 (+100%). Ranking up is logged as a promotion, so it reaches the clan bot's feed. 5% of the time a bird's nest falls out: 3 worms.
- **Fishing:** a cast costs 10 energy and one bait (your best one is used). Rod, bait, spot (drain +0, pond +5, lake +10, sea +20 and level 5+) and weather luck (cloudy +5, fog +10, rain +15, storm +35) raise the bite chance and the odds of rare fish. 23 fish across four rarities, each living at one or more spots (`fish.spots`); five of them only bite at night (`fish.night`), about a third of night catches, each with a random weight; heavier fish are worth more.
- **Tunnel:** buy a spoon ($300) or shovel ($5,000, level 5) at the store; a keyring lifted off the jail guard digs fastest. Only from your jail cell. Each dig costs 15 energy and adds 6–12% plus half the tool's luck. 10% of the time you're caught: 20 more minutes inside and the tunnel loses 25%.
- **Naps:** once every 30 minutes, +25% health and +25% energy (+50% if you live in a property you own), anywhere, even in jail.
- **Real estate:** 26 houses on the map in eight kinds, from a $5,000 shack to a $1.5M office tower, each with one owner; up to 10 per player. Prices follow a housing index that changes daily (85–115% of list). Rent is 0.8% of list price a day and piles up for at most 3 days, so collect it at the realtor. Live in one of yours to double your naps (it earns no rent while you do). Selling pays today's price minus 5%. Walk inside any house you own (or one that's for sale) from its sign: nap in the bed, and keep gear in the stash, which holds 5 pieces in a shack up to 100 in the tower and doesn't count against your bag. Empty the stash before you sell.
- **Fish market:** four vendors. Every 6 hours each rarity's price drifts between ×0.5 and ×1.5, and each vendor wants fish from one spot (+25%). Old Salty pays +25% for commons and uncommons, Chef Sato +30% for rares, the Collector +30% for legendaries; the Cannery pays a steady 90% whatever the market does.
- **Pickpocketing:** 5 energy. Players: speed sets your odds (20–85%), you take 1–3% of their cash, never your own gang; fail and it's 5 minutes in jail. The jail guard: 45% odds, $40–250 and an 8% chance of a keyring; fail and it's 10 more minutes.
- **Gangs:** starting one costs $5,000 and needs a 2–4 letter tag. Anyone can join. If the leader leaves, the highest-level member takes over; an empty gang is disbanded. Gangs raid parts of town for hourly income.
- **City chat:** live chat for everyone, at most one message every 3 seconds.
- **Levels:** each level needs level × 100 xp and adds 5 max energy and 10 max health.

## Dungeons

A run costs energy (15, 20 or 25) and takes you to a dungeon of three floors of rooms and corridors, different every run. Mobs wander until you come close and then chase you; you walk a little faster than they do, so you can get away, slowly. Fights use your strength, defense and speed with your gear, worked out like a fight in the city: strength sets the damage, defense soaks some of it, speed shortens the time between your swings and helps you dodge. Your stats are fixed when the run starts.

- Walk with WASD or the arrow keys (on a phone, drag your finger), swing with Space, a click or the Swing button, and press E or Use on the ladder or the stairs.
- Killed mobs drop cash, and now and then gear. Rarer gear drops deeper down; the boss on the last floor always drops something rare or better, and is the only way to find legendary gear.
- The ladder in the first room of every floor takes you back up with everything you found. Gear that doesn't fit in your bag is sold to the fence for half its shop price. You also get 3 xp a kill and 50 for the boss.
- Die and you're back at the entrance with nothing from the run. Pause, or close the tab, and the run waits 30 minutes for you.
- Boss kills and epic or legendary finds go to the clan bot's feed (kind `dungeon`).

**How it's kept honest.** The whole dungeon is a simulation in `supabase/functions/_shared/dungeon.js` that moves in fixed ticks, 20 a second, with its own seeded random numbers, so the same inputs always give the same run. The page runs it live, so playing feels instant, and every few seconds sends the keys you pressed (one character per tick) to the `dungeon` Edge Function (`supabase/functions/dungeon/`). That replays them with the same code and saves the result through `public.dungeon_save`, which only the service role can call and which hands out the loot when a run ends at the ladder. The browser never says what happened, only what was pressed, and it can't press faster than the clock.

To deploy the function: `supabase functions deploy dungeon` (or with the Supabase connector). The tests for the simulation run with `node --test supabase/tests/dungeon.test.js`, and `run.sh` runs them too.

## Admin panel

Players with `is_admin` get an **Admin** button. The panel (`views/admin.js`) can give or take cash from one player or give cash to everyone, release players from jail or hospital, refill energy and health, make or remove admins, and open or close the casino and set its minimum and maximum bet (`public.settings`). Every admin action goes to `admin_log`, which only admins can read. Admins can't remove their own admin rights.

## Discord bot merger

Every player has a `discord_id` (their Discord user id, from the login), so the game's players can later be matched to the clan bot's users for a shared economy.

The clan bot reads the game through three read-only functions (`supabase/migrations/0016_bot_read.sql`), called with the publishable key, so the bot holds no secret key:

- `bot_profile(discord_id)`: a player's public profile (level, stats, the name of the gear in each slot (`weapon`, `armor`, `head`, `feet`, `trinket`), job and rank, gang, jail or hospital time, records held), or null.
- `bot_top(board, size)`: a leaderboard, best first: `level`, `cash`, `power` (strength + defense + speed) or `gangs` (members, total level, gang bank, turf and hourly income).
- `bot_records()`: the fish record board.

They only return what signed-in players can already see in the game; bank savings, inventories, catches and the event log stay private. The bot uses them for `/city profile`, `/city top` and `/city records`.

`supabase/migrations/0017_bot_link.sql` links the game with the bot. These need the service role key, which lives only in the bot's own settings:

- **Activity feed** (`city_feed`, read with `bot_feed(after_id)`): triggers record every catch and job shift, plus promotions, fish records, bank heists, getting caught, jailbreaks, won fights and turf raids. The bot posts the big moments in a Discord channel, counts game shifts as work days for its jobs, counts catches for its fishing quests and pass, and lets fights, heists and turf raids damage its weekly raid boss. No game function changed; the feed is built from the activity log, and `12_bot_link_test.sql` fails if one of those messages is reworded.
- **Cash exchange** (`bot_exchange(discord_id, cash, xp, ref)`): moves game cash in or out when a player swaps bot XP for cash or back, at the rate the bot sets. A repeat with the same `ref` changes nothing, every transfer is kept in `bot_transfers` and shows in the player's activity, and nobody can move more than `settings.bot_exchange_daily` ($50,000 by default) each way per day. Set `settings.bot_exchange_open` to false to close it. You can't exchange from jail or hospital.

## Changing the database

Database changes are numbered files in `supabase/migrations/`. Each one runs once, in order, on top of the previous ones. Never edit a migration that's already been applied; add a new one instead.

To apply a new migration, use the Supabase connector, or paste the file into Supabase's **SQL Editor** and click **Run**.

Crimes and commissary items are rows in the `crimes` and `items` tables. Add or edit them in Supabase's **Table Editor**.

## Tests

The database tests run every migration and then every `*_test.sql` file against a local Postgres, with a small stand-in for Supabase's login layer:

```bash
bash supabase/tests/run.sh
```

It also runs the Node tests: the dungeon simulation, and the city map (`map.test.js`: everything usable can be reached on foot, nothing overlaps, and the houses on the map match `public.plots`).

## Setup from scratch

1. **Supabase project:** create a free project at supabase.com and run each file in `supabase/migrations/` in order.
2. **Discord app:** at discord.com/developers/applications click **New Application**. Under **OAuth2**, copy the Client ID and Client Secret, and add this redirect:
   `https://YOUR-PROJECT.supabase.co/auth/v1/callback`
3. **Discord login in Supabase:** under **Authentication → Sign In / Providers → Discord**, turn it on and paste the Client ID and Secret.
4. **Site address:** under **Authentication → URL Configuration**, set **Site URL** to the GitHub Pages address and add it under **Redirect URLs**.
5. **Connect the page:** under **Project Settings → API Keys**, copy the Project URL and the publishable key into `config.js`. The publishable key is safe to publish; it can only do what the database rules allow.
6. **GitHub Pages:** in the repo's **Settings → Pages**, deploy from branch `main`, folder `/ (root)`.
