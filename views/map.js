// The game world: a full-window city you walk around. Everything happens here; choices open pop-ups over it.
import { supabase, rpc, select } from "../api.js";
import { game, lockdown, refreshMe } from "../state.js";
import { esc, toast } from "../ui.js";
import { W, H, rooms, PLOTS, BANK_TRUCK, SPAWN, LOCKUP_SPAWN, LOCKUP_EXIT, PATROLS, walkable, actionAt, findPath, nearestWalkable, patrolPosition } from "../map/world.js";
import { weatherAt, isNight, truckInTown } from "../map/weather.js";
import { TILE, CHUNK, loadWorldFont, renderChunk, renderMinimap, drawInmate, drawLabel, drawBubble, drawFloat, renderVignette, skinFor, suitFor, drawGuard, drawCar } from "../map/draw.js";

const STEP_SECONDS = 0.16;
// How close the camera is: bigger means larger, easier-to-read inmates and objects.
const zoom = () => (window.innerWidth <= 760 ? 1.3 : 1.5);
const BUBBLE_MS = 6000;
const FLOAT_MS = 1400;
const POSE_MS = { lift: 900, hurt: 1200, fish: 2200 };
const RARITY_COLORS = ["#cfcbc2", "#8fc79b", "#7fc4ef", "#f2c14e"];
const GUARD_SIGHT = 3; // tiles: you can't dig with a guard this close
const COSTS = { train: "5 energy", fish: "10 energy + bait", dig: "15 energy", nap: "+25% health and energy", pick: "5 energy", "pick-guard": "5 energy",
  diner: "+40 energy", hotdog: "+15 energy", fountain: "2% chance of $250", hoops: "5 energy", dumpster: "5 energy",
  heist: "30 energy, risky", work: "10 energy", chop: "10 energy, once a minute", truck: "10 energy, one try per truck" };
const KEYS = { ArrowUp: [0, -1, "up"], ArrowDown: [0, 1, "down"], ArrowLeft: [-1, 0, "left"], ArrowRight: [1, 0, "right"],
  w: [0, -1, "up"], s: [0, 1, "down"], a: [-1, 0, "left"], d: [1, 0, "right"] };

const chunks = new Map(); // "cx,cy" -> pre-rendered piece of the city, most recently drawn last
const CHUNK_CACHE = 40; // pieces kept in memory
let worldScale = 1; // device pixels per CSS pixel in the pre-rendered pieces
let minimapImage = null;
let vignette = null;
let me = null; // { x, y, fromX, fromY, t, facing, path, confinedTo, pose, poseUntil, bubble }
const others = new Map(); // id -> same shape, plus name and tag
let floats = []; // { id, text, color, start }
let held = null;
let busy = false;
let frame = null;
let channel = null;
let lastSent = "";
let hooks = null; // { openPanel, openProfile, panelOpen }
let canvas = null;
let dpr = 1;
let shownAction = "unset";
let myTag = null;
let minimapOn = window.innerWidth > 760; // M toggles it
const plotInfo = new Map(); // plot id -> { address, owner, mine }
let plotTimer = null;
let honkedAt = 0;

// ---------- positions ----------

function at(p) {
  return { x: p.fromX + (p.x - p.fromX) * Math.min(1, p.t), y: p.fromY + (p.y - p.fromY) * Math.min(1, p.t) };
}

// Where the player is allowed to be: the jail or hospital while locked up, otherwise the city.
function regionFor(player) {
  return lockdown(player)?.kind ?? "city";
}

// Locked up: inside. Let out: at the door of wherever you were. Otherwise: at home.
function placeMe(confinedTo, from) {
  const spawn = LOCKUP_SPAWN[confinedTo] ?? LOCKUP_EXIT[from] ?? SPAWN;
  me = { x: spawn.x, y: spawn.y, fromX: spawn.x, fromY: spawn.y, t: 1, facing: "down", path: [], confinedTo };
}

// The cars on the road right now: traffic, plus the bank truck while it's in town.
function vehicles(now) {
  return PATROLS.filter((pt) => pt.kind === "car").concat(truckInTown(now) ? [BANK_TRUCK] : []);
}

// Is a car driving through this tile right now? Cars are about two tiles long.
function carAt(x, y, now) {
  return vehicles(now).some((pt) => {
    const g = patrolPosition(pt, now);
    const across = g.facing === "left" || g.facing === "right";
    return Math.abs(across ? x - g.x : y - g.y) < 1.4 && Math.abs(across ? y - g.y : x - g.x) < 0.6;
  });
}

function honk() {
  if (Date.now() - honkedAt < 1500) return;
  honkedAt = Date.now();
  float(game.me.id, "Beep beep!", "#f2c14e");
}

function stepTo(nx, ny, facing) {
  me.facing = facing;
  if (me.confinedTo === "city" && carAt(nx, ny, Date.now())) { honk(); return false; }
  if (busy || !walkable(nx, ny, me.confinedTo)) return false;
  Object.assign(me, { fromX: me.x, fromY: me.y, x: nx, y: ny, t: 0, pose: null });
  send();
  return true;
}

function nextStep() {
  if (me.path.length) {
    const n = me.path.shift();
    const facing = n.x > me.x ? "right" : n.x < me.x ? "left" : n.y > me.y ? "down" : "up";
    if (!stepTo(n.x, n.y, facing)) me.path = [];
    return;
  }
  if (held) stepTo(me.x + held[0], me.y + held[1], held[2]);
}

// Keeps the player inside the jail or hospital while locked up, and lets them out after.
export function syncLockdown() {
  if (!me) return;
  const confinedTo = regionFor(game.me);
  if (me.confinedTo !== confinedTo) {
    placeMe(confinedTo, me.confinedTo);
    lastSent = "";
    send();
  }
}

// ---------- effects ----------

function pose(target, kind) {
  Object.assign(target, { pose: kind, poseUntil: Date.now() + POSE_MS[kind] });
}

function float(id, text, color) {
  floats.push({ id, text, color, start: Date.now() });
}

function personById(id) {
  return id === game.me.id ? me : others.get(id);
}

// Plays a finished fight on the map: the loser reels, the winner gets the cash.
export function showFight(targetId, result) {
  if (result.result === "draw") {
    float(game.me.id, "Draw", "#cfcbc2");
    float(targetId, "Draw", "#cfcbc2");
    return;
  }
  const loserId = result.result === "win" ? targetId : game.me.id;
  const winnerId = loserId === targetId ? game.me.id : targetId;
  const loser = personById(loserId);
  if (loser) pose(loser, "hurt");
  emote(loserId, "hurt");
  float(loserId, "KO", "#f0a090");
  if (result.cash) float(winnerId, `+$${Number(result.cash).toLocaleString()}`, "#8fc79b");
}

// ---------- actions ----------

async function train(stat) {
  busy = true;
  pose(me, "lift");
  emote(game.me.id, "lift");
  try {
    await rpc("train", { stat, sessions: 1 });
    float(game.me.id, `+1 ${stat[0].toUpperCase() + stat.slice(1)}`, "#e8661f");
  } catch (err) {
    me.pose = null;
    toast(err.message, "bad");
  } finally {
    busy = false;
  }
  await refreshMe();
}

// Casts at the pond: the line goes out, and after a short wait the catch (or nothing) floats up.
async function fish(action) {
  busy = true;
  const pond = action.prop;
  me.facing = pond.x + pond.w / 2 < me.x ? "left" : "right";
  pose(me, "fish");
  emote(game.me.id, "fish");
  const wait = new Promise((resolve) => setTimeout(resolve, 1300));
  try {
    const [r] = await Promise.all([rpc("go_fishing", { spot: action.spot }), wait]);
    if (r.caught) {
      float(game.me.id, `${r.record ? "Record! " : ""}${r.fish} ${r.kg} kg`, RARITY_COLORS[r.rarity]);
      toast(r.message, "good");
    } else {
      float(game.me.id, "Nothing bit", "#cfcbc2");
    }
  } catch (err) {
    me.pose = null;
    toast(err.message, "bad");
  } finally {
    busy = false;
  }
  await refreshMe();
}

function guards(now) {
  return PATROLS.filter((pt) => pt.kind === "guard").map((pt) => patrolPosition(pt, now));
}

function inJail(p) {
  const r = rooms.solitary;
  return p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
}

function distance(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

// A full-screen fade with a line of text, for crawling through the tunnel, sneaking back in or getting arrested.
async function transition(text, during) {
  const fx = document.getElementById("fx");
  fx.querySelector("span").textContent = text;
  fx.hidden = false;
  await new Promise((resolve) => setTimeout(resolve, 900));
  try {
    await during();
  } finally {
    await refreshMe();
    setTimeout(() => { fx.hidden = true; }, 600);
  }
}

// Runs a server action from the map with a pose, shows the result over the player, and refreshes stats.
async function perform(poseKind, work) {
  busy = true;
  if (poseKind) { pose(me, poseKind); emote(game.me.id, poseKind); }
  try {
    await work();
  } catch (err) {
    me.pose = null;
    toast(err.message, "bad");
  } finally {
    busy = false;
  }
  await refreshMe();
}

function dig() {
  if (guards(Date.now()).some((g) => distance(g, me) <= GUARD_SIGHT)) {
    toast("A guard is right there. Wait for him to pass.", "bad");
    return;
  }
  return perform("lift", async () => {
    const r = await rpc("dig_tunnel");
    if (r.caught) toast(r.message, "bad");
    else float(game.me.id, r.tunnel >= 100 ? "Tunnel finished!" : "Tunnel " + r.tunnel + "%", "#e8661f");
  });
}

function arrested(message) {
  return transition("The alarm goes off...", async () => { toast(message, "bad"); });
}

// Floating text over the player for each kind of city action.
const CITY_FLOATS = {
  fountain: (r) => r.win ? ["+$" + r.win, "#8fc79b"] : ["Splash", "#cfcbc2"],
  hoops: (r) => r.scored ? ["Swish! +1 Speed", "#e8661f"] : ["Brick", "#cfcbc2"],
  dumpster: (r) => r.found === "cash" ? ["+$" + r.cash, "#8fc79b"] : r.found === "bait" ? ["+3 bread", "#cfcbc2"] : ["Junk", "#cfcbc2"],
  scrap: (r) => r.found === "cash" ? ["+$" + r.cash, "#8fc79b"] : r.found === "gear" ? ["Gear!", "#e8c15a"] : ["Rust", "#cfcbc2"],
  match: (r) => r.won ? ["Win! +1 Str +1 Spd", "#e8661f"] : ["Lost", "#cfcbc2"],
};

const LIFTING = new Set(["hoops", "dumpster", "scrap", "match"]);

function cityAction(action) {
  return perform(LIFTING.has(action) ? "lift" : null, async () => {
    const r = await rpc("city_action", { action });
    if (r.caught) return arrested(r.message);
    toast(r.message, "good");
    if (CITY_FLOATS[action]) float(game.me.id, ...CITY_FLOATS[action](r));
  });
}

function workShift(job) {
  if (game.me.job_id !== job) {
    toast("You don't work here. Get a job at the job desk in city hall.", "bad");
    return;
  }
  return perform("lift", async () => {
    const r = await rpc("work_shift");
    toast(r.message, "good");
    float(game.me.id, "+$" + r.pay, "#8fc79b");
  });
}

function chop() {
  return perform("lift", async () => {
    const r = await rpc("chop_wood");
    toast(r.message, "good");
    float(game.me.id, r.promoted ? r.rank + "!" : r.nest ? "+$" + r.pay + " and worms" : "+$" + r.pay, "#8fc79b");
  });
}

function robTruck() {
  return perform("lift", async () => {
    const r = await rpc("rob_truck");
    if (r.caught) return arrested(r.message);
    toast(r.message, "good");
    float(game.me.id, "+$" + r.cash, "#8fc79b");
  });
}

function pickpocket(targetId) {
  return perform(null, async () => {
    const r = targetId === "guard" ? await rpc("pickpocket_guard") : await rpc("pickpocket", { target_id: targetId });
    if (r.success) float(game.me.id, r.keys ? "+$" + r.cash + " and keys!" : "+$" + r.cash, "#8fc79b");
    else toast(r.message, "bad");
  });
}

function useAction(action) {
  if (!action || busy) return;
  if (action.kind === "train") return train(action.stat);
  if (action.kind === "fish") return fish(action);
  if (action.kind === "nap") return perform(null, async () => { toast((await rpc("nap")).message, "good"); });
  if (action.kind === "dig") return dig();
  if (action.kind === "escape") return transition("Crawling through the tunnel...", async () => { toast((await rpc("escape_prison")).message, "good"); });
  if (action.kind === "city") return cityAction(action.action);
  if (action.kind === "plot") return hooks.openPanel("house", action.prop.plot);
  if (action.kind === "truck") return robTruck();
  if (action.kind === "work") return workShift(action.job);
  if (action.kind === "chop") return chop();
  if (action.kind === "dungeon") return hooks.enterDungeon(action.dungeon, { x: me.x, y: me.y });
  if (action.kind === "pick" || action.kind === "pick-guard") return pickpocket(action.target);
  hooks.openPanel(action.panel);
}

// What the player can do right where they stand: a prop next to them, or a guard or inmate within reach.
function currentAction() {
  const action = actionAt(me.x, me.y);
  if (action?.kind === "dig" && game.me.tunnel >= 100) return { ...action, verb: "Crawl through the tunnel", kind: "escape" };
  if (action?.kind === "plot") {
    const info = plotInfo.get(action.prop.plot);
    return { ...action, label: info?.address ?? "House", verb: !info?.owner ? "For sale" : info.mine ? "Your house" : `${info.owner}'s house` };
  }
  if (action) return action;
  if (me.confinedTo === "city" && truckInTown(Date.now()) && distance(patrolPosition(BANK_TRUCK, Date.now()), me) <= 1.5) {
    return { label: "Armoured truck", verb: "Rob it", kind: "truck" };
  }
  if (me.confinedTo === "solitary" && guards(Date.now()).some((g) => distance(g, me) <= 1)) {
    return { label: "Guard", verb: "Pickpocket", kind: "pick-guard", target: "guard" };
  }
  for (const [id, o] of others) {
    if (distance(at(o), me) <= 1) return { label: o.name, verb: "Pickpocket", kind: "pick", target: id };
  }
  return null;
}

function renderAction() {
  const box = document.getElementById("action");
  const action = currentAction();
  const id = action ? action.label + "|" + action.verb : "";
  if (shownAction === id) return;
  shownAction = id;
  box.hidden = !action;
  if (!action) return;
  box.innerHTML = `
    <span class="action-label">${esc(action.label)}</span>
    <button class="primary" id="actionBtn">${esc(action.verb)}</button>
    ${COSTS[action.action ?? action.kind] ? "<small>" + COSTS[action.action ?? action.kind] + (action.note ? " · " + action.note : "") + "</small>" : ""}
    <kbd>E</kbd>`;
  document.getElementById("actionBtn").onclick = () => useAction(currentAction());
}

// ---------- network ----------

function send() {
  const key = `${me.x},${me.y},${me.facing}`;
  if (key === lastSent) return;
  lastSent = key;
  channel?.send({ type: "broadcast", event: "move", payload: { id: game.me.id, x: me.x, y: me.y, facing: me.facing } });
}

function emote(id, kind) {
  channel?.send({ type: "broadcast", event: "emote", payload: { id, kind } });
}

function moveOther(id, x, y, facing) {
  const o = others.get(id);
  if (!o) return;
  const cur = at(o);
  Object.assign(o, { fromX: cur.x, fromY: cur.y, x, y, t: 0, facing, pose: null });
}

function connect(tag) {
  const ch = supabase.channel("city-map", { config: { presence: { key: game.me.id }, broadcast: { self: false } } });
  channel = ch;
  ch
    .on("broadcast", { event: "move" }, ({ payload }) => moveOther(payload.id, payload.x, payload.y, payload.facing))
    .on("broadcast", { event: "emote" }, ({ payload }) => {
      const p = personById(payload.id);
      if (p) pose(p, payload.kind);
    })
    .on("presence", { event: "sync" }, () => {
      const state = ch.presenceState();
      for (const id of others.keys()) if (!state[id]) others.delete(id);
      for (const [id, metas] of Object.entries(state)) {
        if (id === game.me.id || others.has(id)) continue;
        const m = metas[0];
        others.set(id, { name: m.name, tag: m.tag, x: m.x, y: m.y, fromX: m.x, fromY: m.y, t: 1, facing: "down", path: [] });
      }
      const el = document.getElementById("online");
      if (el) el.textContent = `${others.size + 1} online`;
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, ({ new: msg }) => {
      const p = personById(msg.player_id);
      if (p) p.bubble = { text: msg.body, until: Date.now() + BUBBLE_MS };
    })
    .subscribe((status) => {
      // The game may have been closed while connecting; only announce on a channel that's still ours.
      if (status === "SUBSCRIBED" && channel === ch) ch.track({ name: game.me.name, tag, x: me.x, y: me.y });
    });
  // Late joiners learn where everyone is from a periodic heartbeat.
  heartbeat = setInterval(() => { lastSent = ""; send(); }, 4000);
}
let heartbeat = null;

// ---------- drawing ----------

function sizeCanvas() {
  dpr = window.devicePixelRatio || 1;
  const { clientWidth: w, clientHeight: h } = canvas.parentElement;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  vignette = renderVignette(canvas.width, canvas.height);
}

// The camera follows the player and never shows past the outer walls.
function camera(pos) {
  const vw = canvas.width / dpr / zoom();
  const vh = canvas.height / dpr / zoom();
  const clamp = (v, view, world) => (world <= view ? (world - view) / 2 : Math.max(0, Math.min(world - view, v)));
  return { x: clamp((pos.x + 0.5) * TILE - vw / 2, vw, W * TILE), y: clamp((pos.y + 0.5) * TILE - vh / 2, vh, H * TILE), vw, vh };
}

// The pieces of the city on screen, rendered the first time they're needed. Each frame also renders one piece just
// off screen, so walking doesn't stall on new ones. The least recently drawn are dropped once more than CHUNK_CACHE
// are kept. Each is drawn a hair larger than its slot so no seams show between them.
function drawChunks(ctx, ox, oy, cam, z) {
  const size = CHUNK * TILE;
  const overlap = 1 / (dpr * z);
  const last = { x: Math.ceil(W / CHUNK) - 1, y: Math.ceil(H / CHUNK) - 1 };
  const cx0 = Math.max(0, Math.floor(ox / size));
  const cy0 = Math.max(0, Math.floor(oy / size));
  const cx1 = Math.min(last.x, Math.floor((ox + cam.vw) / size));
  const cy1 = Math.min(last.y, Math.floor((oy + cam.vh) / size));
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const key = `${cx},${cy}`;
      const image = chunks.get(key) ?? renderChunk(cx, cy, worldScale);
      chunks.delete(key);
      chunks.set(key, image);
      ctx.drawImage(image, cx * size - ox, cy * size - oy, size + overlap, size + overlap);
    }
  }
  prerenderNext(Math.max(0, cx0 - 1), Math.max(0, cy0 - 1), Math.min(last.x, cx1 + 1), Math.min(last.y, cy1 + 1));
  while (chunks.size > CHUNK_CACHE) chunks.delete(chunks.keys().next().value);
}

// Renders the first missing piece in the given range of chunks, if any.
function prerenderNext(cx0, cy0, cx1, cy1) {
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      if (chunks.has(`${cx},${cy}`)) continue;
      chunks.set(`${cx},${cy}`, renderChunk(cx, cy, worldScale));
      return;
    }
  }
}

function draw() {
  const ctx = canvas.getContext("2d");
  const pos = at(me);
  const cam = camera(pos);
  const z = zoom();
  ctx.setTransform(dpr * z, 0, 0, dpr * z, 0, 0);
  ctx.fillStyle = "#1c2e27";
  ctx.fillRect(0, 0, cam.vw, cam.vh);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  // Snap to whole device pixels so the pre-rendered city stays crisp while the camera moves.
  const ox = Math.round(cam.x * dpr * z) / (dpr * z);
  const oy = Math.round(cam.y * dpr * z) / (dpr * z);
  drawChunks(ctx, ox, oy, cam, z);

  const now = Date.now();
  const step = Math.floor(now / 140) % 2 === 0;
  for (const pt of PATROLS) {
    const g = patrolPosition(pt, now);
    const gx = g.x * TILE - ox;
    const gy = g.y * TILE - oy;
    if (gx < -80 || gy < -80 || gx > cam.vw + 80 || gy > cam.vh + 80) continue;
    if (pt.kind === "guard") drawGuard(ctx, gx, gy, g.facing, (now % 1000) / 1000);
    else drawCar(ctx, gx, gy, g.facing, pt.color);
  }
  if (truckInTown(now)) {
    const t = patrolPosition(BANK_TRUCK, now);
    drawCar(ctx, t.x * TILE - ox, t.y * TILE - oy, t.facing, "#4a5a52");
    drawLabel(ctx, t.x * TILE - ox, t.y * TILE - oy + 6, "Bank truck", null);
  }
  const people = [...others.entries()].map(([id, o]) => ({ id, o, p: at(o) }));
  people.push({ id: game.me.id, o: me, p: pos, you: true });
  people.sort((a, b) => a.p.y - b.p.y);
  const screen = (p) => ({ x: p.x * TILE - ox, y: p.y * TILE - oy });
  for (const { id, o, p, you } of people) {
    const s = screen(p);
    const posing = o.pose && o.poseUntil > now ? o.pose : null;
    drawInmate(ctx, s.x, s.y, { facing: o.facing, step: o.t < 1 && step, skin: skinFor(id), you, pose: posing,
      phase: (now % 900) / 900, suit: suitFor(you ? myTag : o.tag, inJail(p)) });
  }
  for (const { o, p, you } of people) {
    const s = screen(p);
    drawLabel(ctx, s.x, s.y, you ? game.me.name : o.name, you ? null : o.tag);
    if (o.bubble && o.bubble.until > now) drawBubble(ctx, s.x, s.y, o.bubble.text);
  }
  // owner names over the houses, or "For sale"
  for (const pl of PLOTS) {
    const info = plotInfo.get(pl.id);
    if (!info) continue;
    const sx = (pl.x + pl.w / 2 - 0.5) * TILE - ox;
    const sy = (pl.y + 0.5) * TILE - oy;
    if (sx < -100 || sy < -40 || sx > cam.vw + 100 || sy > cam.vh + 40) continue;
    drawLabel(ctx, sx, sy, info.owner ?? "For sale", null);
  }
  if (me.confinedTo === "city" && carAt(me.x, me.y, now)) honk();
  floats = floats.filter((f) => now - f.start < FLOAT_MS);
  for (const f of floats) {
    const who = personById(f.id);
    if (who) { const s = screen(at(who)); drawFloat(ctx, s.x, s.y, f.text, f.color, (now - f.start) / FLOAT_MS); }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (me.confinedTo === "city") drawWeather(ctx, now);
  if (isNight(now)) drawNight(ctx);
  ctx.drawImage(vignette, 0, 0);
  if (minimapOn) drawMinimap(ctx, now);
}

// After dark the city goes deep blue, with a pool of light around you so you can still see where you walk.
function drawNight(ctx) {
  const w = canvas.width;
  const h = canvas.height;
  const cam = camera(at(me));
  const z = zoom();
  const p = at(me);
  const px = ((p.x + 0.5) * TILE - cam.x) * z * dpr;
  const py = ((p.y + 0.2) * TILE - cam.y) * z * dpr;
  const g = ctx.createRadialGradient(px, py, 40 * dpr, px, py, Math.max(w, h) * 0.55);
  g.addColorStop(0, "rgba(8,14,40,.12)");
  g.addColorStop(1, "rgba(8,14,40,.55)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

// Rain, fog and storms over the streets (not inside the jail or hospital).
function drawWeather(ctx, now) {
  const { kind } = weatherAt(now);
  const w = canvas.width;
  const h = canvas.height;
  if (kind === "sunny") return;
  const shade = { cloudy: 0.1, rain: 0.18, fog: 0, storm: 0.28 }[kind];
  if (shade) { ctx.fillStyle = `rgba(20,30,40,${shade})`; ctx.fillRect(0, 0, w, h); }
  if (kind === "fog") {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.15, w / 2, h / 2, Math.max(w, h) * 0.6);
    g.addColorStop(0, "rgba(215,222,222,.08)");
    g.addColorStop(1, "rgba(215,222,222,.55)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    return;
  }
  if (kind === "rain" || kind === "storm") {
    const drops = kind === "storm" ? 260 : 150;
    const len = 14 * dpr;
    ctx.strokeStyle = "rgba(190,210,230,.45)";
    ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath();
    for (let i = 0; i < drops; i++) {
      const speed = 0.9 + ((i * 37) % 10) / 20;
      const x = (((i * 9301 + 49297) % 233280) / 233280 * w + now * 0.05 * dpr) % w;
      const y = (((i * 4096 + 150889) % 714025) / 714025 * h + now * speed * dpr) % h;
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.25, y + len);
    }
    ctx.stroke();
  }
  if (kind === "storm" && now % 9000 < 140) {
    ctx.fillStyle = "rgba(235,240,255,.35)";
    ctx.fillRect(0, 0, w, h);
  }
}

// The part of the area you're in that the minimap shows: all of the jail or hospital, or the city around you.
const MINIMAP_TILES = 64;
function minimapArea() {
  const r = rooms[me.confinedTo];
  const w = Math.min(r.w, MINIMAP_TILES);
  const h = Math.min(r.h, MINIMAP_TILES);
  const x = Math.max(r.x, Math.min(r.x + r.w - w, Math.round(me.x - w / 2)));
  const y = Math.max(r.y, Math.min(r.y + r.h - h, Math.round(me.y - h / 2)));
  return { x, y, w, h };
}

// A small overview of where you are (the city around you, or the jail or hospital), bottom right, with everyone on it.
function drawMinimap(ctx, now) {
  const area = minimapArea();
  const width = 220 * dpr;
  const scale = width / (area.w * TILE);
  const height = area.h * TILE * scale;
  const pad = 16 * dpr;
  const left = canvas.width - width - pad;
  const top = canvas.height - height - pad;
  ctx.globalAlpha = 0.9;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(minimapImage, area.x, area.y, area.w, area.h, left, top, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.globalAlpha = 1;
  ctx.strokeStyle = "rgba(232, 102, 31, .8)";
  ctx.lineWidth = 2 * dpr;
  ctx.strokeRect(left, top, width, height);
  const dot = (x, y, color, r) => {
    const px = left + (x - area.x + 0.5) * TILE * scale;
    const py = top + (y - area.y + 0.5) * TILE * scale;
    if (px < left || py < top || px > left + width || py > top + height) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, r * dpr, 0, Math.PI * 2);
    ctx.fill();
  };
  for (const pt of PATROLS) { const g = patrolPosition(pt, now); dot(g.x, g.y, pt.kind === "guard" ? "#7fa8ef" : pt.color, 3); }
  for (const o of others.values()) { const q = at(o); dot(q.x, q.y, "#f4f1ea", 3); }
  const mine = at(me);
  dot(mine.x, mine.y, "#1c2e27", 5.5);
  dot(mine.x, mine.y, "#e8661f", 4);
}

// ---------- input ----------

function onKeyDown(e) {
  if (hooks.panelOpen() || e.target.matches("input, select, textarea") || document.querySelector("dialog[open]")) return;
  const k = KEYS[e.key] ?? KEYS[e.key.toLowerCase()];
  if (k) {
    e.preventDefault();
    held = k;
    me.path = [];
    // A quick tap moves one tile even if the key is released before the next frame.
    if (me.t >= 1 && !e.repeat) stepTo(me.x + k[0], me.y + k[1], k[2]);
    return;
  }
  if ((e.key.toLowerCase() === "e" || e.key === "Enter") && !e.repeat) useAction(currentAction());
  if (e.key.toLowerCase() === "m" && !e.repeat) minimapOn = !minimapOn;
}

function onKeyUp(e) {
  const k = KEYS[e.key] ?? KEYS[e.key.toLowerCase()];
  if (k && held === k) held = null;
}

function onClick(e) {
  const box = canvas.getBoundingClientRect();
  const cam = camera(at(me));
  const tx = Math.floor(((e.clientX - box.left) / zoom() + cam.x) / TILE);
  const ty = Math.floor(((e.clientY - box.top) / zoom() + cam.y) / TILE);
  for (const [id, o] of others) {
    const p = at(o);
    if (Math.round(p.x) === tx && (Math.round(p.y) === ty || Math.round(p.y) - 1 === ty)) return hooks.openProfile(id);
  }
  const target = nearestWalkable(tx, ty, me.confinedTo);
  me.path = target ? findPath({ x: me.x, y: me.y }, target, me.confinedTo) ?? [] : [];
}

// ---------- houses and taxis ----------

// Who owns each house on the map. Refreshed every 30 seconds and whenever a pop-up closes.
export async function refreshPlots() {
  const [plots, holdings] = await Promise.all([
    select(supabase.from("plots").select("id, address")),
    select(supabase.from("holdings").select("plot_id, player_id, owner:players!holdings_player_id_fkey(name)")),
  ]);
  const owners = Object.fromEntries(holdings.map((h) => [h.plot_id, h]));
  for (const pl of plots) {
    const h = owners[pl.id];
    plotInfo.set(pl.id, { address: pl.address, owner: h?.owner.name ?? null, mine: h?.player_id === game.me.id });
  }
}

// After paying for a taxi: a short fade, then step out at the stand.
export function taxiTo(stand) {
  return transition("Taking a taxi...", async () => {
    Object.assign(me, { x: stand.ax, y: stand.ay, fromX: stand.ax, fromY: stand.ay, t: 1, path: [] });
    send();
  });
}

// ---------- lifecycle ----------

// Where you're standing in the city, to come back to after a dungeon or a house.
export function position() {
  return { x: me.x, y: me.y };
}

// at: where to stand, e.g. back at a dungeon's entrance; otherwise home (or inside, while locked up).
export async function start(container, appHooks, at = null) {
  hooks = appHooks;
  // Pre-render at the screen's pixel density (at least 1.5x, at most 2x to keep memory down) so nothing looks pixelated.
  if (!minimapImage) {
    await loadWorldFont();
    worldScale = Math.min(2, Math.max(1.5, Math.ceil((window.devicePixelRatio || 1) * zoom())));
    minimapImage = renderMinimap();
  }
  placeMe(regionFor(game.me));
  if (at && me.confinedTo === "city") Object.assign(me, { x: at.x, y: at.y, fromX: at.x, fromY: at.y });
  container.innerHTML = `<canvas id="mapCanvas" tabindex="0" aria-label="Prison map. Arrow keys or WASD to walk, E to use what you're standing next to, M for the minimap. Click or tap to walk somewhere."></canvas>
    <div id="fx" class="fx" hidden><span></span></div>`;
  canvas = container.querySelector("canvas");
  sizeCanvas();
  window.addEventListener("resize", sizeCanvas);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  canvas.addEventListener("click", onClick);

  let lastTime = performance.now();
  const loop = (now) => {
    const dt = (now - lastTime) / 1000;
    lastTime = now;
    if (me.t < 1) me.t += dt / STEP_SECONDS;
    if (me.t >= 1) { me.t = 1; nextStep(); }
    for (const o of others.values()) if (o.t < 1) o.t = Math.min(1, o.t + dt / STEP_SECONDS);
    draw();
    renderAction();
    frame = requestAnimationFrame(loop);
  };
  frame = requestAnimationFrame(loop);
  canvas.focus();

  await refreshPlots();
  plotTimer = setInterval(refreshPlots, 30000);
  const tag = game.me.gang_id ? (await select(supabase.from("gangs").select("tag").eq("id", game.me.gang_id).single())).tag : null;
  myTag = tag;
  if (canvas) connect(tag);
}

export function stop() {
  cancelAnimationFrame(frame);
  clearInterval(heartbeat);
  clearInterval(plotTimer);
  window.removeEventListener("resize", sizeCanvas);
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("keyup", onKeyUp);
  if (channel) supabase.removeChannel(channel);
  channel = null;
  canvas = null;
  others.clear();
  floats = [];
  held = null;
  lastSent = "";
  shownAction = "unset";
}
