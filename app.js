import { supabase, rpc, select } from "./api.js";
import { GAME_NAME } from "./config.js";

const app = document.getElementById("app");
const SECTIONS = { yard: "Yard", crimes: "Crimes", gym: "Gym", fight: "Fight", casino: "Casino", ranks: "Rankings" };
const REELS = { cherry: "🍒", lemon: "🍋", bar: "🟫", seven: "7️⃣", diamond: "💎" };

let me = null;
let section = "yard";

// ---------- helpers ----------

function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function money(n) {
  return `$${Number(n).toLocaleString()}`;
}

function minutesLeft(until) {
  return until ? Math.ceil((new Date(until) - Date.now()) / 60000) : 0;
}

function inmateNumber(id) {
  return parseInt(id.replace(/-/g, "").slice(0, 8), 16) % 100000;
}

function toast(message, tone = "info") {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.dataset.tone = tone;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 4000);
}

// Runs a server action, shows its result or error, then refreshes the player.
async function act(action) {
  try {
    const result = await action();
    if (result?.message) toast(result.message, result.success === false || result.result === "loss" ? "bad" : "good");
    return result;
  } catch (err) {
    toast(err.message, "bad");
    return null;
  } finally {
    await refreshMe();
  }
}

async function refreshMe() {
  me = await rpc("refresh_me");
  renderCard();
}

// ---------- shell ----------

function renderLogin() {
  document.title = GAME_NAME;
  app.className = "login";
  app.innerHTML = `
    <section class="intake">
      <h1>${esc(GAME_NAME)}</h1>
      <p>Do time with your clan. Run crimes, train in the yard, fight for cash and gamble it away.</p>
      <button class="primary" id="loginBtn">Sign in with Discord</button>
    </section>`;
  document.getElementById("loginBtn").onclick = () =>
    supabase.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: location.origin + location.pathname } });
}

function renderShell() {
  document.title = GAME_NAME;
  app.className = "game";
  app.innerHTML = `
    <aside id="card" class="id-card"></aside>
    <div class="block">
      <nav class="signs">
        ${Object.entries(SECTIONS).map(([key, label]) =>
          `<button data-section="${key}" aria-current="${key === section}">${label}</button>`).join("")}
      </nav>
      <section id="view" class="view"></section>
    </div>`;
  for (const btn of app.querySelectorAll("[data-section]")) {
    btn.onclick = () => showSection(btn.dataset.section);
  }
}

function showSection(key) {
  section = key;
  for (const btn of app.querySelectorAll("[data-section]")) btn.setAttribute("aria-current", btn.dataset.section === key);
  VIEWS[key](document.getElementById("view"));
}

function meter(label, value, max, cls) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return `
    <div class="meter ${cls}">
      <div class="meter-label"><span>${label}</span><span>${value} / ${max}</span></div>
      <div class="meter-track"><div class="meter-fill" style="width:${pct}%"></div></div>
    </div>`;
}

function statusLine() {
  const solitary = minutesLeft(me.solitary_until);
  const infirmary = minutesLeft(me.infirmary_until);
  if (solitary > 0) return `<p class="status locked">In solitary: ${solitary} min left</p>`;
  if (infirmary > 0) return `<p class="status hurt">In the infirmary: ${infirmary} min left</p>`;
  return `<p class="status free">On the yard</p>`;
}

function renderCard() {
  const card = document.getElementById("card");
  if (!card) return;
  card.innerHTML = `
    <div class="mugshot">
      ${me.avatar_url ? `<img src="${esc(me.avatar_url)}" alt="">` : `<span class="initial">${esc(me.name[0])}</span>`}
    </div>
    <div class="id-body">
      <div class="inmate-no">Inmate ${inmateNumber(me.id)}</div>
      <h2>${esc(me.name)}</h2>
      ${statusLine()}
      <div class="cash">${money(me.cash)}</div>
      ${meter(`Level ${me.level}`, me.xp, me.level * 100, "xp")}
      ${meter("Energy", me.energy, me.max_energy, "energy")}
      ${meter("Health", me.hp, me.max_hp, "hp")}
      <dl class="stats">
        <div><dt>Strength</dt><dd>${me.strength}</dd></div>
        <div><dt>Defense</dt><dd>${me.defense}</dd></div>
        <div><dt>Speed</dt><dd>${me.speed}</dd></div>
      </dl>
      <button class="link" id="logoutBtn">Sign out</button>
    </div>`;
  document.getElementById("logoutBtn").onclick = () => supabase.auth.signOut();
}

// ---------- sections ----------

async function yardView(view) {
  const events = await select(supabase.from("events").select("text, created_at")
    .order("created_at", { ascending: false }).limit(25));
  view.innerHTML = `
    <h3>Yard</h3>
    <p class="hint">Energy and health refill every 5 minutes: +5 energy and +10% health.</p>
    ${events.length ? `<ol class="feed">${events.map((e) => `
      <li><time>${new Date(e.created_at).toLocaleString()}</time>${esc(e.text)}</li>`).join("")}</ol>`
      : `<p class="empty">Nothing has happened yet. Commit a crime to get started.</p>`}`;
}

async function crimesView(view) {
  const crimes = await select(supabase.from("crimes").select("*").order("sort"));
  view.innerHTML = `
    <h3>Crimes</h3>
    <p class="hint">Get caught and you sit in solitary for a while.</p>
    <ul class="rows">${crimes.map((c) => {
      const locked = me.level < c.min_level;
      const chance = Math.min(95, Math.round((c.success_chance + (me.level - c.min_level) * 0.01) * 100));
      return `
      <li class="row ${locked ? "locked" : ""}">
        <div class="row-main">
          <strong>${esc(c.name)}</strong>
          <span>${esc(c.description)}</span>
          <small>${locked ? `Unlocks at level ${c.min_level}`
            : `${chance}% success, ${money(c.cash_min)}–${money(c.cash_max)}, ${c.xp} xp, ${c.solitary_minutes} min solitary if caught`}</small>
        </div>
        <button class="primary" data-crime="${esc(c.id)}" ${locked ? "disabled" : ""}>Commit (${c.energy_cost} energy)</button>
      </li>`;
    }).join("")}</ul>`;
  for (const btn of view.querySelectorAll("[data-crime]")) {
    btn.onclick = () => act(() => rpc("commit_crime", { crime_id: btn.dataset.crime }));
  }
}

function gymView(view) {
  const most = Math.max(1, Math.floor(me.energy / 5));
  view.innerHTML = `
    <h3>Gym</h3>
    <p class="hint">Each session costs 5 energy and adds 1 to a stat. Strength hits harder, defense takes less damage, speed swings first and dodges.</p>
    <ul class="rows">${["strength", "defense", "speed"].map((stat) => `
      <li class="row">
        <div class="row-main"><strong>${stat[0].toUpperCase() + stat.slice(1)}</strong><span>Now ${me[stat]}</span></div>
        <label class="inline">Sessions <input type="number" min="1" value="${most}" data-sessions="${stat}"></label>
        <button class="primary" data-train="${stat}">Train</button>
      </li>`).join("")}</ul>`;
  for (const btn of view.querySelectorAll("[data-train]")) {
    btn.onclick = async () => {
      const sessions = Number(view.querySelector(`[data-sessions=${btn.dataset.train}]`).value);
      await act(() => rpc("train", { stat: btn.dataset.train, sessions }));
      gymView(view);
    };
  }
}

async function fightView(view) {
  const players = await select(supabase.from("players")
    .select("id, name, level, strength, defense, speed, solitary_until, infirmary_until")
    .neq("id", me.id).order("level", { ascending: false }).limit(50));
  view.innerHTML = `
    <h3>Fight</h3>
    <p class="hint">A fight costs 10 energy. The loser hands over 10% of their cash and spends 15 minutes in the infirmary.</p>
    ${players.length ? `<ul class="rows">${players.map((p) => {
      const away = minutesLeft(p.solitary_until) > 0 ? "In solitary" : minutesLeft(p.infirmary_until) > 0 ? "In the infirmary" : "";
      return `
      <li class="row ${away ? "locked" : ""}">
        <div class="row-main"><strong>${esc(p.name)}</strong>
          <small>Level ${p.level}, ${p.strength} strength, ${p.defense} defense, ${p.speed} speed${away ? `. ${away}` : ""}</small></div>
        <button class="primary" data-attack="${p.id}" ${away ? "disabled" : ""}>Attack</button>
      </li>`;
    }).join("")}</ul>` : `<p class="empty">No other inmates yet. Invite your clan.</p>`}
    <div id="fightLog"></div>`;
  for (const btn of view.querySelectorAll("[data-attack]")) {
    btn.onclick = async () => {
      const result = await act(() => rpc("attack", { target_id: btn.dataset.attack }));
      if (!result) return;
      await fightView(view);
      view.querySelector("#fightLog").innerHTML = `
        <h4>Fight log</h4>
        <ol class="fight-log">${result.rounds.map((r) => `<li>${esc(r)}</li>`).join("")}</ol>
        <p class="verdict ${result.result}">${esc(result.message)}</p>`;
    };
  }
}

function casinoView(view) {
  view.innerHTML = `
    <h3>Casino</h3>
    <p class="hint">Cash only, no refunds. The house always keeps a little.</p>
    <div class="tables">
      <form class="table" id="slots">
        <h4>Slots</h4>
        <div class="reels" id="reels">${["cherry", "seven", "diamond"].map((s) => `<span>${REELS[s]}</span>`).join("")}</div>
        <p class="hint">Three of a kind: 🍒 or 🍋 9×, 🟫 25×, 7️⃣ 75×, 💎 300×</p>
        <label class="inline">Bet <input type="number" min="1" value="10" name="bet"></label>
        <button class="primary">Spin</button>
        <p class="outcome" id="slotsOut"></p>
      </form>
      <form class="table" id="dice">
        <h4>Dice</h4>
        <p class="hint">Roll 1–100. Win if you roll at or under your number.</p>
        <label class="inline">Bet <input type="number" min="1" value="10" name="bet"></label>
        <label class="inline">Roll under <input type="range" min="2" max="95" value="50" name="under"><output id="underOut">50</output></label>
        <p class="hint" id="diceOdds"></p>
        <button class="primary">Roll</button>
        <p class="outcome" id="diceOut"></p>
      </form>
    </div>`;
  const dice = view.querySelector("#dice");
  const updateOdds = () => {
    const t = Number(dice.under.value);
    view.querySelector("#underOut").textContent = t;
    view.querySelector("#diceOdds").textContent = `${t}% chance to win ${(95 / t).toFixed(2)}× your bet`;
  };
  dice.under.oninput = updateOdds;
  updateOdds();

  view.querySelector("#slots").onsubmit = async (e) => {
    e.preventDefault();
    const r = await act(() => rpc("play_slots", { bet: Number(e.target.bet.value) }));
    if (!r) return;
    view.querySelector("#reels").innerHTML = r.reels.map((s) => `<span>${REELS[s]}</span>`).join("");
    view.querySelector("#slotsOut").textContent = r.net > 0 ? `You won ${money(r.net)}` : `You lost ${money(-r.net)}`;
  };
  dice.onsubmit = async (e) => {
    e.preventDefault();
    const r = await act(() => rpc("play_dice", { bet: Number(dice.bet.value), target: Number(dice.under.value) }));
    if (!r) return;
    view.querySelector("#diceOut").textContent = `Rolled ${r.roll}. ${r.net > 0 ? `You won ${money(r.net)}` : `You lost ${money(-r.net)}`}`;
  };
}

async function ranksView(view, by = "level") {
  const order = by === "level" ? ["level", "xp"] : ["cash"];
  let query = supabase.from("players").select("id, name, level, cash");
  for (const col of order) query = query.order(col, { ascending: false });
  const players = await select(query.limit(25));
  view.innerHTML = `
    <h3>Rankings</h3>
    <div class="toggle">
      <button data-by="level" aria-pressed="${by === "level"}">By level</button>
      <button data-by="cash" aria-pressed="${by === "cash"}">By cash</button>
    </div>
    <ol class="ranks">${players.map((p) => `
      <li class="${p.id === me.id ? "you" : ""}"><span>${esc(p.name)}</span>
        <span>${by === "level" ? `Level ${p.level}` : money(p.cash)}</span></li>`).join("")}</ol>`;
  for (const btn of view.querySelectorAll("[data-by]")) btn.onclick = () => ranksView(view, btn.dataset.by);
}

const VIEWS = { yard: yardView, crimes: crimesView, gym: gymView, fight: fightView, casino: casinoView, ranks: ranksView };

// ---------- start ----------

async function start(session) {
  if (!session) return renderLogin();
  renderShell();
  await refreshMe();
  showSection(section);
}

supabase.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_OUT") me = null;
  if (event === "INITIAL_SESSION" || event === "SIGNED_OUT" || (event === "SIGNED_IN" && !me)) start(session);
});
setInterval(() => me && refreshMe(), 60000);
setInterval(() => me && renderCard(), 15000);
