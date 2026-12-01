// Draws the prison and the inmates in the game's palette. Everything is plain canvas shapes.
import { T, tiles, props, W, H } from "./world.js";

export const TILE = 32;

const C = {
  wallTop: "#4f6f60", wallFace: "#2e4a3f", wallLine: "#243b32",
  floor: "#8b918b", floorLine: "#7c827c", cell: "#7d8580",
  asphalt: "#3b403d", court: "#cfcbc2", grass: "#4c6b3c", grassDark: "#41603a",
  gym: "#2c2f2d", shop: "#a9a08a", felt: "#245a3e", clinic: "#e3e1da", clinicLine: "#cfcdc6", dark: "#1f2421",
  bars: "#1a221e", door: "#6d5a45",
  orange: "#e8661f", orangeDeep: "#b84c12", concrete: "#cfcbc2", ink: "#1a221e", red: "#c2412d",
};

const FLOOR_COLOR = {
  [T.FLOOR]: C.floor, [T.CELL]: C.cell, [T.ASPHALT]: C.asphalt, [T.GRASS]: C.grass, [T.GYM]: C.gym,
  [T.SHOP]: C.shop, [T.FELT]: "#3a3530", [T.CLINIC]: C.clinic, [T.DARK]: C.dark, [T.DOOR]: C.door, [T.BARS]: C.cell,
};

function rect(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function drawTile(ctx, kind, x, y) {
  const px = x * TILE;
  const py = y * TILE;
  if (kind === T.WALL) {
    rect(ctx, px, py, TILE, TILE, C.wallFace);
    rect(ctx, px, py, TILE, 10, C.wallTop);
    // cinderblock mortar, offset every other row
    ctx.fillStyle = C.wallLine;
    ctx.fillRect(px, py + 21, TILE, 1);
    ctx.fillRect(px + (y % 2 ? 0 : 16), py + 10, 1, 11);
    ctx.fillRect(px + (y % 2 ? 16 : 0), py + 22, 1, 10);
    return;
  }
  rect(ctx, px, py, TILE, TILE, FLOOR_COLOR[kind]);
  if (kind === T.FLOOR || kind === T.CELL) {
    ctx.fillStyle = C.floorLine;
    ctx.fillRect(px, py, TILE, 1);
    ctx.fillRect(px, py, 1, TILE);
  } else if (kind === T.CLINIC) {
    ctx.fillStyle = C.clinicLine;
    ctx.fillRect(px, py + 15, TILE, 1);
    ctx.fillRect(px + 15, py, 1, TILE);
  } else if (kind === T.GRASS) {
    ctx.fillStyle = C.grassDark;
    for (let i = 0; i < 4; i++) ctx.fillRect(px + ((x * 7 + y * 3 + i * 9) % 28), py + ((x * 5 + i * 11) % 28), 2, 4);
  } else if (kind === T.GYM) {
    ctx.fillStyle = "#353936";
    ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
  } else if (kind === T.DOOR) {
    ctx.fillStyle = "#5a4a39";
    ctx.fillRect(px, py + 14, TILE, 4);
  } else if (kind === T.BARS) {
    ctx.fillStyle = C.bars;
    for (let i = 3; i < TILE; i += 7) ctx.fillRect(px + i, py - 12, 3, TILE + 12);
    ctx.fillRect(px, py + 2, TILE, 3);
  }
}

// The basketball court painted on the yard.
function drawCourt(ctx) {
  ctx.strokeStyle = C.court;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.55;
  ctx.strokeRect(29 * TILE, 2.5 * TILE, 8.5 * TILE, 5 * TILE);
  ctx.beginPath();
  ctx.arc(37.5 * TILE, 5 * TILE, 2.2 * TILE, Math.PI / 2, Math.PI * 1.5);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

const PROP = {
  bunk(ctx, x, y, w, h) {
    rect(ctx, x + 3, y + 3, w - 6, h - 6, "#55605a");
    rect(ctx, x + 5, y + 5, w - 10, h - 10, "#d8d4ca");
    rect(ctx, x + 6, y + 6, w - 12, 10, "#f1eee6");
  },
  toilet(ctx, x, y) {
    rect(ctx, x + 8, y + 6, 16, 20, "#b8c0bd");
    rect(ctx, x + 11, y + 10, 10, 12, "#8f9996");
  },
  board(ctx, x, y, w) {
    rect(ctx, x + 2, y + 6, w - 4, 22, "#8a6a45");
    for (let i = 0; i < 6; i++) rect(ctx, x + 8 + i * ((w - 20) / 6), y + 10 + (i % 2) * 6, 12, 10, i % 3 ? "#f1eee6" : "#e8b23a");
  },
  noticeboard(ctx, x, y, w) {
    rect(ctx, x + 2, y + 8, w - 4, 20, "#6b5137");
    for (let i = 0; i < 5; i++) rect(ctx, x + 8 + i * ((w - 16) / 5), y + 12, 12, 12, "#f1eee6");
  },
  graffiti(ctx, x, y, w) {
    ctx.font = `900 18px "Big Shoulders Stencil Display", Impact, sans-serif`;
    ctx.fillStyle = C.orange;
    ctx.fillText("GANG WALL", x + 12, y + 24);
  },
  hoop(ctx, x, y, w, h) {
    rect(ctx, x + 22, y + 4, 6, h - 8, "#9aa19c");
    rect(ctx, x + 4, y + h / 2 - 10, 18, 20, C.concrete);
    ctx.strokeStyle = C.orange;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x + 4, y + h / 2, 7, 0, Math.PI * 2);
    ctx.stroke();
  },
  bench(ctx, x, y, w) {
    rect(ctx, x + 2, y + 10, w - 4, 12, "#7a5c3e");
    rect(ctx, x + 2, y + 10, w - 4, 3, "#94714c");
  },
  "bench-press"(ctx, x, y, w) {
    rect(ctx, x + 6, y + 12, w - 12, 10, "#6e1f18");
    rect(ctx, x + 2, y + 6, w - 4, 3, "#b8c0bd");
    rect(ctx, x, y + 2, 6, 12, C.ink);
    rect(ctx, x + w - 6, y + 2, 6, 12, C.ink);
  },
  weights(ctx, x, y, w) {
    rect(ctx, x + 2, y + 6, w - 4, 20, "#55605a");
    for (let i = 0; i < 4; i++) rect(ctx, x + 6 + i * 13, y + 10, 8, 12, C.ink);
  },
  bag(ctx, x, y) {
    rect(ctx, x + 9, y, 14, 30, C.red);
    rect(ctx, x + 9, y, 14, 4, "#7d2a1e");
  },
  counter(ctx, x, y, w) {
    rect(ctx, x, y + 4, w, 24, "#6b5137");
    rect(ctx, x, y + 4, w, 6, "#8a6a45");
    for (let i = 0; i < 5; i++) rect(ctx, x + 10 + i * 36, y + 12, 10, 8, i % 2 ? "#e8b23a" : "#d0d8d4");
  },
  shelf(ctx, x, y, w) {
    rect(ctx, x, y + 2, w, 26, "#55463a");
    for (let i = 0; i < 14; i++) rect(ctx, x + 4 + i * 18, y + 6 + (i % 2) * 10, 12, 8, ["#c2412d", "#e8b23a", "#d0d8d4", "#4f6f60"][i % 4]);
  },
  "card-table"(ctx, x, y, w, h) {
    rect(ctx, x + 2, y + 2, w - 4, h - 4, "#5a3d27");
    rect(ctx, x + 6, y + 6, w - 12, h - 12, C.felt);
    for (let i = 0; i < 3; i++) rect(ctx, x + w / 2 - 20 + i * 14, y + h / 2 - 7, 10, 14, "#f1eee6");
  },
  slots(ctx, x, y, w) {
    rect(ctx, x + 2, y + 2, w - 4, 28, "#7d2a1e");
    for (let i = 0; i < 3; i++) rect(ctx, x + 8 + i * 17, y + 8, 12, 12, C.concrete);
  },
  bed(ctx, x, y, w, h) {
    rect(ctx, x + 2, y + 2, w - 4, h - 4, "#b8c0bd");
    rect(ctx, x + 4, y + 4, w - 8, h - 8, "#ffffff");
    rect(ctx, x + 4, y + 4, w - 8, 10, "#dfe9ef");
  },
};

// Room names stencilled on the floor, centered on these tile positions.
const ROOM_LABELS = [
  { text: "CELL BLOCK", x: 15.5, y: 8.4, color: C.ink },
  { text: "YARD", x: 26, y: 6.4, color: C.court },
  { text: "HALL", x: 6, y: 13.5, color: C.ink },
  { text: "GYM", x: 5, y: 23.3, color: C.concrete },
  { text: "COMMISSARY", x: 14, y: 16.2, color: C.ink },
  { text: "CASINO", x: 24, y: 20.8, color: C.concrete },
  { text: "INFIRMARY", x: 31.5, y: 23.3, color: C.ink, size: 14 },
  { text: "SOLITARY", x: 37.5, y: 23.3, color: C.concrete, size: 12 },
];

function drawLabels(ctx) {
  ctx.textAlign = "center";
  for (const l of ROOM_LABELS) {
    ctx.font = `900 ${l.size ?? 22}px "Big Shoulders Stencil Display", Impact, sans-serif`;
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, l.x * TILE, l.y * TILE);
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = "left";
}

// Draws the static prison once onto an offscreen canvas. Waits for the stencil font so labels use it.
export async function renderWorld() {
  await document.fonts.load(`900 22px "Big Shoulders Stencil Display"`);
  const canvas = document.createElement("canvas");
  canvas.width = W * TILE;
  canvas.height = H * TILE;
  const ctx = canvas.getContext("2d");
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) drawTile(ctx, tiles[y][x], x, y);
  drawCourt(ctx);
  for (const p of props) PROP[p.kind](ctx, p.x * TILE, p.y * TILE, p.w * TILE, p.h * TILE);
  drawLabels(ctx);
  return canvas;
}

// Text that floats up and fades, like "+1 Strength". progress runs 0 → 1.
export function drawFloat(ctx, x, y, text, color, progress) {
  ctx.font = `900 18px "Big Shoulders Stencil Display", Impact, sans-serif`;
  ctx.textAlign = "center";
  ctx.globalAlpha = 1 - progress;
  ctx.fillStyle = C.ink;
  ctx.fillText(text, x + TILE / 2 + 1, y - 20 - progress * 30 + 1);
  ctx.fillStyle = color;
  ctx.fillText(text, x + TILE / 2, y - 20 - progress * 30);
  ctx.globalAlpha = 1;
  ctx.textAlign = "left";
}

// An inmate in an orange jumpsuit, seen from above-front. `step` animates the legs.
// pose "lift" holds a barbell overhead; pose "hurt" flashes red.
export function drawInmate(ctx, x, y, { facing, step, skin, you, pose, phase = 0 }) {
  if (pose === "lift") return drawLifter(ctx, x, y, skin, you, phase);
  if (pose === "hurt") {
    drawInmate(ctx, x + (Math.sin(phase * 40) > 0 ? 2 : -2), y, { facing, step: false, skin, you });
    ctx.fillStyle = "rgba(194,65,45,.45)";
    ctx.fillRect(x + 4, y + 2, TILE - 8, TILE - 4);
    return;
  }
  drawStanding(ctx, x, y, { facing, step, skin, you });
}

// Arms up, barbell going up and down with the phase.
function drawLifter(ctx, x, y, skin, you, phase) {
  const cx = x + TILE / 2;
  const by = y + TILE - 2;
  const lift = Math.round(Math.abs(Math.sin(phase * Math.PI * 2)) * 6);
  drawStanding(ctx, x, y, { facing: "down", step: false, skin, you, armsHidden: true });
  rect(ctx, cx - 11, by - 30 - lift, 4, 12 + lift, C.orange);
  rect(ctx, cx + 7, by - 30 - lift, 4, 12 + lift, C.orange);
  rect(ctx, cx - 16, by - 33 - lift, 32, 3, "#9aa19c");
  rect(ctx, cx - 18, by - 37 - lift, 5, 11, C.ink);
  rect(ctx, cx + 13, by - 37 - lift, 5, 11, C.ink);
}

function drawStanding(ctx, x, y, { facing, step, skin, you, armsHidden }) {
  const cx = x + TILE / 2;
  const by = y + TILE - 2;
  ctx.fillStyle = "rgba(0,0,0,.28)";
  ctx.beginPath();
  ctx.ellipse(cx, by, 10, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  if (you) {
    ctx.strokeStyle = C.concrete;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, by, 13, 5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  const swing = step ? 2 : -2;
  rect(ctx, cx - 6, by - 10 + (step ? 0 : 1), 5, 9, C.orangeDeep);
  rect(ctx, cx + 1, by - 10 + (step ? 1 : 0), 5, 9, C.orangeDeep);
  rect(ctx, cx - 8, by - 22, 16, 14, C.orange);
  if (!armsHidden) {
    rect(ctx, cx - 11, by - 21 + swing, 4, 10, C.orange);
    rect(ctx, cx + 7, by - 21 - swing, 4, 10, C.orange);
  }
  rect(ctx, cx - 3, by - 20, 6, 3, C.orangeDeep);
  rect(ctx, cx - 6, by - 32, 12, 11, skin);
  rect(ctx, cx - 6, by - 33, 12, 4, C.ink);
  if (facing !== "up") {
    const eyeShift = facing === "left" ? -2 : facing === "right" ? 2 : 0;
    rect(ctx, cx - 4 + eyeShift, by - 27, 2, 2, C.ink);
    rect(ctx, cx + 2 + eyeShift, by - 27, 2, 2, C.ink);
  }
}

export function drawLabel(ctx, x, y, name, tag) {
  ctx.font = `700 12px Archivo, system-ui, sans-serif`;
  const text = tag ? `${name} [${tag}]` : name;
  const w = ctx.measureText(text).width + 10;
  const cx = x + TILE / 2;
  ctx.fillStyle = "rgba(26,34,30,.82)";
  ctx.fillRect(cx - w / 2, y - 18, w, 16);
  ctx.fillStyle = C.concrete;
  ctx.textAlign = "center";
  ctx.fillText(text, cx, y - 6);
  ctx.textAlign = "left";
}

// A speech bubble for a recent chat message.
export function drawBubble(ctx, x, y, text) {
  ctx.font = `500 13px Archivo, system-ui, sans-serif`;
  const shown = text.length > 42 ? `${text.slice(0, 40)}…` : text;
  const w = Math.min(260, ctx.measureText(shown).width + 16);
  const cx = x + TILE / 2;
  const top = y - 46;
  ctx.fillStyle = C.concrete;
  ctx.fillRect(cx - w / 2, top, w, 22);
  ctx.beginPath();
  ctx.moveTo(cx - 5, top + 22);
  ctx.lineTo(cx + 5, top + 22);
  ctx.lineTo(cx, top + 28);
  ctx.fill();
  ctx.fillStyle = C.ink;
  ctx.textAlign = "center";
  ctx.fillText(shown, cx, top + 15, w - 10);
  ctx.textAlign = "left";
}

// A stable skin tone per player, from their id.
export function skinFor(id) {
  const tones = ["#f1c9a5", "#d9a47c", "#b97d55", "#8d5a3b", "#5f3b26"];
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return tones[h % tones.length];
}
