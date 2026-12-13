// A dungeon run on screen. The simulation (supabase/functions/_shared/dungeon.js) runs here 20 times a second, so
// walking and swinging answer at once. Every few seconds the inputs since the last save go to the dungeon Edge
// Function, which replays them and saves its result; the screen then carries on from what the server saved.
import { supabase } from "../api.js";
import { game, refreshMe, loadItems } from "../state.js";
import { esc, money, toast } from "../ui.js";
import { TILE, drawInmate, drawFloat, renderVignette, skinFor } from "../map/draw.js";
import { createRun, step, replay, encodeInput, floorMap, tileAt, mobName, TIERS, TICK_RATE, MAP_W, MAP_H, WALL, LADDER, STAIRS } from "../supabase/functions/_shared/dungeon.js";
import { MAX_CHUNK } from "../supabase/functions/dungeon/replay.js";

const TICK_MS = 1000 / TICK_RATE;
const UPLOAD_MS = 3000;
const FLOAT_MS = 1100;
const SWING_MS = 160;
const RARITIES = ["Common", "Uncommon", "Rare", "Epic", "Legendary"];
const RARITY_COLORS = ["#cfcbc2", "#8fc79b", "#7fc4ef", "#c79bf2", "#f2c14e"];
const zoom = () => (window.innerWidth <= 760 ? 1.3 : 1.5);

// Floors and walls per dungeon: [floor, floor speckle, wall, wall top edge].
const LOOKS = {
  sewers: ["#3b4a41", "#35433b", "#18201c", "#2f4038"],
  subway: ["#55595a", "#4d5152", "#1c1f22", "#3a4046"],
  wing: ["#6e6a62", "#64605a", "#211f1d", "#45413c"],
};
// How each mob is drawn: animals as a body and head, people with the same figure as players.
const MOBS = {
  rat: { beast: "#9a8a7a", size: 0.65 },
  junkie: { suit: "#5d6b3c", skin: "#c9a07a" },
  gator: { beast: "#3f6b3a", size: 1.7 },
  dog: { beast: "#8a6a4a", size: 0.75 },
  tagger: { suit: "#3a4f8a", skin: "#8d5a3b" },
  conductor: { suit: "#22304a", skin: "#d9a47c" },
  inmate: { suit: "#e8661f", skin: "#b07850" },
  guard: { suit: "#2c3e5c", skin: "#d9a47c" },
  warden: { suit: "#1c1c1c", skin: "#e0b48c" },
};
const KEYS = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };

let run = null; // { id, dungeon_id, seed, stats } from start_dungeon
let dungeon = null; // its row in public.dungeons
let items = {}; // the item catalog, for the names of the gear you find
let confirmed = null; // the simulation as the server last saved it
let serverTick = 0;
let state = null; // confirmed, plus the inputs the server hasn't seen yet: what's on screen
let pending = ""; // inputs since serverTick, one character per tick
let uploading = false;
let lastUpload = 0;
let ended = null; // the server's word on how the run ended
let leave = null;
let canvas = null;
let hud = null;
let frame = null;
let dpr = 1;
let vignette = null;
let floorImage = null; // { key, image } for the floor you're on
let prev = new Map(); // positions one tick ago, to draw smoothly between ticks
let floats = []; // { x, y, text, color, start }
let swingAt = 0;
let hurtAt = 0;
const held = new Set();
let swingQueued = false;
let useQueued = false;
let touch = null; // { id, x, y, dx, dy } while a finger steers

const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------- input and ticks ----------

function currentInput() {
  let dx = 0;
  let dy = 0;
  for (const k of held) { dx += KEYS[k]?.[0] ?? 0; dy += KEYS[k]?.[1] ?? 0; }
  if (touch) { dx = touch.dx; dy = touch.dy; }
  const input = { dx: Math.sign(dx), dy: Math.sign(dy), attack: swingQueued || held.has(" ") || held.has("j"), use: useQueued };
  swingQueued = false;
  useQueued = false;
  return input;
}

function tick() {
  prev = new Map(state.mobs.map((m) => [m.id, { x: m.x, y: m.y }]));
  prev.set("me", { x: state.player.x, y: state.player.y });
  const floor = state.floor;
  const input = currentInput();
  pending += encodeInput(input);
  for (const e of step(state, input)) show(e);
  if (state.floor !== floor) prev.clear();
}

function show(e) {
  const p = state.player;
  const mob = (id) => state.mobs.find((m) => m.id === id) ?? prev.get(id) ?? p;
  if (e.type === "swing") swingAt = performance.now();
  if (e.type === "hit") float(mob(e.id), e.dmg ? `-${e.dmg}` : "Miss", e.dmg ? "#f4efe6" : "#a9b3ab");
  if (e.type === "hurt") { hurtAt = performance.now(); float(p, e.dmg ? `-${e.dmg}` : "Dodged", e.dmg ? "#f0a090" : "#a9b3ab"); }
  if (e.type === "kill" && e.boss) toast(`You beat ${mobName(state.tier, e.kind)}! Grab the loot and climb out.`, "good");
  if (e.type === "pickup") {
    if (e.drop.cash) float(p, `+${money(e.drop.cash)}`, "#8fc79b");
    else float(p, `${RARITIES[e.drop.rarity]} ${items[e.drop.item].name}`, RARITY_COLORS[e.drop.rarity]);
  }
  if (e.type === "floor") toast(`Floor ${e.floor}. ${e.floor === TIERS[state.tier].floors ? "Something big lives down here." : ""}`, "info");
  if (e.type === "dead" || e.type === "lost") toast("You blacked out.", "bad");
}

function float(at, text, color) {
  floats.push({ x: at.x, y: at.y, text, color, start: performance.now() });
}

// ---------- talking to the server ----------

async function upload() {
  uploading = true;
  lastUpload = performance.now();
  const chunk = pending.slice(0, MAX_CHUNK);
  const { data, error } = await supabase.functions.invoke("dungeon", { body: { run_id: run.id, from_tick: serverTick, inputs: chunk } });
  uploading = false;
  if (!canvas) return;
  if (error) {
    const body = await error.context?.json?.().catch(() => null);
    if (body?.run) return resync(body.run);
    toast(body?.error ?? "Lost touch with the server. Still trying...", "bad");
    return;
  }
  confirmed = data.state;
  serverTick = data.tick;
  pending = pending.slice(chunk.length);
  state = replay(clone(confirmed), pending);
  if (data.status !== "active") finish(data);
}

// The server's copy is ahead or behind (a reload, or an upload that never arrived): carry on from it.
function resync(row) {
  confirmed = row.state ?? createRun(row.seed, row.dungeon_id, row.stats);
  serverTick = row.tick;
  pending = "";
  state = clone(confirmed);
  prev.clear();
  if (row.status !== "active") finish({ status: row.status, message: null });
}

function finish(result) {
  ended = result;
  refreshMe();
  const box = document.getElementById("dungeonEnd");
  const out = result.status === "escaped";
  box.innerHTML = `
    <h3>${out ? "You made it out" : "You blacked out"}</h3>
    <p>${esc(result.message ?? (out ? "Your loot is waiting in your bag." : "Everything you found is gone."))}</p>
    <button class="primary" id="dungeonBack">Back to the city</button>`;
  box.hidden = false;
  document.getElementById("dungeonBack").onclick = () => leave();
}

// ---------- drawing ----------

function renderFloor() {
  const key = `${state.seed}:${state.floor}`;
  if (floorImage?.key === key) return floorImage.image;
  const map = floorMap(state.seed, state.floor, state.floor === TIERS[state.tier].floors);
  const [floor, speckle, wall, edge] = LOOKS[state.tier];
  const scale = Math.max(1.5, Math.ceil(dpr * zoom()));
  const image = document.createElement("canvas");
  image.width = MAP_W * TILE * scale;
  image.height = MAP_H * TILE * scale;
  const ctx = image.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, MAP_W * TILE, MAP_H * TILE);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const t = tileAt(map, x, y);
      if (t === WALL) {
        // the top of a wall, where it faces the floor below it
        if (y + 1 < MAP_H && tileAt(map, x, y + 1) !== WALL) { ctx.fillStyle = edge; ctx.fillRect(x * TILE, y * TILE + TILE * 0.45, TILE, TILE * 0.55); }
        continue;
      }
      ctx.fillStyle = (x * 7 + y * 13) % 5 === 0 ? speckle : floor;
      ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
      ctx.strokeStyle = "rgba(0,0,0,.12)";
      ctx.strokeRect(x * TILE + 0.5, y * TILE + 0.5, TILE - 1, TILE - 1);
      if (t === LADDER) {
        ctx.strokeStyle = "#b08a5a";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x * TILE + 9, y * TILE + 2); ctx.lineTo(x * TILE + 9, y * TILE + TILE - 2);
        ctx.moveTo(x * TILE + TILE - 9, y * TILE + 2); ctx.lineTo(x * TILE + TILE - 9, y * TILE + TILE - 2);
        for (let r = 6; r < TILE; r += 7) { ctx.moveTo(x * TILE + 9, y * TILE + r); ctx.lineTo(x * TILE + TILE - 9, y * TILE + r); }
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (t === STAIRS) {
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = `rgba(0,0,0,${0.2 + i * 0.15})`;
          ctx.fillRect(x * TILE + 3, y * TILE + 3 + i * 7, TILE - 6, 6);
        }
      }
    }
  }
  floorImage = { key, image };
  return image;
}

function lerp(id, now) {
  const a = prev.get(id);
  return a ? { x: a.x + (now.x - a.x) * blend, y: a.y + (now.y - a.y) * blend } : { x: now.x, y: now.y };
}
let blend = 1;

function facingOf(dx, dy, fallback = "down") {
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "right" : "left";
  if (dy) return dy > 0 ? "down" : "up";
  return fallback;
}

function drawBeast(ctx, cx, cy, look, facing, step) {
  const s = look.size;
  const dir = facing === "left" ? -1 : 1;
  ctx.fillStyle = "rgba(0,0,0,.25)";
  ctx.beginPath();
  ctx.ellipse(cx, cy + 6 * s, 13 * s, 5 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = look.beast;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 13 * s, 8 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx + dir * 12 * s, cy - 2 * s + (step ? 1 : 0), 6 * s, 5 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#f2c14e";
  ctx.beginPath();
  ctx.arc(cx + dir * 14 * s, cy - 4 * s, 1.6 * s + 0.4, 0, Math.PI * 2);
  ctx.fill();
}

function hpBar(ctx, cx, top, hp, max, wide) {
  const w = wide ? 56 : 26;
  ctx.fillStyle = "rgba(0,0,0,.55)";
  ctx.fillRect(cx - w / 2, top, w, 4);
  ctx.fillStyle = "#c2412d";
  ctx.fillRect(cx - w / 2, top, (w * Math.max(0, hp)) / max, 4);
}

function draw() {
  const ctx = canvas.getContext("2d");
  const z = zoom();
  const vw = canvas.width / dpr / z;
  const vh = canvas.height / dpr / z;
  const now = performance.now();
  const me = lerp("me", state.player);
  const ox = me.x * TILE - vw / 2;
  const oy = me.y * TILE - vh / 2;
  const image = renderFloor();
  const scale = image.width / (MAP_W * TILE);
  ctx.setTransform(dpr * z, 0, 0, dpr * z, 0, 0);
  ctx.fillStyle = LOOKS[state.tier][2];
  ctx.fillRect(0, 0, vw, vh);
  ctx.drawImage(image, 0, 0, image.width, image.height, -ox, -oy, image.width / scale, image.height / scale);

  for (const d of state.drops) {
    const x = d.x * TILE - ox;
    const y = d.y * TILE - oy;
    const glow = d.cash ? "#8fc79b" : RARITY_COLORS[d.rarity];
    ctx.fillStyle = glow;
    ctx.globalAlpha = 0.25 + 0.15 * Math.sin(now / 200);
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = d.cash ? "#f2c14e" : glow;
    ctx.beginPath();
    if (d.cash) ctx.arc(x, y, 5, 0, Math.PI * 2);
    else ctx.rect(x - 5, y - 5, 10, 10);
    ctx.fill();
  }

  const step = Math.floor(now / 140) % 2 === 0;
  const bodies = state.mobs.map((m) => ({ m, p: lerp(m.id, m) }));
  bodies.push({ me: true, p: me });
  bodies.sort((a, b) => a.p.y - b.p.y);
  for (const { m, p } of bodies) {
    const cx = p.x * TILE - ox;
    const cy = p.y * TILE - oy;
    if (cx < -80 || cy < -80 || cx > vw + 80 || cy > vh + 80) continue;
    if (!m) {
      const pl = state.player;
      const hurt = now - hurtAt < 300 ? "hurt" : null;
      drawInmate(ctx, cx - TILE / 2, cy - TILE * 0.8, { facing: facingOf(pl.fx, pl.fy), step: (pl.fx || pl.fy) && step, skin: skinFor(game.me.id), you: true, pose: hurt, phase: (now % 900) / 900 });
      if (now - swingAt < SWING_MS) {
        const a = Math.atan2(pl.fy || (pl.fx ? 0 : 1), pl.fx);
        ctx.strokeStyle = "rgba(255,244,220,.8)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy - 8, 26, a - 0.9, a + 0.9);
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      continue;
    }
    const was = prev.get(m.id) ?? m;
    const facing = facingOf(m.x - was.x, m.y - was.y, p.x * TILE - ox < me.x * TILE - ox ? "right" : "left");
    const look = MOBS[m.kind];
    if (look.beast) drawBeast(ctx, cx, cy, look, facing, step);
    else {
      if (m.boss) { ctx.save(); ctx.translate(cx, cy); ctx.scale(1.35, 1.35); ctx.translate(-cx, -cy); }
      drawInmate(ctx, cx - TILE / 2, cy - TILE * 0.8, { facing, step, skin: look.skin, suit: look.suit, phase: (now % 900) / 900 });
      if (m.boss) ctx.restore();
    }
    if (m.hp < m.maxHp || m.boss) hpBar(ctx, cx, cy - (m.boss ? 56 : 34), m.hp, m.maxHp, m.boss);
  }

  floats = floats.filter((f) => now - f.start < FLOAT_MS);
  for (const f of floats) drawFloat(ctx, f.x * TILE - ox - TILE / 2, f.y * TILE - oy - TILE, f.text, f.color, (now - f.start) / FLOAT_MS);

  // the dark: only what's near you is lit
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const px = canvas.width / 2;
  const py = canvas.height / 2;
  const dark = ctx.createRadialGradient(px, py, 90 * dpr * z, px, py, 340 * dpr * z);
  dark.addColorStop(0, "rgba(5,8,7,0)");
  dark.addColorStop(1, "rgba(5,8,7,.88)");
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(vignette, 0, 0);
}

let shownHud = "";
function renderHud() {
  const p = state.player;
  const tier = TIERS[state.tier];
  const map = floorMap(state.seed, state.floor, state.floor === tier.floors);
  const under = tileAt(map, p.x, p.y);
  const hint = ended ? "" : under === LADDER ? "Press E (or Use) to climb out with your loot"
    : under === STAIRS ? "Press E (or Use) to go down the stairs" : "";
  const html = `
    <div class="dungeon-title">${esc(dungeon.name)} <span>Floor ${state.floor}/${tier.floors}</span></div>
    <div class="hud-bar hp"><span class="hud-bar-label">Health</span>
      <div class="hud-bar-track"><div style="width:${(100 * p.hp) / state.stats.maxHp}%"></div></div>
      <span class="hud-bar-value">${p.hp}/${state.stats.maxHp}</span></div>
    <div class="dungeon-loot">Found ${money(state.loot.cash)}${state.loot.gear.length ? ` and ${state.loot.gear.map((g) => `<span class="grade g${g.rarity}">${esc(items[g.item].name)}</span>`).join(", ")}` : ""}</div>
    ${hint ? `<div class="dungeon-hint">${hint}</div>` : `<div class="dungeon-keys">WASD or arrows to move · Space to swing · E to use</div>`}`;
  if (html === shownHud) return;
  shownHud = html;
  hud.innerHTML = html;
}

// ---------- lifecycle ----------

function sizeCanvas() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
  vignette = renderVignette(canvas.width, canvas.height);
}

function onKeyDown(e) {
  if (e.target.matches("input, select, textarea") || document.querySelector("dialog[open]") || ended) return;
  const k = e.key.toLowerCase();
  if (KEYS[k] || k === " " || k === "j") { e.preventDefault(); held.add(k); }
  if (k === " " && !e.repeat) swingQueued = true;
  if ((k === "e" || k === "enter") && !e.repeat) useQueued = true;
}

function onKeyUp(e) {
  held.delete(e.key.toLowerCase());
}

function onPointerDown(e) {
  if (e.pointerType === "mouse") { swingQueued = true; return; }
  touch = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
}

function onPointerMove(e) {
  if (!touch || e.pointerId !== touch.id) return;
  const dx = e.clientX - touch.x;
  const dy = e.clientY - touch.y;
  touch.dx = Math.abs(dx) > 14 ? Math.sign(dx) : 0;
  touch.dy = Math.abs(dy) > 14 ? Math.sign(dy) : 0;
}

function onPointerUp(e) {
  if (touch && e.pointerId === touch.id) touch = null;
}

// startedRun: what start_dungeon returned. onLeave: called when the player goes back to the city.
export async function start(container, startedRun, dungeonRow, onLeave) {
  items = await loadItems();
  run = startedRun;
  dungeon = dungeonRow;
  leave = onLeave;
  ended = null;
  confirmed = run.state ?? createRun(run.seed, run.dungeon_id, run.stats);
  serverTick = run.tick;
  state = clone(confirmed);
  pending = "";
  prev.clear();
  floats = [];
  floorImage = null;
  shownHud = "";
  container.innerHTML = `
    <canvas id="dungeonCanvas" class="dungeon-canvas" tabindex="0" aria-label="Dungeon. Arrow keys or WASD to walk, Space or click to swing, E to use the ladder or stairs."></canvas>
    <div id="dungeonHud" class="dungeon-hud" aria-live="polite"></div>
    <div class="dungeon-pad">
      <button class="secondary" id="dungeonPause" title="Your run waits 30 minutes for you">Pause</button>
      <button class="secondary" id="dungeonUse">Use</button>
      <button class="primary" id="dungeonSwing">Swing</button>
    </div>
    <div id="dungeonEnd" class="dungeon-end" role="dialog" hidden></div>`;
  canvas = container.querySelector("canvas");
  hud = container.querySelector("#dungeonHud");
  sizeCanvas();
  window.addEventListener("resize", sizeCanvas);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  canvas.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  container.querySelector("#dungeonSwing").onpointerdown = (e) => { e.preventDefault(); swingQueued = true; };
  container.querySelector("#dungeonUse").onclick = () => { useQueued = true; };
  container.querySelector("#dungeonPause").onclick = async () => {
    if (pending && !uploading) await upload();
    toast("Your run waits for you for 30 minutes. Go back down the same way to pick it up.", "info");
    leave();
  };
  if (run.status && run.status !== "active") finish({ status: run.status, message: null });

  let last = performance.now();
  let acc = 0;
  const loop = (now) => {
    acc = Math.min(acc + now - last, 250); // a hidden tab doesn't fast-forward when it comes back
    last = now;
    while (acc >= TICK_MS && state.status === "active") { acc -= TICK_MS; tick(); }
    if (state.status !== "active") acc = 0;
    blend = Math.min(1, acc / TICK_MS);
    draw();
    renderHud();
    if (pending && !uploading && !ended && now - lastUpload > (state.status === "active" ? UPLOAD_MS : 500)) upload();
    frame = requestAnimationFrame(loop);
  };
  frame = requestAnimationFrame(loop);
  canvas.focus();
}

export function stop() {
  cancelAnimationFrame(frame);
  window.removeEventListener("resize", sizeCanvas);
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("keyup", onKeyUp);
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerUp);
  canvas = null;
  held.clear();
  touch = null;
}
