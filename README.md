# Cellblock

**Play:** https://flosoftwaredev.github.io/cellblock/

A browser game for the clan: do time, commit crimes, train, fight other inmates for cash and gamble it at the casino. Players sign in with Discord.

- **Page:** a static site (`index.html`, `app.js`, `style.css`) hosted on GitHub Pages.
- **Server:** Supabase. Every game action is a database function in `supabase/schema.sql`, so players can't change their own cash or stats from the browser.

## Game rules

- **Energy and health** refill every 5 minutes: +5 energy, +10% health.
- **Crimes** cost energy and pay cash and xp. Get caught and you sit in solitary, unable to act.
- **Gym:** 5 energy per session, +1 strength, defense or speed.
- **Fights** cost 10 energy. The faster fighter swings first, strength sets damage, defense reduces it and speed helps dodge. The loser hands over 10% of their cash and spends 15 minutes in the infirmary.
- **Casino:** slots (three of a kind pays 9× to 300×) and dice (pick a number, win 95/number × your bet). Both return a bit under 100% on average.
- **Levels:** each level needs level × 100 xp and adds 5 max energy and 10 max health.

## Setup

1. **Supabase project:** create a free project at supabase.com. Open **SQL Editor**, paste all of `supabase/schema.sql` and click **Run**.
2. **Discord app:** at discord.com/developers/applications click **New Application**. Under **OAuth2**, copy the Client ID and Client Secret, and add this redirect:
   `https://YOUR-PROJECT.supabase.co/auth/v1/callback`
3. **Discord login in Supabase:** under **Authentication → Sign In / Providers → Discord**, turn it on and paste the Client ID and Secret.
4. **Site address:** under **Authentication → URL Configuration**, set **Site URL** to your GitHub Pages address, e.g. `https://flosoftwaredev.github.io/cellblock/`, and add the same address under **Redirect URLs**.
5. **Connect the page:** under **Project Settings → API Keys**, copy the Project URL and the publishable key into `config.js`. The publishable key is safe to publish; it can only do what the database rules allow.
6. **GitHub Pages:** in the repo's **Settings → Pages**, deploy from branch `main`, folder `/ (root)`.

## Changing the game

- Crimes are rows in the `crimes` table. Add or edit them in Supabase's **Table Editor**.
- Balance numbers (regen, fight damage, casino payouts) are in the functions in `supabase/schema.sql`.
- The game name is `GAME_NAME` in `config.js`.

## Tests

The database tests run against a local Postgres with a small stand-in for Supabase's login layer:

```bash
bash supabase/tests/run.sh
```
