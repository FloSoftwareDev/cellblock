// Draws the prison and the inmates in a smooth, illustrated style: rounded shapes, gradients and soft shadows.
// The static prison is rendered once at the screen's pixel density so it stays sharp on high-DPI displays.
import { T, tiles, props, W, H } from "./world.js";

export const TILE = 32;

const C = {
  ink: "#1a221e", concrete: "#cfcbc2", orange: "#e8661f", orangeDeep: "#b84c12", orangeLight: "#f58a4b", red: "#c2412d",
  wallTop: "#3f5f51", wallTopEdge: "#6f9482", wallFace: "#2c473c", wallFaceDark: "#1f342b",
};

// Colors per floor kind: [base, soft blotch].
const FLOORS = {
  [T.FLOOR]: ["#9aa09a", "#8e948e"], [T.CELL]: ["#8b938e", "#80887f"], [T.ASPHALT]: ["#464b48", "#3c413e"],
  [T.GRASS]: ["#5a7a47", "#4f6d3f"], [T.GYM]: ["#33373a", "#2d3134"], [T.SHOP]: ["#b7ae96", "#aaa189"],
  [T.FELT]: ["#43362e", "#3a2f28"], [T.CLINIC]: ["#ecebe6", "#e2e1db"], [T.DARK]: ["#262b28", "#202523"],
  [T.DOOR]: ["#8a7154", "#7a6349"], [T.BARS]: ["#8b938e", "#80887f"], [T.ROAD]: ["#3a3e3c", "#323634"],
};

// ---------- small drawing helpers ----------

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function fillRR(ctx, x, y, w, h, r, fill) {
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function vgrad(ctx, y0, y1, top, bottom) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  return g;
}

// A soft drop shadow under a prop, drawn before it.
function dropShadow(ctx, x, y, w, h, r = 6) {
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.35)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  fillRR(ctx, x, y, w, h, r, "rgba(0,0,0,.25)");
  ctx.restore();
}

// Deterministic pseudo-random numbers so textures look the same every load.
function noise(i) {
  const s = Math.sin(i * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

// ---------- floors and walls ----------

function drawFloor(ctx, kind, x, y) {
  const px = x * TILE;
  const py = y * TILE;
  const [base, speck] = FLOORS[kind];
  ctx.fillStyle = base;
  ctx.fillRect(px, py, TILE, TILE);
  // a few soft blotches in the darker shade give the floor some depth without banding
  ctx.fillStyle = speck;
  ctx.globalAlpha = 0.16;
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.arc(px + noise(y * W + x + i * 7) * TILE, py + noise(y * W + x + i * 13) * TILE, 9 + noise(x * 3 + y + i) * 10, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const seed = y * W + x;

  if (kind === T.FLOOR || kind === T.CELL || kind === T.BARS) {
    // polished concrete: faint speckles and soft seams every two tiles
    ctx.fillStyle = "rgba(255,255,255,.05)";
    for (let i = 0; i < 5; i++) ctx.fillRect(px + noise(seed + i) * TILE, py + noise(seed + i + 50) * TILE, 1.5, 1.5);
    ctx.fillStyle = "rgba(0,0,0,.07)";
    if (x % 2 === 0) ctx.fillRect(px, py, 1, TILE);
    if (y % 2 === 0) ctx.fillRect(px, py, TILE, 1);
  } else if (kind === T.ASPHALT) {
    ctx.fillStyle = "rgba(255,255,255,.06)";
    for (let i = 0; i < 9; i++) ctx.fillRect(px + noise(seed + i) * TILE, py + noise(seed + i + 70) * TILE, 1.2, 1.2);
  } else if (kind === T.GRASS) {
    ctx.strokeStyle = "rgba(30,55,25,.45)";
    ctx.lineWidth = 1.2;
    ctx.lineCap = "round";
    for (let i = 0; i < 7; i++) {
      const bx = px + noise(seed + i) * TILE;
      const by = py + 6 + noise(seed + i + 30) * (TILE - 6);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + (noise(seed + i + 9) - 0.5) * 4, by - 4 - noise(seed + i + 3) * 3);
      ctx.stroke();
    }
  } else if (kind === T.GYM) {
    fillRR(ctx, px + 1.5, py + 1.5, TILE - 3, TILE - 3, 4, "rgba(255,255,255,.035)");
  } else if (kind === T.CLINIC) {
    ctx.strokeStyle = "rgba(0,0,0,.06)";
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, TILE / 2, TILE / 2);
    ctx.strokeRect(px + TILE / 2 + 0.5, py + TILE / 2 + 0.5, TILE / 2, TILE / 2);
  } else if (kind === T.FELT) {
    ctx.fillStyle = "rgba(255,255,255,.025)";
    if ((x + y) % 2 === 0) ctx.fillRect(px, py, TILE, TILE);
  } else if (kind === T.DOOR) {
    ctx.fillStyle = "rgba(0,0,0,.18)";
    for (let i = 0; i < 4; i++) ctx.fillRect(px, py + 4 + i * 8, TILE, 1);
  }
}

function isWall(x, y) {
  return x < 0 || y < 0 || x >= W || y >= H || tiles[y][x] === T.WALL;
}

// Walls have a lighter top face and a darker front face where they meet the floor below.
function drawWall(ctx, x, y) {
  const px = x * TILE;
  const py = y * TILE;
  const front = !isWall(x, y + 1);
  const faceH = front ? 12 : 0;
  ctx.fillStyle = C.wallTop;
  ctx.fillRect(px, py, TILE, TILE - faceH);
  // a lit rim wherever the wall top meets open floor, so walls read as solid blocks
  ctx.fillStyle = C.wallTopEdge;
  if (!isWall(x, y - 1)) ctx.fillRect(px, py, TILE, 2.5);
  if (!isWall(x - 1, y)) ctx.fillRect(px, py, 2.5, TILE - faceH);
  if (!isWall(x + 1, y)) ctx.fillRect(px + TILE - 2.5, py, 2.5, TILE - faceH);
  if (front) ctx.fillRect(px, py + TILE - faceH - 2.5, TILE, 2.5);
  // faint block texture on wide wall tops
  ctx.fillStyle = "rgba(0,0,0,.08)";
  ctx.fillRect(px + (y % 2 ? 0 : 16), py + 4, 1, TILE - faceH - 8);
  if (front) {
    ctx.fillStyle = vgrad(ctx, py + TILE - faceH, py + TILE, C.wallFace, C.wallFaceDark);
    ctx.fillRect(px, py + TILE - faceH, TILE, faceH);
    // cinderblock seams on the face
    ctx.fillStyle = "rgba(0,0,0,.22)";
    ctx.fillRect(px + (x % 2 ? 0 : 16), py + TILE - faceH, 1, faceH);
    ctx.fillRect(px, py + TILE - faceH, TILE, 1);
  }
}

// Ambient occlusion: a soft dark gradient on floors along the walls above and beside them.
function drawWallShadows(ctx) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (isWall(x, y)) continue;
      const px = x * TILE;
      const py = y * TILE;
      if (isWall(x, y - 1)) {
        const g = ctx.createLinearGradient(0, py, 0, py + 14);
        g.addColorStop(0, "rgba(0,0,0,.32)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(px, py, TILE, 14);
      }
      if (isWall(x - 1, y)) {
        const g = ctx.createLinearGradient(px, 0, px + 8, 0);
        g.addColorStop(0, "rgba(0,0,0,.2)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(px, py, 8, TILE);
      }
    }
  }
}

function drawBars(ctx) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (tiles[y][x] !== T.BARS) continue;
      const px = x * TILE;
      const py = y * TILE;
      // A north-south run of bars (like B block's cell fronts) gets horizontal rods.
      const vertical = [y - 1, y + 1].some((j) => j >= 0 && j < H && (tiles[j][x] === T.BARS || tiles[j][x] === T.DOOR) && tiles[y][x - 1] !== T.WALL);
      if (vertical) {
        ctx.fillStyle = vgrad(ctx, py, py + TILE, "#3b4440", "#161c19");
        for (let i = 4; i < TILE; i += 7) fillRR(ctx, px - 2, py + i, TILE + 4, 3, 1.5, ctx.fillStyle);
        fillRR(ctx, px + 2, py, 4, TILE, 2, "#2a322e");
        fillRR(ctx, px + TILE - 6, py, 3, TILE, 1.5, "#2a322e");
        continue;
      }
      ctx.fillStyle = vgrad(ctx, py - 14, py + TILE, "#3b4440", "#161c19");
      for (let i = 4; i < TILE; i += 7) fillRR(ctx, px + i, py - 14, 3, TILE + 12, 1.5, ctx.fillStyle);
      fillRR(ctx, px, py + 1, TILE, 4, 2, "#2a322e");
      fillRR(ctx, px, py + TILE - 6, TILE, 3, 1.5, "#2a322e");
    }
  }
}

function drawCourt(ctx) {
  ctx.save();
  ctx.strokeStyle = "rgba(230,226,216,.55)";
  ctx.lineWidth = 2.5;
  ctx.lineJoin = "round";
  rr(ctx, 29 * TILE, 2.5 * TILE, 8.5 * TILE, 5 * TILE, 6);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(37.5 * TILE, 5 * TILE, 2.2 * TILE, Math.PI / 2, Math.PI * 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(29 * TILE, 5 * TILE, 1.1 * TILE, -Math.PI / 2, Math.PI / 2);
  ctx.stroke();
  ctx.restore();
}

// ---------- props ----------

const PROP = {
  bunk(ctx, x, y, w, h) {
    dropShadow(ctx, x + 3, y + 3, w - 6, h - 6, 5);
    fillRR(ctx, x + 3, y + 3, w - 6, h - 6, 5, vgrad(ctx, y, y + h, "#66726b", "#4e5953"));
    fillRR(ctx, x + 5, y + 6, w - 10, h - 11, 4, vgrad(ctx, y, y + h, "#e9e5db", "#cfcabd"));
    fillRR(ctx, x + 7, y + 8, w - 14, 10, 4, "#fbf9f4");
    ctx.fillStyle = "rgba(0,0,0,.08)";
    ctx.fillRect(x + 5, y + 24, w - 10, 2);
  },
  toilet(ctx, x, y) {
    dropShadow(ctx, x + 8, y + 5, 16, 22, 8);
    fillRR(ctx, x + 9, y + 4, 14, 8, 3, "#c9d0cd");
    rr(ctx, x + 8, y + 10, 16, 17, 8);
    ctx.fillStyle = vgrad(ctx, y + 10, y + 27, "#e3e8e6", "#b9c1be");
    ctx.fill();
    fillRR(ctx, x + 11, y + 13, 10, 10, 5, "#9eaaa6");
  },
  board(ctx, x, y, w) {
    dropShadow(ctx, x + 3, y + 6, w - 6, 22, 3);
    fillRR(ctx, x + 3, y + 6, w - 6, 22, 3, vgrad(ctx, y + 6, y + 28, "#9b7a52", "#7d603e"));
    const notes = ["#fbf8ee", "#f2c14e", "#fbf8ee", "#e88a5d", "#fbf8ee", "#cde3d4"];
    for (let i = 0; i < 6; i++) {
      const nx = x + 9 + i * ((w - 22) / 6);
      const ny = y + 9 + (i % 2) * 5;
      ctx.save();
      ctx.translate(nx + 6, ny + 6);
      ctx.rotate((noise(i + 3) - 0.5) * 0.25);
      fillRR(ctx, -6, -6, 12, 11, 1, notes[i]);
      ctx.fillStyle = C.red;
      ctx.beginPath();
      ctx.arc(0, -4, 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  noticeboard(ctx, x, y, w) {
    dropShadow(ctx, x + 3, y + 8, w - 6, 20, 3);
    fillRR(ctx, x + 3, y + 8, w - 6, 20, 3, vgrad(ctx, y + 8, y + 28, "#7f6044", "#634a33"));
    for (let i = 0; i < 5; i++) fillRR(ctx, x + 9 + i * ((w - 18) / 5), y + 12, 12, 12, 1, i === 2 ? "#f2c14e" : "#fbf8ee");
  },
  graffiti(ctx, x, y) {
    ctx.save();
    ctx.font = `900 19px "Big Shoulders Stencil Display", Impact, sans-serif`;
    ctx.shadowColor = "rgba(232,102,31,.5)";
    ctx.shadowBlur = 6;
    ctx.fillStyle = C.orange;
    ctx.fillText("GANG WALL", x + 12, y + 22);
    ctx.restore();
  },
  hoop(ctx, x, y, w, h) {
    dropShadow(ctx, x + 22, y + 6, 6, h - 10, 3);
    fillRR(ctx, x + 22, y + 4, 6, h - 8, 3, vgrad(ctx, y, y + h, "#b6bdb8", "#7f8682"));
    fillRR(ctx, x + 3, y + h / 2 - 11, 19, 22, 3, "#f3f1ec");
    ctx.strokeStyle = "rgba(0,0,0,.25)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 8.5, y + h / 2 - 5.5, 9, 11);
    ctx.strokeStyle = C.orange;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x + 1, y + h / 2, 7, 0, Math.PI * 2);
    ctx.stroke();
  },
  bench(ctx, x, y, w) {
    dropShadow(ctx, x + 3, y + 9, w - 6, 14, 4);
    fillRR(ctx, x + 3, y + 9, w - 6, 14, 4, vgrad(ctx, y + 9, y + 23, "#a27a52", "#7b5a3b"));
    ctx.fillStyle = "rgba(0,0,0,.15)";
    for (let i = 1; i < 3; i++) ctx.fillRect(x + 3, y + 9 + i * 4.5, w - 6, 1);
  },
  "bench-press"(ctx, x, y, w) {
    dropShadow(ctx, x + 6, y + 11, w - 12, 12, 5);
    fillRR(ctx, x + 6, y + 11, w - 12, 12, 5, vgrad(ctx, y + 11, y + 23, "#8a2a20", "#5e1a14"));
    fillRR(ctx, x + 1, y + 6, w - 2, 3.5, 1.75, vgrad(ctx, y + 6, y + 10, "#e1e5e3", "#9aa29e"));
    for (const px of [x, x + w - 7]) fillRR(ctx, px, y + 1, 7, 14, 3, vgrad(ctx, y, y + 15, "#3a4140", "#121615"));
  },
  weights(ctx, x, y, w) {
    dropShadow(ctx, x + 2, y + 6, w - 4, 21, 4);
    fillRR(ctx, x + 2, y + 6, w - 4, 21, 4, vgrad(ctx, y + 6, y + 27, "#69756f", "#4b5550"));
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = vgrad(ctx, y + 9, y + 24, "#3a4140", "#0f1312");
      ctx.beginPath();
      ctx.arc(x + 11 + i * 13.5, y + 16.5, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#8a938f";
      ctx.beginPath();
      ctx.arc(x + 11 + i * 13.5, y + 16.5, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  bag(ctx, x, y) {
    ctx.strokeStyle = "#6c7470";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 16, y - 6);
    ctx.lineTo(x + 16, y + 2);
    ctx.stroke();
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.4)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 5;
    fillRR(ctx, x + 8, y + 1, 16, 29, 7, vgrad(ctx, y, y + 30, "#d6533b", "#8d2b1d"));
    ctx.restore();
    fillRR(ctx, x + 8, y + 9, 16, 3, 1, "rgba(0,0,0,.25)");
    fillRR(ctx, x + 10, y + 3, 4, 20, 2, "rgba(255,255,255,.14)");
  },
  counter(ctx, x, y, w) {
    dropShadow(ctx, x, y + 4, w, 24, 4);
    fillRR(ctx, x, y + 4, w, 24, 4, vgrad(ctx, y + 4, y + 28, "#8a6a47", "#5f4730"));
    fillRR(ctx, x, y + 4, w, 7, 4, vgrad(ctx, y + 4, y + 11, "#b08b60", "#94734e"));
    const goods = ["#e2e8e5", "#f2c14e", "#e2e8e5", "#d6533b", "#e2e8e5"];
    for (let i = 0; i < 5; i++) fillRR(ctx, x + 12 + i * 36, y + 13, 12, 9, 2, goods[i]);
  },
  shelf(ctx, x, y, w) {
    dropShadow(ctx, x, y + 2, w, 26, 3);
    fillRR(ctx, x, y + 2, w, 26, 3, vgrad(ctx, y + 2, y + 28, "#6b5847", "#4a3c30"));
    const goods = ["#d6533b", "#f2c14e", "#e2e8e5", "#5d7f6e"];
    for (let i = 0; i < 14; i++) fillRR(ctx, x + 5 + i * 18, y + 6 + (i % 2) * 10, 12, 8, 2, goods[i % 4]);
  },
  "card-table"(ctx, x, y, w, h) {
    dropShadow(ctx, x + 2, y + 2, w - 4, h - 4, 14);
    fillRR(ctx, x + 2, y + 2, w - 4, h - 4, 14, vgrad(ctx, y, y + h, "#7a5536", "#553a24"));
    const felt = ctx.createRadialGradient(x + w / 2, y + h / 2, 4, x + w / 2, y + h / 2, w / 2);
    felt.addColorStop(0, "#2f7a52");
    felt.addColorStop(1, "#1d4f35");
    fillRR(ctx, x + 7, y + 7, w - 14, h - 14, 10, felt);
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.translate(x + w / 2 - 14 + i * 14, y + h / 2);
      ctx.rotate((i - 1) * 0.18);
      fillRR(ctx, -5, -7, 10, 14, 1.5, "#fbf9f4");
      ctx.fillStyle = i === 1 ? C.red : C.ink;
      ctx.beginPath();
      ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  slots(ctx, x, y, w) {
    dropShadow(ctx, x + 3, y + 2, w - 6, 28, 5);
    fillRR(ctx, x + 3, y + 2, w - 6, 28, 5, vgrad(ctx, y + 2, y + 30, "#b5402c", "#6e2016"));
    fillRR(ctx, x + 6, y + 6, w - 12, 15, 3, "#1a1412");
    for (let i = 0; i < 3; i++) fillRR(ctx, x + 9 + i * 17, y + 8, 12, 11, 2, vgrad(ctx, y + 8, y + 19, "#fbf9f4", "#d6d2c8"));
    fillRR(ctx, x + 8, y + 23, w - 16, 3, 1.5, "#f2c14e");
  },
  pond(ctx, x, y, w, h) {
    // stone rim
    dropShadow(ctx, x - 2, y - 2, w + 4, h + 4, 18);
    fillRR(ctx, x - 3, y - 3, w + 6, h + 6, 20, vgrad(ctx, y - 3, y + h + 3, "#9aa29b", "#6f7771"));
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      ctx.fillStyle = i % 2 ? "rgba(0,0,0,.12)" : "rgba(255,255,255,.08)";
      ctx.beginPath();
      ctx.ellipse(x + w / 2 + Math.cos(a) * (w / 2 + 0.5), y + h / 2 + Math.sin(a) * (h / 2 + 0.5), 5, 3.5, a, 0, Math.PI * 2);
      ctx.fill();
    }
    // deep water fading to the shallows
    const water = ctx.createRadialGradient(x + w / 2, y + h / 2, 4, x + w / 2, y + h / 2, Math.max(w, h) / 1.6);
    water.addColorStop(0, "#1d4f5c");
    water.addColorStop(0.7, "#2f6f7a");
    water.addColorStop(1, "#4b8a89");
    fillRR(ctx, x + 3, y + 3, w - 6, h - 6, 16, water);
    // ripples and lily pads
    ctx.strokeStyle = "rgba(220,240,240,.28)";
    ctx.lineWidth = 1.2;
    for (const [rx, ry, rw] of [[0.3, 0.35, 18], [0.65, 0.6, 24], [0.45, 0.78, 12]]) {
      ctx.beginPath();
      ctx.ellipse(x + w * rx, y + h * ry, rw, rw * 0.35, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const [lx, ly] of [[0.18, 0.7], [0.8, 0.25], [0.72, 0.82]]) {
      ctx.fillStyle = "#4f7a3c";
      ctx.beginPath();
      ctx.arc(x + w * lx, y + h * ly, 6, 0.4, Math.PI * 2);
      ctx.lineTo(x + w * lx, y + h * ly);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(255,255,255,.18)";
    fillRR(ctx, x + 10, y + 8, w * 0.35, 3, 1.5, ctx.fillStyle);
  },
  tank(ctx, x, y, w) {
    dropShadow(ctx, x + 2, y + 4, w - 4, 26, 4);
    fillRR(ctx, x + 2, y + 22, w - 4, 8, 2, "#3b3029");
    const glass = ctx.createLinearGradient(0, y + 2, 0, y + 23);
    glass.addColorStop(0, "#7fc4cf");
    glass.addColorStop(1, "#2c7a8a");
    fillRR(ctx, x + 3, y + 2, w - 6, 21, 3, glass);
    ctx.fillStyle = "#c9b98f";
    ctx.fillRect(x + 4, y + 19, w - 8, 3);
    for (const [fx, fy, col, dir] of [[0.3, 0.45, "#f2a33a", 1], [0.65, 0.3, "#e8661f", -1], [0.55, 0.62, "#f3f1ec", 1]]) {
      const cx = x + w * fx;
      const cy = y + 2 + 21 * fy;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 4, 2.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - 4 * dir, cy);
      ctx.lineTo(cx - 7 * dir, cy - 2.5);
      ctx.lineTo(cx - 7 * dir, cy + 2.5);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(255,255,255,.35)";
    ctx.fillRect(x + 6, y + 4, 2, 14);
    fillRR(ctx, x + 2, y + 1, w - 4, 3, 1.5, "#2a2420");
  },
  cot(ctx, x, y, w, h) {
    PROP.bunk(ctx, x, y, w, h);
  },
  "loose-tile"(ctx, x, y) {
    fillRR(ctx, x + 4, y + 5, 24, 22, 2, "rgba(0,0,0,.18)");
    ctx.save();
    ctx.translate(x + 16, y + 16);
    ctx.rotate(0.12);
    fillRR(ctx, -11, -10, 22, 20, 2, vgrad(ctx, -10, 10, "#9aa29c", "#7d847f"));
    ctx.strokeStyle = "rgba(0,0,0,.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-8, -6); ctx.lineTo(-1, 0); ctx.lineTo(-4, 7);
    ctx.moveTo(-1, 0); ctx.lineTo(7, -3);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = "rgba(20,16,12,.55)";
    ctx.fillRect(x + 5, y + 25, 22, 3);
  },
  "diner-counter"(ctx, x, y, w) {
    dropShadow(ctx, x, y + 4, w, 22, 6);
    fillRR(ctx, x, y + 4, w, 22, 6, vgrad(ctx, y + 4, y + 26, "#c94b3a", "#8f2c20"));
    fillRR(ctx, x, y + 4, w, 7, 6, "#e9e5db");
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = "#3a3330";
      ctx.beginPath();
      ctx.arc(x + 18 + i * ((w - 36) / 4), y + 31, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    fillRR(ctx, x + 12, y + 6, 14, 4, 2, "#f2c14e");
    fillRR(ctx, x + w - 34, y + 6, 18, 4, 2, "#a8d5c2");
  },
  booth(ctx, x, y, w) {
    dropShadow(ctx, x + 2, y + 4, w - 4, 24, 6);
    fillRR(ctx, x + 2, y + 4, w - 4, 24, 6, vgrad(ctx, y + 4, y + 28, "#b5302a", "#7d1f19"));
    fillRR(ctx, x + 10, y + 10, w - 20, 12, 3, "#e9e5db");
  },
  crates(ctx, x, y, w, h) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const cx = x + i * TILE + 2;
        const cy = y + j * TILE + 2;
        dropShadow(ctx, cx, cy, TILE - 4, TILE - 4, 3);
        fillRR(ctx, cx, cy, TILE - 4, TILE - 4, 3, vgrad(ctx, cy, cy + TILE, "#b48a57", "#86643c"));
        ctx.strokeStyle = "rgba(60,40,20,.55)";
        ctx.lineWidth = 2;
        ctx.strokeRect(cx + 3, cy + 3, TILE - 10, TILE - 10);
        ctx.beginPath();
        ctx.moveTo(cx + 3, cy + 3);
        ctx.lineTo(cx + TILE - 7, cy + TILE - 7);
        ctx.stroke();
      }
    }
  },
  vault(ctx, x, y, w, h) {
    dropShadow(ctx, x + 2, y + 2, w - 4, h - 4, 8);
    fillRR(ctx, x + 2, y + 2, w - 4, h - 4, 8, vgrad(ctx, y, y + h, "#9aa29e", "#5e6662"));
    const cx = x + w / 2;
    const cy = y + h / 2;
    ctx.fillStyle = vgrad(ctx, cy - 20, cy + 20, "#c7ccc9", "#7a827e");
    ctx.beginPath();
    ctx.arc(cx, cy, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#3a403d";
    ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.3;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * 14, cy + Math.sin(a) * 14);
      ctx.stroke();
    }
    ctx.fillStyle = "#f2c14e";
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  },
  "bank-desk"(ctx, x, y, w) {
    dropShadow(ctx, x, y + 6, w, 18, 4);
    fillRR(ctx, x, y + 6, w, 18, 4, vgrad(ctx, y + 6, y + 24, "#5b4636", "#3e2f24"));
    for (let i = 0; i < 3; i++) fillRR(ctx, x + 16 + i * ((w - 40) / 2), y + 10, 10, 7, 1, "#a8d5c2");
  },
  lake(ctx, x, y, w, h) {
    // a soft muddy shore, then water deepening toward the middle, and a little wooden dock
    fillRR(ctx, x - 4, y - 4, w + 8, h + 8, 40, "#8a7a55");
    const water = ctx.createRadialGradient(x + w / 2, y + h / 2, 10, x + w / 2, y + h / 2, Math.max(w, h) / 1.7);
    water.addColorStop(0, "#174552");
    water.addColorStop(0.65, "#2a6773");
    water.addColorStop(1, "#4f8f8a");
    fillRR(ctx, x + 2, y + 2, w - 4, h - 4, 36, water);
    ctx.strokeStyle = "rgba(220,240,240,.25)";
    ctx.lineWidth = 1.4;
    for (const [rx, ry, rw] of [[0.3, 0.3, 30], [0.6, 0.55, 44], [0.4, 0.75, 22], [0.75, 0.3, 18]]) {
      ctx.beginPath();
      ctx.ellipse(x + w * rx, y + h * ry, rw, rw * 0.35, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    fillRR(ctx, x - 6, y + h * 0.42, 70, 14, 2, vgrad(ctx, y + h * 0.42, y + h * 0.42 + 14, "#a27a52", "#7b5a3b"));
    ctx.fillStyle = "rgba(0,0,0,.2)";
    for (let i = 1; i < 6; i++) ctx.fillRect(x - 6 + i * 11.5, y + h * 0.42, 1, 14);
  },
  truck(ctx, x, y, w, h) {
    dropShadow(ctx, x, y + 2, w, h + 2, 6);
    fillRR(ctx, x, y + 2, w - 26, h + 2, 4, vgrad(ctx, y, y + h, "#e9e5db", "#bcb7aa"));
    fillRR(ctx, x + w - 28, y + 6, 28, h - 6, 6, vgrad(ctx, y, y + h, "#3f7fbf", "#2b5c8f"));
    fillRR(ctx, x + w - 12, y + 9, 8, h - 14, 2, "#a8d5ef");
    ctx.font = "800 11px Archivo, system-ui, sans-serif";
    ctx.fillStyle = "#3f7fbf";
    ctx.fillText("PRISON SUPPLY", x + 8, y + h / 2 + 6);
  },
  bed(ctx, x, y, w, h) {
    dropShadow(ctx, x + 2, y + 2, w - 4, h - 4, 5);
    fillRR(ctx, x + 2, y + 2, w - 4, h - 4, 5, vgrad(ctx, y, y + h, "#c3cbc7", "#9ea7a3"));
    fillRR(ctx, x + 4, y + 5, w - 8, h - 9, 4, vgrad(ctx, y, y + h, "#ffffff", "#e6ecef"));
    fillRR(ctx, x + 6, y + 7, w - 12, 9, 4, "#dbe7ee");
    fillRR(ctx, x + 4, y + 26, w - 8, h - 31, 3, "#9fbdd0");
  },
};

// Warm pools of light from ceiling lamps, added on top of the finished floor.
const LAMPS = [
  [5, 7], [14, 7], [10, 13], [22, 13], [34, 13], [4, 18], [4, 22], [14, 20], [23, 18], [23, 22], [32, 19], [37, 19],
  [41, 4], [41, 12], [41, 20], [46, 3], [46, 8], [46, 13], [46, 18], [7, 36], [19, 36], [31, 36],
];

function drawLights(ctx) {
  ctx.save();
  ctx.globalCompositeOperation = "soft-light";
  for (const [lx, ly] of LAMPS) {
    const g = ctx.createRadialGradient(lx * TILE, ly * TILE, 0, lx * TILE, ly * TILE, 5 * TILE);
    g.addColorStop(0, "rgba(255,236,200,.55)");
    g.addColorStop(1, "rgba(255,236,200,0)");
    ctx.fillStyle = g;
    ctx.fillRect((lx - 5) * TILE, (ly - 5) * TILE, 10 * TILE, 10 * TILE);
  }
  ctx.restore();
}

// Room names stencilled on the floor, centered on these tile positions.
const ROOM_LABELS = [
  { text: "CELL BLOCK", x: 15.5, y: 8.4, color: C.ink },
  { text: "YARD", x: 26, y: 6.4, color: C.concrete },
  { text: "HALL", x: 6, y: 13.5, color: C.ink },
  { text: "GYM", x: 5, y: 23.3, color: C.concrete },
  { text: "COMMISSARY", x: 14, y: 16.2, color: C.ink },
  { text: "CASINO", x: 24, y: 20.8, color: C.concrete },
  { text: "INFIRMARY", x: 31.5, y: 23.3, color: C.ink, size: 14 },
  { text: "SOLITARY", x: 37.5, y: 23.3, color: C.concrete, size: 12 },
  { text: "B", x: 41, y: 23.2, color: C.ink, size: 22 },
  { text: "DINER", x: 7.5, y: 37.4, color: C.ink, size: 18 },
  { text: "WAREHOUSE", x: 19.5, y: 39.6, color: C.concrete, size: 16 },
  { text: "BANK", x: 31, y: 36.3, color: C.ink, size: 18 },
  { text: "LAKE", x: 43, y: 42.4, color: C.concrete, size: 18 },
];

function drawLabels(ctx) {
  ctx.save();
  ctx.textAlign = "center";
  for (const l of ROOM_LABELS) {
    ctx.font = `900 ${l.size ?? 22}px "Big Shoulders Stencil Display", Impact, sans-serif`;
    ctx.globalAlpha = 0.38;
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, l.x * TILE, l.y * TILE);
  }
  ctx.restore();
}

// The outside: lane markings on the road, a chain-link fence along the perimeter wall, and the tunnel's manhole.
function drawOutside(ctx) {
  ctx.save();
  ctx.fillStyle = "rgba(240,220,120,.8)";
  for (let x = 1; x < W - 1; x += 1.5) ctx.fillRect(x * TILE, 30 * TILE - 1.5, TILE * 0.7, 3);
  ctx.fillStyle = "rgba(230,226,216,.5)";
  ctx.fillRect(TILE, 29 * TILE + 2, (W - 2) * TILE, 2);
  ctx.fillRect(TILE, 31 * TILE - 4, (W - 2) * TILE, 2);
  // fence: posts and diagonal mesh just below the wall
  ctx.strokeStyle = "rgba(200,205,200,.45)";
  ctx.lineWidth = 1;
  const top = 26 * TILE + 3;
  for (let x = TILE; x < (W - 1) * TILE; x += 8) {
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x + 8, top + 10);
    ctx.moveTo(x + 8, top);
    ctx.lineTo(x, top + 10);
    ctx.stroke();
  }
  ctx.fillStyle = "#6b736e";
  for (let x = TILE; x < (W - 1) * TILE; x += TILE * 2) fillRR(ctx, x, top - 3, 3, 16, 1.5, "#6b736e");
  // manhole the tunnel comes up through
  const mx = 4 * TILE + TILE / 2;
  const my = 27 * TILE + TILE / 2;
  ctx.fillStyle = vgrad(ctx, my - 12, my + 12, "#4a4f4c", "#2c302e");
  ctx.beginPath();
  ctx.arc(mx, my, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.12)";
  for (let i = -8; i <= 8; i += 4) {
    ctx.beginPath();
    ctx.moveTo(mx - 9, my + i);
    ctx.lineTo(mx + 9, my + i);
    ctx.stroke();
  }
  ctx.restore();
}

// Renders the static prison once, at `scale` device pixels per CSS pixel.
export async function renderWorld(scale) {
  await document.fonts.load(`900 22px "Big Shoulders Stencil Display"`);
  const canvas = document.createElement("canvas");
  canvas.width = W * TILE * scale;
  canvas.height = H * TILE * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!isWall(x, y)) drawFloor(ctx, tiles[y][x], x, y);
  drawCourt(ctx);
  drawOutside(ctx);
  drawLabels(ctx);
  drawWallShadows(ctx);
  for (const p of props) if (p.kind !== "graffiti") PROP[p.kind](ctx, p.x * TILE, p.y * TILE, p.w * TILE, p.h * TILE);
  drawLights(ctx);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isWall(x, y)) drawWall(ctx, x, y);
  drawBars(ctx);
  for (const p of props) if (p.kind === "graffiti") PROP.graffiti(ctx, p.x * TILE, p.y * TILE);
  return canvas;
}

// A soft vignette for a view of w x h device pixels, rendered once and stamped on every frame.
export function renderVignette(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
  g.addColorStop(0, "rgba(10,16,13,0)");
  g.addColorStop(1, "rgba(10,16,13,.45)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  return canvas;
}

// ---------- inmates ----------

// Text that floats up and fades, like "+1 Strength". progress runs 0 → 1.
export function drawFloat(ctx, x, y, text, color, progress) {
  ctx.save();
  ctx.font = `900 20px "Big Shoulders Stencil Display", Impact, sans-serif`;
  ctx.textAlign = "center";
  ctx.globalAlpha = 1 - progress * progress;
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(26,34,30,.85)";
  const ty = y - 22 - progress * 32;
  ctx.strokeText(text, x + TILE / 2, ty);
  ctx.fillStyle = color;
  ctx.fillText(text, x + TILE / 2, ty);
  ctx.restore();
}

function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v + amount)));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

// An inmate in an orange jumpsuit, seen from above-front.
// pose "lift" holds a barbell overhead; pose "hurt" shakes and flashes red. `step` swings the legs.
export function drawInmate(ctx, x, y, { facing, step, skin, you, pose, phase = 0, suit = C.orange }) {
  if (pose === "hurt") {
    drawBody(ctx, x + Math.sin(phase * 60) * 2.5, y, { facing, step: false, skin, you, hurt: true, suit });
    return;
  }
  drawBody(ctx, x, y, { facing, step, skin, you, suit, lift: pose === "lift" ? Math.abs(Math.sin(phase * Math.PI * 2)) : null });
  if (pose === "fish") drawRod(ctx, x, y, facing, phase);
}

// A rod held out in front, with the line dropping to a bobbing float.
function drawRod(ctx, x, y, facing, phase) {
  const dir = facing === "left" ? -1 : 1;
  const hand = { x: x + TILE / 2 + 9 * dir, y: y + TILE - 14 };
  const tip = { x: hand.x + 22 * dir, y: hand.y - 22 };
  const bob = Math.sin(phase * Math.PI * 4) * 1.5;
  const float = { x: tip.x + 8 * dir, y: hand.y + 6 + bob };
  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = "#6b4a2b";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(hand.x, hand.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  ctx.strokeStyle = "rgba(240,240,235,.75)";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.quadraticCurveTo(tip.x + 6 * dir, (tip.y + float.y) / 2, float.x, float.y);
  ctx.stroke();
  ctx.fillStyle = C.red;
  ctx.beginPath();
  ctx.arc(float.x, float.y, 2.6, Math.PI, 0);
  ctx.fill();
  ctx.fillStyle = "#f3f1ec";
  ctx.beginPath();
  ctx.arc(float.x, float.y, 2.6, 0, Math.PI);
  ctx.fill();
  ctx.strokeStyle = "rgba(220,240,240,.5)";
  ctx.beginPath();
  ctx.ellipse(float.x, float.y + 2.5, 5 + bob, 1.6, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawBody(ctx, x, y, { facing, step, skin, you, lift, hurt, suit: baseSuit }) {
  const cx = x + TILE / 2;
  const feet = y + TILE - 3;

  // ground shadow (a soft radial fade, much cheaper than a blur filter) and your selection ring
  ctx.save();
  ctx.translate(cx, feet + 1);
  ctx.scale(1, 0.36);
  const shadow = ctx.createRadialGradient(0, 0, 2, 0, 0, 12);
  shadow.addColorStop(0, "rgba(0,0,0,.38)");
  shadow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (you) {
    ctx.strokeStyle = "rgba(232,226,214,.9)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(cx, feet + 1, 13, 5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const outline = "rgba(26,34,30,.55)";
  const suit = hurt ? "#e0553a" : baseSuit;
  const swing = step ? 1.5 : -1.5;

  // legs and shoes
  for (const [lx, off] of [[cx - 5.5, step ? -1 : 0], [cx + 0.5, step ? 0 : -1]]) {
    fillRR(ctx, lx, feet - 11 + off, 5, 10, 2.5, shade(suit, -45));
    fillRR(ctx, lx - 0.5, feet - 3 + off, 6, 3.5, 1.75, "#2b2622");
  }

  // torso
  rr(ctx, cx - 8.5, feet - 23, 17, 15, 6);
  ctx.fillStyle = vgrad(ctx, feet - 23, feet - 8, shade(suit, 18), suit);
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1;
  ctx.stroke();
  // collar V and chest number patch
  ctx.fillStyle = shade(suit, -35);
  ctx.beginPath();
  ctx.moveTo(cx - 3, feet - 23);
  ctx.lineTo(cx, feet - 19);
  ctx.lineTo(cx + 3, feet - 23);
  ctx.fill();
  fillRR(ctx, cx + 1.5, feet - 17, 5, 3, 1, "rgba(255,255,255,.55)");

  // arms
  if (lift == null) {
    for (const [ax, dir] of [[cx - 11.5, 1], [cx + 7.5, -1]]) {
      rr(ctx, ax, feet - 22 + swing * dir, 4, 11, 2);
      ctx.fillStyle = shade(suit, 6);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ax + 2, feet - 10.5 + swing * dir, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = skin;
      ctx.fill();
    }
  } else {
    // arms up holding a barbell that rises and falls
    const up = lift * 6;
    for (const ax of [cx - 11.5, cx + 7.5]) {
      rr(ctx, ax, feet - 33 - up, 4, 13 + up, 2);
      ctx.fillStyle = shade(suit, 6);
      ctx.fill();
    }
    fillRR(ctx, cx - 17, feet - 35.5 - up, 34, 3, 1.5, vgrad(ctx, feet - 36 - up, feet - 32 - up, "#e1e5e3", "#8f9894"));
    for (const px of [cx - 20, cx + 14]) fillRR(ctx, px, feet - 40 - up, 6, 12, 2.5, "#151a18");
  }

  // head, hair and face
  const hy = feet - 30;
  ctx.beginPath();
  ctx.arc(cx, hy, 7, 0, Math.PI * 2);
  ctx.fillStyle = skin;
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.beginPath();
  if (facing === "up") ctx.arc(cx, hy, 7, 0, Math.PI * 2);
  else ctx.arc(cx, hy - 1, 7, Math.PI * 1.08, Math.PI * 1.92);
  ctx.fillStyle = "#2a211b";
  ctx.fill();
  if (facing !== "up") {
    const ex = facing === "left" ? -2 : facing === "right" ? 2 : 0;
    ctx.fillStyle = "#1a1512";
    for (const dx of facing === "left" || facing === "right" ? [ex] : [-2.6, 2.6]) {
      ctx.beginPath();
      ctx.arc(cx + dx + (facing === "left" ? -1.5 : facing === "right" ? 1.5 : 0), hy + 1, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (hurt) {
    ctx.fillStyle = "rgba(194,65,45,.35)";
    ctx.beginPath();
    ctx.arc(cx, feet - 18, 14, 0, Math.PI * 2);
    ctx.fill();
  }
}

// A name tag above an inmate, as a rounded pill.
export function drawLabel(ctx, x, y, name, tag) {
  ctx.save();
  ctx.font = `700 12px Archivo, system-ui, sans-serif`;
  const text = tag ? `${name}  ${tag}` : name;
  const w = ctx.measureText(text).width + 14;
  const cx = x + TILE / 2;
  fillRR(ctx, cx - w / 2, y - 22, w, 17, 8.5, "rgba(20,27,24,.82)");
  ctx.textAlign = "center";
  ctx.fillStyle = C.concrete;
  if (tag) {
    const nameW = ctx.measureText(`${name}  `).width;
    ctx.textAlign = "left";
    ctx.fillText(name, cx - w / 2 + 7, y - 9.5);
    ctx.fillStyle = C.orangeLight;
    ctx.fillText(tag, cx - w / 2 + 7 + nameW, y - 9.5);
  } else {
    ctx.fillText(text, cx, y - 9.5);
  }
  ctx.restore();
}

// A speech bubble for a recent chat message.
export function drawBubble(ctx, x, y, text) {
  ctx.save();
  ctx.font = `500 13px Archivo, system-ui, sans-serif`;
  const shown = text.length > 42 ? `${text.slice(0, 40)}…` : text;
  const w = Math.min(260, ctx.measureText(shown).width + 20);
  const cx = x + TILE / 2;
  const top = y - 52;
  ctx.shadowColor = "rgba(0,0,0,.3)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = "#f3f1ec";
  rr(ctx, cx - w / 2, top, w, 24, 12);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - 6, top + 22);
  ctx.lineTo(cx + 6, top + 22);
  ctx.lineTo(cx, top + 29);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.fillStyle = C.ink;
  ctx.textAlign = "center";
  ctx.fillText(shown, cx, top + 16.5, w - 12);
  ctx.restore();
}

// A guard in a navy uniform and cap, swinging a flashlight beam ahead of him.
export function drawGuard(ctx, x, y, facing, phase) {
  const cx = x + TILE / 2;
  const feet = y + TILE - 3;
  const dir = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[facing];
  // flashlight cone
  ctx.save();
  const beam = ctx.createRadialGradient(cx, feet - 14, 4, cx + dir[0] * 60, feet - 14 + dir[1] * 60, 70);
  beam.addColorStop(0, "rgba(255,244,200,.38)");
  beam.addColorStop(1, "rgba(255,244,200,0)");
  ctx.fillStyle = beam;
  ctx.beginPath();
  const a = Math.atan2(dir[1], dir[0]) + Math.sin(phase * Math.PI * 2) * 0.12;
  ctx.moveTo(cx, feet - 14);
  ctx.arc(cx, feet - 14, 110, a - 0.38, a + 0.38);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  drawBody(ctx, x, y, { facing, step: Math.floor(phase * 4) % 2 === 0, skin: "#d9a47c", you: false, suit: "#2c3e5c" });
  // cap with a badge
  fillRR(ctx, cx - 8, feet - 39, 16, 6, 3, "#1c2a40");
  fillRR(ctx, cx - 9, feet - 34.5, 18, 2.5, 1.2, "#162133");
  ctx.fillStyle = "#f2c14e";
  ctx.beginPath();
  ctx.arc(cx, feet - 36, 1.6, 0, Math.PI * 2);
  ctx.fill();
}

// A police cruiser seen from above, light bar flashing.
export function drawCop(ctx, x, y, facing, phase) {
  ctx.save();
  ctx.translate(x + TILE / 2, y + TILE / 2);
  if (facing === "left") ctx.scale(-1, 1);
  dropShadow(ctx, -30, -14, 60, 28, 8);
  fillRR(ctx, -30, -14, 60, 28, 8, vgrad(ctx, -14, 14, "#f3f1ec", "#c9c5bb"));
  fillRR(ctx, -12, -14, 24, 28, 2, "#1a1c1b");
  fillRR(ctx, 6, -11, 14, 22, 4, "#5f8fae");
  fillRR(ctx, -24, -11, 10, 22, 4, "#5f8fae");
  const on = Math.floor(phase * 6) % 2 === 0;
  fillRR(ctx, -4, -12, 8, 11, 2, on ? "#e8402a" : "#5a1d16");
  fillRR(ctx, -4, 1, 8, 11, 2, on ? "#3a5de0" : "#1b2856");
  ctx.restore();
}

// Jumpsuit color per gang tag, so crews are easy to spot. No gang: the classic orange.
const GANG_SUITS = ["#3f7fbf", "#6a8f3a", "#8a4fb0", "#c9a227", "#2f8f8a", "#b0465f", "#5a6470", "#d07a2a"];
export function suitFor(tag) {
  if (!tag) return C.orange;
  let h = 0;
  for (const ch of tag) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return GANG_SUITS[h % GANG_SUITS.length];
}

// A stable skin tone per player, from their id.
export function skinFor(id) {
  const tones = ["#f1c9a5", "#d9a47c", "#b97d55", "#8d5a3b", "#5f3b26"];
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return tones[h % tones.length];
}
