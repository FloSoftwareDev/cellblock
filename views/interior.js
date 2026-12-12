// Inside a house: walk around your own place (or one that's for sale), nap in the bed, open the stash, and go back
// out the front door. The layouts are in map/interiors.js.
import { rpc } from "../api.js";
import { game } from "../state.js";
import { esc, toast, act } from "../ui.js";
import { TILE, drawInmate, renderVignette, skinFor } from "../map/draw.js";
import { INTERIORS, walkable, useAt } from "../map/interiors.js";

const STEP_SECONDS = 0.16;
const KEYS = { arrowup: [0, -1, "up"], w: [0, -1, "up"], arrowdown: [0, 1, "down"], s: [0, 1, "down"],
  arrowleft: [-1, 0, "left"], a: [-1, 0, "left"], arrowright: [1, 0, "right"], d: [1, 0, "right"] };

let room = null;
let house = null; // { plot, holding } from the realtor: the plot on the map and, if it's yours, your holding
let hooks = null;
let leave = null;
let canvas = null;
let frame = null;
let dpr = 1;
let vignette = null;
let me = null; // { x, y, fromX, fromY, t, facing, path }
let held = null;
let shownUse = "unset";

// ---------- moving ----------

function stepTo(nx, ny, facing) {
  me.facing = facing;
  if (!walkable(room, nx, ny)) return false;
  Object.assign(me, { fromX: me.x, fromY: me.y, x: nx, y: ny, t: 0 });
  return true;
}

function nextStep() {
  // stepped out through the front door
  if (me.y === room.h) return leave();
  if (me.path.length) {
    const n = me.path.shift();
    if (!stepTo(n.x, n.y, n.x > me.x ? "right" : n.x < me.x ? "left" : n.y > me.y ? "down" : "up")) me.path = [];
    return;
  }
  if (held) stepTo(me.x + held[0], me.y + held[1], held[2]);
}

// Shortest route to a tile, round the furniture.
function pathTo(tx, ty) {
  const key = (x, y) => `${x},${y}`;
  const prev = new Map([[key(me.x, me.y), null]]);
  const queue = [{ x: me.x, y: me.y }];
  while (queue.length) {
    const cur = queue.shift();
    if (cur.x === tx && cur.y === ty) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: cur.x + dx, y: cur.y + dy };
      if (!prev.has(key(n.x, n.y)) && walkable(room, n.x, n.y)) { prev.set(key(n.x, n.y), cur); queue.push(n); }
    }
  }
  if (!prev.has(key(tx, ty))) return [];
  const path = [];
  for (let s = { x: tx, y: ty }; s && !(s.x === me.x && s.y === me.y); s = prev.get(key(s.x, s.y))) path.unshift(s);
  return path;
}

async function use(u) {
  if (!u) return;
  if (u.kind === "door") return leave();
  if (!house.holding) return toast(`Buy the house to use the ${u.label.toLowerCase()}.`, "info");
  if (u.kind === "bed") {
    const btn = document.getElementById("interiorUse");
    await act(btn, () => rpc("nap"));
    return;
  }
  if (u.kind === "stash") {
    hooks.openPanel("stash", house.holding.id);
  }
}

// ---------- drawing ----------

const FURNITURE = {
  bed(ctx, x, y, w, h) {
    round(ctx, x + 2, y + 2, w - 4, h - 4, 5, "#6b4a32");
    round(ctx, x + 5, y + 5, w - 10, 10, 4, "#e9e5db");
    round(ctx, x + 4, y + 18, w - 8, h - 23, 4, "#3f6f9f");
  },
  stash(ctx, x, y, w, h, f) {
    const color = { crate: "#8a6a44", chest: "#7a4f2a", safe: "#4a5056" }[f.look];
    round(ctx, x + 3, y + 5, w - 6, h - 8, 3, color);
    ctx.fillStyle = f.look === "safe" ? "#c8ccd0" : "#f2c14e";
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2 + 1, 3, 0, Math.PI * 2);
    ctx.fill();
  },
  stove(ctx, x, y, w, h) {
    round(ctx, x + 2, y + 2, w - 4, h - 4, 3, "#3a3e40");
    ctx.fillStyle = "#c2412d";
    for (const [ox, oy] of [[9, 9], [21, 9], [9, 21], [21, 21]]) { ctx.beginPath(); ctx.arc(x + ox, y + oy, 3, 0, Math.PI * 2); ctx.fill(); }
  },
  kitchen(ctx, x, y, w, h) {
    round(ctx, x + 1, y + 2, w - 2, h - 4, 3, "#d8d2c4");
    ctx.fillStyle = "#9aa4a8";
    ctx.fillRect(x + w / 2 - 10, y + 8, 20, 12);
  },
  sofa(ctx, x, y, w, h) {
    round(ctx, x + 2, y + 3, w - 4, h - 6, 7, "#8a3b2e");
    round(ctx, x + 6, y + 8, w - 12, h - 14, 5, "#a14c3c");
  },
  table(ctx, x, y, w, h) {
    round(ctx, x + 3, y + 3, w - 6, h - 6, 4, "#6b4a32");
    ctx.fillStyle = "rgba(255,255,255,.12)";
    ctx.fillRect(x + 6, y + 6, w - 12, 3);
  },
  tv(ctx, x, y, w, h) {
    round(ctx, x + 2, y + 6, w - 4, h - 12, 2, "#141819");
    ctx.fillStyle = "#3d6f8f";
    ctx.fillRect(x + 5, y + 9, w - 10, h - 18);
  },
  plant(ctx, x, y, w, h) {
    round(ctx, x + 10, y + h - 12, 12, 10, 3, "#8a5a3a");
    ctx.fillStyle = "#4f7d3f";
    for (const [ox, oy, r] of [[16, 12, 8], [10, 16, 6], [22, 16, 6]]) { ctx.beginPath(); ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2); ctx.fill(); }
  },
  rug(ctx, x, y, w, h) {
    round(ctx, x + 4, y + 4, w - 8, h - 8, 6, "rgba(140,50,40,.55)");
    ctx.strokeStyle = "rgba(242,193,78,.5)";
    ctx.strokeRect(x + 9, y + 9, w - 18, h - 18);
  },
  shelf(ctx, x, y, w, h) {
    round(ctx, x + 1, y + 2, w - 2, h - 4, 2, "#5a3f2a");
    const colors = ["#c2412d", "#3f6f9f", "#8fc79b", "#f2c14e", "#e9e5db"];
    for (let i = 0; i < (w - 8) / 5; i++) { ctx.fillStyle = colors[i % colors.length]; ctx.fillRect(x + 4 + i * 5, y + 6, 4, h - 12); }
  },
  desk(ctx, x, y, w, h) {
    round(ctx, x + 2, y + 3, w - 4, h - 6, 3, "#3a3027");
    ctx.fillStyle = "#9ad0e8";
    ctx.fillRect(x + w / 2 - 8, y + 6, 16, 10);
  },
  piano(ctx, x, y, w, h) {
    round(ctx, x + 2, y + 2, w - 4, h - 4, 8, "#141414");
    ctx.fillStyle = "#e9e5db";
    ctx.fillRect(x + 6, y + h - 14, w - 12, 8);
  },
  "pool-table"(ctx, x, y, w, h) {
    round(ctx, x + 2, y + 2, w - 4, h - 4, 6, "#5a3a24");
    round(ctx, x + 7, y + 7, w - 14, h - 14, 3, "#2f6b45");
    ctx.fillStyle = "#e9e5db";
    ctx.beginPath(); ctx.arc(x + w / 3, y + h / 2, 3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#c2412d";
    ctx.beginPath(); ctx.arc(x + (2 * w) / 3, y + h / 2, 3, 0, Math.PI * 2); ctx.fill();
  },
  surfboard(ctx, x, y, w, h) {
    ctx.fillStyle = "#e8661f";
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, w / 2 - 6, h / 2 - 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e9e5db";
    ctx.fillRect(x + w / 2 - 1, y + 6, 2, h - 12);
  },
};

function round(ctx, x, y, w, h, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function scaleFor() {
  const vw = canvas.width / dpr;
  const vh = canvas.height / dpr;
  return Math.min(2.4, (vw - 32) / ((room.w + 2) * TILE), (vh - 180) / ((room.h + 3) * TILE));
}

function draw() {
  const ctx = canvas.getContext("2d");
  const z = scaleFor();
  const vw = canvas.width / dpr / z;
  const vh = canvas.height / dpr / z;
  const ox = (vw - room.w * TILE) / 2;
  const oy = (vh - room.h * TILE) / 2 + 20 / z;
  ctx.setTransform(dpr * z, 0, 0, dpr * z, 0, 0);
  ctx.fillStyle = "#1c2e27";
  ctx.fillRect(0, 0, vw, vh);
  ctx.translate(ox, oy);
  // walls: a thick border, taller at the back
  round(ctx, -TILE * 0.5, -TILE * 1.2, (room.w + 1) * TILE, (room.h + 1.7) * TILE, 6, room.wall);
  ctx.fillStyle = room.floor;
  ctx.fillRect(0, 0, room.w * TILE, room.h * TILE);
  ctx.fillStyle = "rgba(0,0,0,.08)";
  for (let y = 0; y < room.h; y++) ctx.fillRect(0, y * TILE + TILE - 2, room.w * TILE, 2);
  ctx.fillStyle = "rgba(0,0,0,.25)";
  ctx.fillRect(0, 0, room.w * TILE, 6);
  // the front door
  const doorX = Math.floor(room.w / 2) * TILE;
  round(ctx, doorX + 2, room.h * TILE, TILE - 4, TILE * 0.5, 2, "#8a7154");
  const flats = room.furniture.filter((f) => f.kind === "rug");
  for (const f of [...flats, ...room.furniture.filter((f) => f.kind !== "rug")]) {
    FURNITURE[f.kind](ctx, f.x * TILE, f.y * TILE, (f.w ?? 1) * TILE, (f.h ?? 1) * TILE, f);
  }
  const t = Math.min(1, me.t);
  const px = (me.fromX + (me.x - me.fromX) * t) * TILE;
  const py = (me.fromY + (me.y - me.fromY) * t) * TILE;
  drawInmate(ctx, px, py - 8, { facing: me.facing, step: me.t < 1 && Math.floor(performance.now() / 140) % 2 === 0, skin: skinFor(game.me.id), you: true });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(vignette, 0, 0);
}

function renderUse() {
  const u = useAt(room, me.x, me.y);
  const id = u ? u.kind : "";
  if (id === shownUse) return;
  shownUse = id;
  const box = document.getElementById("interiorPrompt");
  box.hidden = !u;
  if (!u) return;
  box.innerHTML = `<span class="action-label">${esc(u.label)}</span><button class="primary" id="interiorUse">${esc(u.verb)} <kbd>E</kbd></button>`;
  document.getElementById("interiorUse").onclick = () => use(useAt(room, me.x, me.y));
}

// ---------- lifecycle ----------

function sizeCanvas() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
  vignette = renderVignette(canvas.width, canvas.height);
}

function onKeyDown(e) {
  if (hooks.panelOpen() || e.target.matches("input, select, textarea") || document.querySelector("dialog[open]")) return;
  const k = KEYS[e.key.toLowerCase()];
  if (k) {
    e.preventDefault();
    held = k;
    me.path = [];
    if (me.t >= 1 && !e.repeat) stepTo(me.x + k[0], me.y + k[1], k[2]);
    return;
  }
  if ((e.key.toLowerCase() === "e" || e.key === "Enter") && !e.repeat) use(useAt(room, me.x, me.y));
}

function onKeyUp(e) {
  if (held === KEYS[e.key.toLowerCase()]) held = null;
}

function onClick(e) {
  const box = canvas.getBoundingClientRect();
  const z = scaleFor();
  const vw = canvas.width / dpr / z;
  const vh = canvas.height / dpr / z;
  const tx = Math.floor(((e.clientX - box.left) / z - (vw - room.w * TILE) / 2) / TILE);
  const ty = Math.floor(((e.clientY - box.top) / z - (vh - room.h * TILE) / 2 - 20 / z) / TILE);
  me.path = pathTo(tx, ty);
}

// visit: { plot, holding } from realty_market; holding is null unless the house is yours.
export function start(container, visit, appHooks, onLeave) {
  house = visit;
  room = INTERIORS[visit.plot.property_id];
  hooks = appHooks;
  let left = false;
  leave = () => { if (!left) { left = true; onLeave(); } };
  const door = { x: Math.floor(room.w / 2), y: room.h - 1 };
  me = { x: door.x, y: door.y, fromX: door.x, fromY: door.y + 1, t: 0, facing: "up", path: [] };
  held = null;
  shownUse = "unset";
  const whose = visit.holding ? (visit.holding.home ? "Your home" : "Your property") : "For sale: have a look round";
  container.innerHTML = `
    <canvas class="dungeon-canvas" tabindex="0" aria-label="Inside ${esc(visit.plot.address)}. Arrow keys or WASD to walk, E to use the bed, the stash or the door."></canvas>
    <div class="interior-title"><strong>${esc(visit.plot.address)}</strong><span>${esc(visit.plot.name)}. ${whose}</span></div>
    <div id="interiorPrompt" class="action interior-prompt" hidden></div>
    <div class="dungeon-pad"><button class="secondary" id="interiorLeave">Go outside</button></div>`;
  canvas = container.querySelector("canvas");
  sizeCanvas();
  window.addEventListener("resize", sizeCanvas);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  canvas.addEventListener("click", onClick);
  container.querySelector("#interiorLeave").onclick = () => leave();

  let last = performance.now();
  const loop = (now) => {
    const dt = (now - last) / 1000;
    last = now;
    if (me.t < 1) me.t += dt / STEP_SECONDS;
    if (me.t >= 1) { me.t = 1; nextStep(); }
    draw();
    renderUse();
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
  canvas = null;
}
