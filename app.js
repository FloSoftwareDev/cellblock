import { supabase } from "./api.js";
import { GAME_NAME } from "./config.js";
import { rpc, select } from "./api.js";
import { game, onPlayerChange, refreshMe, lockdown, nextRegen, loadItems, effectiveStats } from "./state.js";
import { esc, money, timer, clock, act } from "./ui.js";
import * as map from "./views/map.js";
import * as yard from "./views/yard.js";
import * as crimes from "./views/crimes.js";
import * as gym from "./views/gym.js";
import * as fight from "./views/fight.js";
import * as casino from "./views/casino.js";
import * as commissary from "./views/commissary.js";
import * as gangs from "./views/gangs.js";
import * as ranks from "./views/ranks.js";

const SECTIONS = {
  map: { label: "Prison", view: map, icon: "M3 3h18v18H3z M3 9h18 M9 9v12 M15 3v6" },
  yard: { label: "Yard", view: yard, icon: "M3 21V9l9-6 9 6v12h-6v-7H9v7z" },
  crimes: { label: "Crimes", view: crimes, icon: "M4 12l5-5 3 3 6-6 2 2-8 8-3-3-3 3z M4 18h16v2H4z" },
  gym: { label: "Gym", view: gym, icon: "M2 10h3V7h3v10H5v-3H2z M16 7h3v3h3v4h-3v3h-3z M8 11h8v2H8z" },
  fight: { label: "Fight", view: fight, icon: "M5 3l6 6-2 2 4 4 2-2 6 6-3 3-6-6 2-2-4-4-2 2-6-6z" },
  commissary: { label: "Commissary", short: "Shop", view: commissary, icon: "M3 4h3l2 10h10l2-7H7 M9 18a2 2 0 1 0 0 .1z M17 18a2 2 0 1 0 0 .1z" },
  gangs: { label: "Gangs", view: gangs, icon: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M2 20c0-3 3-6 6-6s6 3 6 6z M12 20c.3-2.2 1.5-4.3 3.5-5.5 3.2-.8 6.5 2 6.5 5.5z" },
  casino: { label: "Casino", view: casino, icon: "M4 4h16v16H4z M8 8h2v2H8z M14 8h2v2h-2z M11 11h2v2h-2z M8 14h2v2H8z M14 14h2v2h-2z" },
  ranks: { label: "Rankings", short: "Ranks", view: ranks, icon: "M4 20V10h4v10z M10 20V4h4v16z M16 20v-7h4v7z" },
};

const app = document.getElementById("app");
let section = "map";

// ---------- screens ----------

function renderLogin() {
  app.className = "login";
  app.innerHTML = `
    <section class="intake">
      <h1>${esc(GAME_NAME)}</h1>
      <p>Do time with your clan. Run crimes, train, fight for cash and gamble it away.</p>
      <button class="primary" id="loginBtn">Sign in with Discord</button>
    </section>`;
  document.getElementById("loginBtn").onclick = () =>
    supabase.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: location.origin + location.pathname } });
}

function icon(path) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}

function renderShell() {
  app.className = "game";
  const nav = Object.entries(SECTIONS).map(([key, s]) =>
    `<button data-section="${key}" aria-current="${key === section ? "page" : "false"}">${icon(s.icon)}<span class="label-long">${s.label}</span><span class="label-short">${s.short ?? s.label}</span></button>`).join("");
  app.innerHTML = `
    <aside id="card" class="id-card"></aside>
    <div class="block">
      <nav class="signs" aria-label="Sections">${nav}</nav>
      <section id="view" class="view" aria-live="polite"></section>
    </div>
    <dialog id="profile" class="profile" aria-label="Inmate profile"></dialog>`;
  for (const btn of app.querySelectorAll("[data-section]")) btn.onclick = () => go(btn.dataset.section);
  // The lockdown panel appears on several screens; its pay button works the same everywhere.
  document.getElementById("view").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-release]");
    if (!btn) return;
    if (await act(btn, () => rpc("buy_release"))) await go(section);
  });
  // Any player name marked data-profile opens their profile.
  app.addEventListener("click", (e) => {
    const link = e.target.closest("[data-profile]");
    if (link) openProfile(link.dataset.profile);
  });
}

async function openProfile(id) {
  const dialog = document.getElementById("profile");
  const [p, items] = await Promise.all([
    select(supabase.from("players")
      .select("id, name, avatar_url, level, strength, defense, speed, weapon_id, armor_id, gang_id, solitary_until, infirmary_until, gang:gangs!players_gang_id_fkey(name, tag)")
      .eq("id", id).single()),
    loadItems(),
  ]);
  const stats = effectiveStats(p, items);
  const gear = [items[p.weapon_id], items[p.armor_id]].filter(Boolean).map((i) => esc(i.name)).join(" and ");
  const away = lockdown(p);
  const sameGang = p.gang_id && p.gang_id === game.me.gang_id;
  const reason = p.id === game.me.id ? "This is you" : sameGang ? "In your gang"
    : away ? (away.kind === "solitary" ? "In solitary" : "In the infirmary") : "";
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
        <p class="hint">${gear ? `Carrying ${gear}.` : "No gear."}</p>
        <div class="profile-actions">
          <button class="primary" data-attack-profile ${reason ? "disabled" : ""}>Attack</button>
          <button class="secondary" data-close>Close</button>
          ${reason ? `<small>${reason}</small>` : ""}
        </div>
      </div>
    </div>`;
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  const attack = dialog.querySelector("[data-attack-profile]");
  attack.onclick = async () => {
    const r = await act(attack, async () => {
      const res = await rpc("attack", { target_id: p.id });
      return { ...res, tone: res.result === "win" ? "good" : res.result === "loss" ? "bad" : "info" };
    });
    if (r) { dialog.close(); await go(section); }
  };
  dialog.showModal();
}

async function go(key) {
  SECTIONS[section].view.leave?.();
  section = key;
  for (const btn of app.querySelectorAll("[data-section]")) {
    btn.setAttribute("aria-current", btn.dataset.section === key ? "page" : "false");
  }
  await SECTIONS[key].view.render(document.getElementById("view"), { go, openProfile });
}

function meter(label, value, max, cls, note = "") {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return `
    <div class="meter ${cls}">
      <div class="meter-label"><span>${label}</span><span>${value} / ${max}</span></div>
      <div class="meter-track" role="progressbar" aria-label="${label}" aria-valuenow="${value}" aria-valuemax="${max}">
        <div class="meter-fill" style="width:${pct}%"></div></div>
      ${note ? `<div class="meter-note">${note}</div>` : ""}
    </div>`;
}

function statCell(label, base, total) {
  return `<div><dt>${label}</dt><dd>${total}${total > base ? `<span class="bonus">+${total - base}</span>` : ""}</dd></div>`;
}

async function renderCard(me) {
  const items = await loadItems();
  const stats = effectiveStats(me, items);
  const gear = [items[me.weapon_id], items[me.armor_id]].filter(Boolean);
  const lock = lockdown(me);
  const regen = me.energy < me.max_energy || me.hp < me.max_hp ? nextRegen(me) : null;
  document.getElementById("card").innerHTML = `
    <div class="mugshot">${me.avatar_url ? `<img src="${esc(me.avatar_url)}" alt="">` : `<span class="initial">${esc(me.name[0])}</span>`}</div>
    <div class="id-body">
      <div class="inmate-no">Inmate ${parseInt(me.id.replace(/-/g, "").slice(0, 8), 16) % 100000}</div>
      <h2>${esc(me.name)}</h2>
      ${me.gang_id ? `<p class="card-gang"><span class="gang-tag">${esc((await gangTag(me.gang_id)))}</span></p>` : ""}
      <p class="status ${lock ? lock.kind : "free"}">${lock
        ? `${lock.kind === "solitary" ? "In solitary" : "In the infirmary"}, out in ${timer(lock.until)}`
        : "On the yard"}</p>
      <div class="cash">${money(me.cash)}</div>
      ${meter(`Level ${me.level}`, me.xp, me.level * 100, "xp")}
      ${meter("Energy", me.energy, me.max_energy, "energy", me.energy < me.max_energy ? `+5 in ${timer(regen)}` : "Full")}
      ${meter("Health", me.hp, me.max_hp, "hp", me.hp < me.max_hp ? `+${Math.floor(me.max_hp / 10)} in ${timer(regen)}` : "Full")}
      <dl class="stats">
        ${statCell("Strength", me.strength, stats.strength)}
        ${statCell("Defense", me.defense, stats.defense)}
        ${statCell("Speed", me.speed, stats.speed)}
      </dl>
      <p class="gear">${gear.length ? `Carrying ${gear.map((i) => esc(i.name)).join(" and ")}` : "No gear yet. Visit the commissary."}</p>
      <button class="link" id="logoutBtn">Sign out</button>
    </div>`;
  document.getElementById("logoutBtn").onclick = () => supabase.auth.signOut();
}

let gangCache = {};

async function gangTag(id) {
  gangCache[id] ??= (await select(supabase.from("gangs").select("tag").eq("id", id).single())).tag;
  return gangCache[id];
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
    await go(section);
  }
}

// ---------- start ----------

async function start(session) {
  if (!session) return renderLogin();
  renderShell();
  await refreshMe();
  await go(section);
}

document.title = GAME_NAME;
onPlayerChange(renderCard);
supabase.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_OUT") game.me = null;
  if (event === "INITIAL_SESSION" || event === "SIGNED_OUT" || (event === "SIGNED_IN" && !game.me)) start(session);
});
setInterval(() => game.me && tick(), 1000);
