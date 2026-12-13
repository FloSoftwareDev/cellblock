import { supabase, rpc, select } from "./api.js";
import { GAME_NAME } from "./config.js";
import { game, onPlayerChange, refreshMe, lockdown, nextRegen, loadItems, loadWorn, effectiveStats, releaseCost, dailyReadyAt, RARITIES } from "./state.js";
import { esc, money, timer, clock, act, toast } from "./ui.js";
import * as world from "./views/map.js";
import * as dungeon from "./views/dungeon.js";
import * as interior from "./views/interior.js";
import * as yard from "./views/yard.js";
import * as crimes from "./views/crimes.js";
import * as commissary from "./views/commissary.js";
import * as casino from "./views/casino.js";
import * as gangs from "./views/gangs.js";
import * as ranks from "./views/ranks.js";
import * as fishing from "./views/fishing.js";
import * as admin from "./views/admin.js";
import * as jobs from "./views/jobs.js";
import * as bank from "./views/bank.js";
import * as realty from "./views/realty.js";
import * as market from "./views/market.js";
import * as house from "./views/house.js";
import * as taxi from "./views/taxi.js";
import * as inventory from "./views/inventory.js";
import * as stash from "./views/stash.js";
import * as pawn from "./views/pawn.js";
import { weatherAt, isNight } from "./map/weather.js";

// Pop-ups that open over the map, from objects in the world or the buttons on screen.
const PANELS = { yard, crimes, commissary, casino, gangs, ranks, fishing, admin, jobs, bank, realty, market, house, taxi, inventory, stash, pawn };

const app = document.getElementById("app");
let panel = null; // key of the open panel
let panelArg = null; // what the panel is about, e.g. which house

// ---------- screens ----------

function renderLogin() {
  app.className = "login";
  app.innerHTML = `
    <section class="intake">
      <h1>${esc(GAME_NAME)}</h1>
      <p>Run the city with your clan. Work, pull crimes, train, fight for cash and gamble it away. Get caught and you do time.</p>
      <button class="primary" id="loginBtn">Sign in with Discord</button>
    </section>`;
  document.getElementById("loginBtn").onclick = () =>
    supabase.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: location.origin + location.pathname } });
}

function renderShell() {
  app.className = "game";
  app.innerHTML = `
    <div id="world" class="world"></div>
    <header id="hud" class="hud" aria-label="Your character"></header>
    <div class="hud-buttons">
      <span id="online" class="online"></span>
      <span id="weather" class="online" title="Weather changes every 3 hours and adds fishing luck"></span>
      <button class="hud-btn" id="rationBtn" title="Collect your daily bonus" hidden>Daily</button>
      <button class="hud-btn" data-open="inventory">Gear</button>
      <button class="hud-btn" data-open="yard">Chat</button>
      <button class="hud-btn" data-open="gangs">Gang</button>
      <button class="hud-btn" data-open="admin" id="adminBtn" hidden>Admin</button>
      <button class="hud-btn" id="signOutBtn">Sign out</button>
    </div>
    <div id="welcome" class="welcome-tip" hidden>
      <h4>Welcome to the city</h4>
      <p>Walk with the arrow keys or WASD, or tap where you want to go. Stand next to something and press <kbd>E</kbd> to use it:
        get a job at city hall, train at the gym, shop at the store, gamble at the casino, fish at the lake,
        or find a crime on the fixer's board in the alley. Grab a hot dog, make a wish at the fountain, shoot hoops in the park, keep your cash safe at the bank, or buy property at the realtor and collect rent. Get caught and you go to jail, where you can wait it out, post bail or dig your way out.
        Click another player to size them up or start a fight. Press <kbd>M</kbd> to show or hide the minimap.</p>
      <button class="secondary" id="welcomeClose">Got it</button>
    </div>
    <div id="action" class="action" hidden></div>
    <aside id="panel" class="panel" hidden aria-label="Panel">
      <button class="panel-close" id="panelClose" aria-label="Close">Back to the city</button>
      <div id="panelBody" class="view"></div>
    </aside>
    <dialog id="profile" class="profile" aria-label="Player profile"></dialog>`;

  for (const btn of app.querySelectorAll("[data-open]")) btn.onclick = () => openPanel(btn.dataset.open);
  document.getElementById("panelClose").onclick = closePanel;
  document.getElementById("signOutBtn").onclick = () => supabase.auth.signOut();
  document.getElementById("welcomeClose").onclick = () => { document.getElementById("welcome").hidden = true; };
  const ration = document.getElementById("rationBtn");
  ration.onclick = async () => { await act(ration, () => rpc("claim_daily")); };

  // Pay-to-leave buttons appear in the HUD and inside panels; they all work the same.
  app.addEventListener("click", async (e) => {
    const release = e.target.closest("[data-release]");
    if (release) {
      if (await act(release, () => rpc("buy_release")) && panel) await renderPanel();
      return;
    }
    const link = e.target.closest("[data-profile]");
    if (link) openProfile(link.dataset.profile);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && panel && !document.querySelector("dialog[open]")) closePanel();
  });
}

// ---------- panels ----------

async function renderPanel() {
  await PANELS[panel].render(document.getElementById("panelBody"), { go: openPanel, openProfile, close: closePanel, enterHouse, arg: panelArg });
}

async function openPanel(key, arg = null) {
  if (panel) PANELS[panel].leave?.();
  panel = key;
  panelArg = arg;
  const el = document.getElementById("panel");
  el.hidden = false;
  document.getElementById("panelBody").scrollTop = 0;
  await renderPanel();
  document.getElementById("panelClose").focus();
}

function closePanel() {
  if (!panel) return;
  PANELS[panel].leave?.();
  panel = null;
  document.getElementById("panel").hidden = true;
  world.refreshPlots();
  document.getElementById("mapCanvas")?.focus();
}

// ---------- profile ----------

async function openProfile(id) {
  const dialog = document.getElementById("profile");
  const [p, items, worn, myWorn] = await Promise.all([
    select(supabase.from("players")
      .select("id, name, avatar_url, level, strength, defense, speed, gang_id, solitary_until, infirmary_until, gang:gangs!players_gang_id_fkey(name, tag)")
      .eq("id", id).single()),
    loadItems(),
    loadWorn(id),
    loadWorn(game.me.id),
  ]);
  const stats = effectiveStats(p, worn);
  const mine = effectiveStats(game.me, myWorn);
  const ratio = (mine.strength + mine.defense + mine.speed) / (stats.strength + stats.defense + stats.speed);
  const odds = ratio > 1.25 ? "You're stronger" : ratio < 0.8 ? "They're stronger" : "Even fight";
  const gear = worn.map((g) => `<span class="grade g${g.rarity}" title="${RARITIES[g.rarity]}">${esc(items[g.item_id].name)}</span>`).join(", ");
  const away = lockdown(p);
  const sameGang = p.gang_id && p.gang_id === game.me.gang_id;
  const reason = p.id === game.me.id ? "This is you" : sameGang ? "In your gang"
    : away ? (away.kind === "solitary" ? "In jail" : "In hospital")
    : lockdown(game.me) ? "You're locked up" : game.me.energy < 10 ? "Need 10 energy" : "";
  dialog.innerHTML = `
    <div class="profile-card">
      <div class="mugshot small">${p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : `<span class="initial">${esc(p.name[0])}</span>`}</div>
      <div class="profile-body">
        <h3>${esc(p.name)}</h3>
        <p class="hint">Level ${p.level}${p.gang ? `, ${esc(p.gang.name)} <span class="gang-tag">${esc(p.gang.tag)}</span>` : ", no gang"}</p>
        <dl class="stats dark">
          <div><dt>Strength</dt><dd>${stats.strength}</dd></div>
          <div><dt>Defense</dt><dd>${stats.defense}</dd></div>
          <div><dt>Speed</dt><dd>${stats.speed}</dd></div>
        </dl>
        <p class="hint">${gear ? `Wearing ${gear}.` : "No gear."}${p.id === game.me.id ? "" : ` ${odds}.`}</p>
        <div class="profile-actions">
          <button class="primary" data-attack-profile ${reason ? "disabled" : ""}>Attack</button>
          <button class="secondary" data-pick-profile ${reason ? "disabled" : ""}>Pickpocket</button>
          <button class="secondary" data-close>Close</button>
          <small>${reason || "Costs 10 energy. The loser pays 10% of their cash."}</small>
        </div>
      </div>
    </div>`;
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  const pick = dialog.querySelector("[data-pick-profile]");
  pick.onclick = async () => {
    const r = await act(pick, async () => {
      const res = await rpc("pickpocket", { target_id: p.id });
      return { ...res, tone: res.success ? "good" : "bad" };
    });
    if (r) dialog.close();
  };
  const attack = dialog.querySelector("[data-attack-profile]");
  attack.onclick = async () => {
    const r = await act(attack, async () => {
      const res = await rpc("attack", { target_id: p.id });
      return { ...res, tone: res.result === "win" ? "good" : res.result === "loss" ? "bad" : "info" };
    });
    if (!r) return;
    dialog.close();
    world.showFight(p.id, r);
  };
  dialog.showModal();
}

// ---------- HUD ----------

function bar(label, value, max, cls, note) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return `
    <div class="hud-bar ${cls}" title="${label}: ${value} / ${max}${note ? `. ${note}` : ""}">
      <span class="hud-bar-label">${label}</span>
      <div class="hud-bar-track" role="progressbar" aria-label="${label}" aria-valuenow="${value}" aria-valuemax="${max}"><div style="width:${pct}%"></div></div>
      <span class="hud-bar-value">${value}/${max}</span>
    </div>`;
}

let gangTagCache = {};

function renderWeather() {
  const el = document.getElementById("weather");
  if (!el) return;
  const w = weatherAt(Date.now());
  el.textContent = `${w.icon} ${w.name}${w.luck ? ` · +${w.luck}% fishing luck` : ""}${isNight(Date.now()) ? " · 🌙 night fish biting" : ""}`;
}

async function renderHud(me) {
  const hud = document.getElementById("hud");
  if (!hud) return;
  const stats = effectiveStats(me, await loadWorn(me.id));
  const lock = lockdown(me);
  const regen = nextRegen(me);
  if (me.gang_id) gangTagCache[me.gang_id] ??= (await select(supabase.from("gangs").select("tag").eq("id", me.gang_id).single())).tag;
  hud.innerHTML = `
    <div class="hud-top">
      <div class="hud-face">${me.avatar_url ? `<img src="${esc(me.avatar_url)}" alt="">` : esc(me.name[0])}</div>
      <div class="hud-who">
        <div class="hud-name">${esc(me.name)} ${me.gang_id ? `<span class="gang-tag">${esc(gangTagCache[me.gang_id])}</span>` : ""}</div>
        <div class="hud-cash">${money(me.cash)}</div>
      </div>
    </div>
    ${bar(`Lv ${me.level}`, me.xp, me.level * 100, "xp")}
    ${bar("Energy", me.energy, me.max_energy, "energy", me.energy < me.max_energy ? `+5 every 5 minutes` : "")}
    ${bar("Health", me.hp, me.max_hp, "hp")}
    <div class="hud-stats">
      <span title="Strength">STR <b>${stats.strength}</b></span>
      <span title="Defense">DEF <b>${stats.defense}</b></span>
      <span title="Speed">SPD <b>${stats.speed}</b></span>
      ${me.energy < me.max_energy || me.hp < me.max_hp ? `<span class="hud-regen">+ in ${timer(regen)}</span>` : ""}
    </div>
    ${lock?.kind === "solitary" && me.tunnel > 0 ? `
      <div class="hud-tunnel"><span>Tunnel</span>
        <div class="hud-bar-track"><div style="width:${me.tunnel}%"></div></div><span>${me.tunnel}%</span></div>` : ""}
    ${lock ? `
      <div class="hud-lock ${lock.kind}">
        <span>${lock.kind === "solitary" ? "Jail" : "Hospital"} ${timer(lock.until)}</span>
        <button class="primary" data-release>Pay ${money(releaseCost(me, lock))}</button>
      </div>` : ""}`;
  const readyAt = dailyReadyAt(me);
  document.getElementById("rationBtn").hidden = !!readyAt && new Date(readyAt) > Date.now();
  document.getElementById("adminBtn").hidden = !me.is_admin;
  world.syncLockdown();
}

// ---------- timers ----------

let lastRefresh = 0;

// Counts every timer down; when one runs out, the player's state has changed on the server.
async function tick() {
  let expired = false;
  for (const el of document.querySelectorAll(".timer[data-until]")) {
    const left = new Date(el.dataset.until) - Date.now();
    el.textContent = clock(left);
    if (left <= 0) expired = true;
  }
  // At most once every 10 seconds, in case this device's clock runs ahead of the server's.
  if (expired && Date.now() - lastRefresh > 10000) {
    lastRefresh = Date.now();
    await refreshMe();
    if (panel) await renderPanel();
  }
}

// ---------- dungeons ----------

// Leaves the city for a dungeon run, and comes back up at the entrance (at) when it's over.
async function enterDungeon(id, at) {
  let run;
  try {
    run = await rpc("start_dungeon", { dungeon_id: id });
  } catch (err) {
    toast(err.message, "bad");
    return;
  }
  await refreshMe();
  if (run.dungeon_id !== id) toast("You have a run going already. Picking it up.", "info");
  const row = await select(supabase.from("dungeons").select("*").eq("id", run.dungeon_id).single());
  const container = document.getElementById("world");
  world.stop();
  document.getElementById("action").hidden = true;
  await dungeon.start(container, run, row, async () => {
    dungeon.stop();
    await refreshMe();
    await world.start(container, worldHooks, at);
  });
}

// ---------- houses ----------

// Walks into a house from its panel, and back out onto the street where you were standing.
async function enterHouse(visit) {
  const at = world.position();
  closePanel();
  const container = document.getElementById("world");
  world.stop();
  document.getElementById("action").hidden = true;
  interior.start(container, visit, worldHooks, async () => {
    interior.stop();
    closePanel();
    await world.start(container, worldHooks, at);
  });
}

const worldHooks = { openPanel, openProfile, enterDungeon, panelOpen: () => !!panel };

// ---------- start ----------

async function start(session) {
  if (!session) return renderLogin();
  renderShell();
  await refreshMe();
  renderWeather();
  await world.start(document.getElementById("world"), worldHooks);
  const events = await select(supabase.from("events").select("id").limit(1));
  document.getElementById("welcome").hidden = events.length > 0;
}

document.title = GAME_NAME;
onPlayerChange(renderHud);
supabase.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_OUT") { world.stop(); game.me = null; }
  if (event === "INITIAL_SESSION" || event === "SIGNED_OUT" || (event === "SIGNED_IN" && !game.me)) start(session);
});
setInterval(() => game.me && tick(), 1000);
setInterval(renderWeather, 30000);
