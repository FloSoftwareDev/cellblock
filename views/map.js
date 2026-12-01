import { supabase, select } from "../api.js";
import { game, lockdown } from "../state.js";
import { esc, timer } from "../ui.js";
import { W, H, SPAWN, LOCKUP_SPAWN, walkable, zoneAt, findPath, nearestWalkable } from "../map/world.js";
import { TILE, renderWorld, drawInmate, drawLabel, drawBubble, skinFor } from "../map/draw.js";

const STEP_SECONDS = 0.16;
const BUBBLE_MS = 6000;
const KEYS = { ArrowUp: [0, -1, "up"], ArrowDown: [0, 1, "down"], ArrowLeft: [-1, 0, "left"], ArrowRight: [1, 0, "right"],
  w: [0, -1, "up"], s: [0, 1, "down"], a: [-1, 0, "left"], d: [1, 0, "right"] };

let worldImage = null;
let me = null; // { x, y, fromX, fromY, t, facing, path, confinedTo }
const others = new Map(); // id -> { name, tag, x, y, fromX, fromY, t, facing, bubble, bubbleUntil }
let myBubble = null;
let held = null;
let frame = null;
let channel = null;
let cleanup = [];
let lastSent = "";
let renderToken = 0; // bumps on leave, so a slow render can tell it's been abandoned

function at(p) {
  // Interpolated position in tiles while walking between two tiles.
  return { x: p.fromX + (p.x - p.fromX) * Math.min(1, p.t), y: p.fromY + (p.y - p.fromY) * Math.min(1, p.t) };
}

function placeMe(confinedTo) {
  const spawn = confinedTo ? LOCKUP_SPAWN[confinedTo] : SPAWN;
  me = { x: spawn.x, y: spawn.y, fromX: spawn.x, fromY: spawn.y, t: 1, facing: "down", path: [], confinedTo };
}

function stepTo(nx, ny, facing) {
  me.facing = facing;
  if (!walkable(nx, ny, me.confinedTo)) return false;
  me.fromX = me.x; me.fromY = me.y;
  me.x = nx; me.y = ny;
  me.t = 0;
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

// ---------- network ----------

function send() {
  const payload = { id: game.me.id, x: me.x, y: me.y, facing: me.facing };
  const key = `${me.x},${me.y},${me.facing}`;
  if (key === lastSent) return;
  lastSent = key;
  channel?.send({ type: "broadcast", event: "move", payload });
}

function moveOther(id, x, y, facing) {
  const o = others.get(id);
  if (!o) return;
  const cur = at(o);
  Object.assign(o, { fromX: cur.x, fromY: cur.y, x, y, t: 0, facing });
}

function connect(tag) {
  const ch = supabase.channel("prison-map", { config: { presence: { key: game.me.id }, broadcast: { self: false } } });
  channel = ch;
  ch
    .on("broadcast", { event: "move" }, ({ payload }) => moveOther(payload.id, payload.x, payload.y, payload.facing))
    .on("presence", { event: "sync" }, () => {
      const state = ch.presenceState();
      for (const id of others.keys()) if (!state[id]) others.delete(id);
      for (const [id, metas] of Object.entries(state)) {
        if (id === game.me.id) continue;
        const m = metas[0];
        if (!others.has(id)) others.set(id, { name: m.name, tag: m.tag, x: m.x, y: m.y, fromX: m.x, fromY: m.y, t: 1, facing: "down" });
      }
      updateOnline();
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, ({ new: msg }) => {
      const bubble = { text: msg.body, until: Date.now() + BUBBLE_MS };
      if (msg.player_id === game.me.id) myBubble = bubble;
      else if (others.has(msg.player_id)) others.get(msg.player_id).bubble = bubble;
    })
    .subscribe((status) => {
      // The map may have been left while connecting; only announce on a channel that's still ours.
      if (status === "SUBSCRIBED" && channel === ch) ch.track({ name: game.me.name, tag, x: me.x, y: me.y });
    });
  // Late joiners learn where everyone is from a periodic heartbeat.
  const beat = setInterval(() => { lastSent = ""; send(); }, 4000);
  cleanup.push(() => clearInterval(beat));
}

function updateOnline() {
  const el = document.getElementById("online");
  if (el) el.textContent = others.size ? `${others.size + 1} inmates on the block` : "Nobody else around right now";
}

// ---------- rendering ----------

function sizeCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.parentElement.clientWidth;
  const height = Math.min(window.innerWidth <= 760 ? window.innerHeight * 0.55 : 600, H * TILE);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  return dpr;
}

// The camera follows the player, clamped so it never shows past the walls.
function camera(canvas, dpr, pos) {
  const vw = canvas.width / dpr;
  const vh = canvas.height / dpr;
  const clamp = (v, view, world) => (world <= view ? (world - view) / 2 : Math.max(0, Math.min(world - view, v)));
  return { x: clamp((pos.x + 0.5) * TILE - vw / 2, vw, W * TILE), y: clamp((pos.y + 0.5) * TILE - vh / 2, vh, H * TILE), vw, vh };
}

function draw(canvas, dpr) {
  const ctx = canvas.getContext("2d");
  const pos = at(me);
  const cam = camera(canvas, dpr, pos);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#243b32";
  ctx.fillRect(0, 0, cam.vw, cam.vh);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(worldImage, -Math.round(cam.x), -Math.round(cam.y));

  const now = Date.now();
  const step = Math.floor(now / 140) % 2 === 0;
  const people = [...others.entries()].map(([id, o]) => ({ id, o, p: at(o) }));
  people.push({ id: game.me.id, o: me, p: pos, you: true });
  people.sort((a, b) => a.p.y - b.p.y);
  for (const { id, o, p, you } of people) {
    const sx = Math.round(p.x * TILE - cam.x);
    const sy = Math.round(p.y * TILE - cam.y);
    drawInmate(ctx, sx, sy, { facing: o.facing, step: o.t < 1 && step, skin: skinFor(id), you });
  }
  for (const { o, p, you } of people) {
    const sx = Math.round(p.x * TILE - cam.x);
    const sy = Math.round(p.y * TILE - cam.y);
    drawLabel(ctx, sx, sy, you ? game.me.name : o.name, you ? null : o.tag);
    const bubble = you ? myBubble : o.bubble;
    if (bubble && bubble.until > now) drawBubble(ctx, sx, sy, bubble.text);
  }
}

function updatePrompt(go) {
  const box = document.getElementById("zonePrompt");
  if (!box) return;
  const z = zoneAt(me.x, me.y);
  const id = z ? z.id : "";
  if (box.dataset.zone === id) return;
  box.dataset.zone = id;
  box.innerHTML = z
    ? `<span>${esc(z.label)}</span><button class="primary" id="enterZone">Enter</button><small>or press E</small>`
    : `<span class="hint">Walk into a room to use it. Click another inmate to see their profile or attack.</span>`;
  if (z) document.getElementById("enterZone").onclick = () => go(z.section);
}

// ---------- view ----------

export function leave() {
  renderToken++;
  cancelAnimationFrame(frame);
  for (const fn of cleanup) fn();
  cleanup = [];
  if (channel) supabase.removeChannel(channel);
  channel = null;
  others.clear();
  held = null;
  lastSent = "";
}

export async function render(view, { go, openProfile }) {
  leave();
  const token = renderToken;
  worldImage ??= await renderWorld();
  if (token !== renderToken) return;
  const lock = lockdown(game.me);
  const confinedTo = lock ? lock.kind : null;
  if (!me || me.confinedTo !== confinedTo || !walkable(me.x, me.y, confinedTo)) placeMe(confinedTo);
  me.path = [];

  view.innerHTML = `
    <div class="map-head">
      <h3>The block</h3>
      <span id="online" class="hint">Looking around…</span>
    </div>
    ${lock ? `<p class="map-lock ${lock.kind}">${lock.kind === "solitary" ? "Locked in solitary" : "Stuck in the infirmary"} for ${timer(lock.until)}. Open any tab to pay your way out.</p>` : ""}
    <div class="map-frame"><canvas id="mapCanvas" tabindex="0" aria-label="Prison map. Use the arrow keys or WASD to walk, or click where you want to go."></canvas></div>
    <div id="zonePrompt" class="zone-prompt" data-zone="none"></div>
    <p class="hint map-keys">Arrow keys or WASD to walk. Click or tap anywhere to walk there.</p>`;

  const canvas = view.querySelector("#mapCanvas");
  let dpr = sizeCanvas(canvas);
  const onResize = () => { dpr = sizeCanvas(canvas); };
  window.addEventListener("resize", onResize);
  cleanup.push(() => window.removeEventListener("resize", onResize));

  const typing = (e) => e.target.matches("input, select, textarea") || document.querySelector("dialog[open]");
  const onKeyDown = (e) => {
    if (typing(e)) return;
    const k = KEYS[e.key] ?? KEYS[e.key.toLowerCase()];
    if (k) {
      e.preventDefault();
      held = k;
      me.path = [];
      // A quick tap moves one tile even if the key is released before the next frame.
      if (me.t >= 1 && !e.repeat) stepTo(me.x + k[0], me.y + k[1], k[2]);
      return;
    }
    if (e.key.toLowerCase() === "e" || e.key === "Enter") {
      const z = zoneAt(me.x, me.y);
      if (z) go(z.section);
    }
  };
  const onKeyUp = (e) => {
    const k = KEYS[e.key] ?? KEYS[e.key.toLowerCase()];
    if (k && held === k) held = null;
  };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  cleanup.push(() => { window.removeEventListener("keydown", onKeyDown); window.removeEventListener("keyup", onKeyUp); });

  canvas.addEventListener("click", (e) => {
    const rectEl = canvas.getBoundingClientRect();
    const cam = camera(canvas, dpr, at(me));
    const tx = Math.floor((e.clientX - rectEl.left + cam.x) / TILE);
    const ty = Math.floor((e.clientY - rectEl.top + cam.y) / TILE);
    for (const [id, o] of others) {
      const p = at(o);
      if (Math.round(p.x) === tx && (Math.round(p.y) === ty || Math.round(p.y) - 1 === ty)) return openProfile(id);
    }
    const target = nearestWalkable(tx, ty, me.confinedTo);
    me.path = target ? findPath({ x: me.x, y: me.y }, target, me.confinedTo) ?? [] : [];
  });

  let lastTime = performance.now();
  const loop = (now) => {
    const dt = (now - lastTime) / 1000;
    lastTime = now;
    if (me.t < 1) me.t += dt / STEP_SECONDS;
    if (me.t >= 1) { me.t = 1; nextStep(); }
    for (const o of others.values()) if (o.t < 1) o.t = Math.min(1, o.t + dt / STEP_SECONDS);
    draw(canvas, dpr);
    updatePrompt(go);
    frame = requestAnimationFrame(loop);
  };
  frame = requestAnimationFrame(loop);

  const tag = game.me.gang_id ? (await select(supabase.from("gangs").select("tag").eq("id", game.me.gang_id).single())).tag : null;
  if (token === renderToken) connect(tag);
}
