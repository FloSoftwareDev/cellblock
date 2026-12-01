// The map: the prison (A and B block, yard, hall, rooms) and the outside world south of the perimeter wall,
// as a grid of tiles, solid props, and the things you can use by walking up to them.

export const W = 50;
export const H = 44;

// Tile kinds. Walls and bars block movement; doors and floors don't.
export const T = { WALL: 0, FLOOR: 1, CELL: 2, BARS: 3, DOOR: 4, ASPHALT: 5, GRASS: 6, GYM: 7, SHOP: 8, FELT: 9, CLINIC: 10, DARK: 11, ROAD: 12 };
const SOLID_TILES = new Set([T.WALL, T.BARS]);

export const tiles = Array.from({ length: H }, () => Array(W).fill(T.WALL));
export const props = []; // { kind, x, y, w, h } in tiles; all solid
export const rooms = {}; // named rectangles: lockdown rooms, and the prison and outside regions

function fill(x, y, w, h, kind) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) tiles[j][i] = kind;
}

function room(id, x, y, w, h, kind) {
  fill(x, y, w, h, kind);
  rooms[id] = { x, y, w, h };
}

function prop(kind, x, y, w = 1, h = 1) {
  props.push({ kind, x, y, w, h });
}

// ---------- A block: four cells along the top, barred doors onto the corridor ----------

for (let c = 0; c < 4; c++) {
  const x = 1 + c * 5;
  room(`cell${c}`, x, 1, 4, 4, T.CELL);
  prop("bunk", x, 1, 1, 2);
  prop("toilet", x + 3, 1);
  prop("loose-tile", x + 3, 4);
  tiles[5][x] = T.BARS; tiles[5][x + 2] = T.BARS; tiles[5][x + 3] = T.BARS;
  tiles[5][x + 1] = T.DOOR;
}
room("corridor", 1, 6, 19, 3, T.FLOOR);
prop("tank", 16, 8, 2, 1);
prop("board", 8, 5, 4, 1);
tiles[5][8] = T.WALL; tiles[5][9] = T.WALL; tiles[5][10] = T.WALL; tiles[5][11] = T.WALL;

// ---------- yard ----------

room("yard", 21, 1, 18, 10, T.ASPHALT);
fill(21, 1, 18, 1, T.GRASS);
fill(21, 10, 18, 1, T.GRASS);
tiles[7][20] = T.DOOR; tiles[6][20] = T.DOOR;
prop("hoop", 37, 5, 1, 2);
prop("bench", 24, 8, 3, 1);
prop("bench", 31, 8, 3, 1);
prop("graffiti", 23, 0, 6, 1);
prop("pond", 22, 3, 5, 4); // the old fire-water reservoir, good for fishing

// ---------- hall ----------

room("hall", 1, 12, 38, 2, T.FLOOR);
fill(9, 9, 2, 3, T.FLOOR); // passage from the A block corridor down to the hall
fill(28, 11, 3, 1, T.DOOR); // yard gate onto the hall
prop("noticeboard", 15, 11, 3, 1);
tiles[11][15] = T.WALL; tiles[11][16] = T.WALL; tiles[11][17] = T.WALL;

// ---------- rooms off the hall ----------

room("gym", 1, 15, 8, 9, T.GYM);
prop("bench-press", 2, 17, 2, 1);
prop("weights", 6, 16, 2, 1);
prop("bag", 6, 20);
prop("bench-press", 2, 21, 2, 1);
tiles[14][4] = T.DOOR;

room("commissary", 10, 15, 8, 9, T.SHOP);
prop("counter", 11, 18, 6, 1);
prop("shelf", 10, 22, 8, 1);
tiles[14][13] = T.DOOR;

room("casino", 19, 15, 10, 9, T.FELT);
prop("card-table", 20, 17, 3, 2);
prop("card-table", 25, 17, 3, 2);
prop("slots", 20, 22, 2, 1);
prop("slots", 25, 22, 2, 1);
tiles[14][23] = T.DOOR;

room("infirmary", 30, 15, 5, 9, T.CLINIC);
prop("bed", 33, 16, 1, 2);
prop("bed", 33, 19, 1, 2);
prop("bed", 33, 22, 1, 2);
tiles[14][31] = T.DOOR;

room("solitary", 36, 15, 3, 9, T.DARK);
prop("cot", 38, 16, 1, 2);
tiles[14][37] = T.BARS;
tiles[14][36] = T.DOOR;

// ---------- B block: a corridor along the east wall with four cells ----------

room("bcorridor", 40, 1, 2, 23, T.FLOOR);
tiles[5][39] = T.DOOR; // from the yard
tiles[12][39] = T.DOOR; // from the hall
for (const y of [1, 6, 11, 16]) {
  room(`bcell${y}`, 43, y, 6, 4, T.CELL);
  for (let j = y; j < y + 4; j++) tiles[j][42] = T.BARS;
  tiles[y + 1][42] = T.DOOR;
  prop("bunk", 48, y, 1, 2);
  prop("toilet", 48, y + 3);
  prop("loose-tile", 45, y + 3);
}

rooms.prison = { x: 1, y: 1, w: 48, h: 23 };

// ---------- outside: south of the perimeter wall ----------

room("outside", 1, 26, 48, 17, T.GRASS);
fill(1, 29, 48, 2, T.ROAD);

// Buildings get walls all round and a door onto the road side.
function building(id, x, y, w, h, kind, doorX) {
  fill(x - 1, y - 1, w + 2, h + 2, T.WALL);
  fill(x, y, w, h, kind);
  rooms[id] = { x, y, w, h };
  tiles[y - 1][doorX] = T.DOOR;
}

building("diner", 3, 33, 9, 7, T.CLINIC, 7);
prop("diner-counter", 4, 35, 7, 1);
prop("booth", 4, 38, 2, 1);
prop("booth", 9, 38, 2, 1);

building("warehouse", 15, 33, 9, 7, T.FLOOR, 19);
prop("crates", 16, 36, 3, 2);
prop("crates", 21, 35, 2, 3);

building("bank", 27, 33, 8, 7, T.SHOP, 30);
prop("vault", 29, 37, 4, 2);
prop("bank-desk", 28, 34, 6, 1);

prop("lake", 38, 33, 10, 8);
prop("truck", 44, 27, 3, 1);

// What each kind of prop does when you stand next to it and press E.
// "train", "nap", "dig", "fish", "job" and "return" happen right on the map; "panel" opens a pop-up over it.
const ACTIONS = {
  "bench-press": { label: "Bench press", verb: "Train strength", kind: "train", stat: "strength" },
  weights: { label: "Weight rack", verb: "Train defense", kind: "train", stat: "defense" },
  bag: { label: "Punching bag", verb: "Train speed", kind: "train", stat: "speed" },
  board: { label: "Hustle board", verb: "Find a job", kind: "panel", panel: "crimes" },
  counter: { label: "Commissary counter", verb: "Shop", kind: "panel", panel: "commissary" },
  "card-table": { label: "Card table", verb: "Play", kind: "panel", panel: "casino" },
  slots: { label: "Slot machine", verb: "Play", kind: "panel", panel: "casino" },
  noticeboard: { label: "Notice board", verb: "Read rankings", kind: "panel", panel: "ranks" },
  graffiti: { label: "Gang wall", verb: "Gangs", kind: "panel", panel: "gangs" },
  pond: { label: "Fishing pond", verb: "Cast a line", kind: "fish" },
  tank: { label: "Fish tank", verb: "Your catch", kind: "panel", panel: "fishing" },
  bunk: { label: "Bunk", verb: "Take a nap", kind: "nap" },
  "loose-tile": { label: "Loose floor tile", verb: "Dig", kind: "dig" },
  "diner-counter": { label: "Diner", verb: "Order a meal ($60)", kind: "job", job: "diner" },
  crates: { label: "Loading dock", verb: "Work a shift", kind: "job", job: "odd_job" },
  vault: { label: "Bank vault", verb: "Rob the bank", kind: "job", job: "heist" },
  lake: { label: "Lake", verb: "Cast a line", kind: "fish" },
  truck: { label: "Delivery truck", verb: "Sneak back in", kind: "return" },
};

// Where you start: outside your A block cell; locked up; or climbing out of the tunnel's manhole.
export const SPAWN = { x: 4, y: 7 };
export const LOCKUP_SPAWN = { solitary: { x: 37, y: 20 }, infirmary: { x: 31, y: 20 } };
export const OUTSIDE_SPAWN = { x: 5, y: 27 };
export const MANHOLE = { x: 4, y: 27 };

// Patrol routes (tile waypoints, walked back and forth) for the guards inside and the police car outside.
export const PATROLS = [
  { kind: "guard", speed: 1.6, points: [[2, 7], [18, 7]] },
  { kind: "guard", speed: 1.4, points: [[40, 2], [40, 22]] },
  { kind: "cop", speed: 3, points: [[2, 30], [47, 30]] },
];

// ---------- queries ----------

const solidGrid = tiles.map((row) => row.map((t) => SOLID_TILES.has(t)));
for (const p of props) {
  for (let j = p.y; j < p.y + p.h; j++) for (let i = p.x; i < p.x + p.w; i++) solidGrid[j][i] = true;
}

function inside(r, x, y) {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

// Players are always confined to a region: the prison, the outside, or their lockdown room.
export function walkable(x, y, confinedTo) {
  if (x < 0 || y < 0 || x >= W || y >= H || solidGrid[y][x]) return false;
  return !confinedTo || inside(rooms[confinedTo], x, y);
}

// The usable prop next to (x, y), if any: touching it on a side or a corner.
export function actionAt(x, y) {
  for (const p of props) {
    const action = ACTIONS[p.kind];
    if (!action) continue;
    const dx = Math.max(p.x - x, 0, x - (p.x + p.w - 1));
    const dy = Math.max(p.y - y, 0, y - (p.y + p.h - 1));
    if (Math.max(dx, dy) === 1) return { ...action, prop: p };
  }
  return null;
}

// The closest walkable tile to (x, y), so clicking a wall or a counter walks you up to it.
export function nearestWalkable(x, y, confinedTo) {
  for (let r = 0; r <= 3; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) === r && walkable(x + dx, y + dy, confinedTo)) return { x: x + dx, y: y + dy };
      }
    }
  }
  return null;
}

// Shortest walkable route between two tiles (breadth-first search), excluding the start.
export function findPath(from, to, confinedTo) {
  if (!walkable(to.x, to.y, confinedTo)) return null;
  const key = (x, y) => y * W + x;
  const prev = new Map([[key(from.x, from.y), null]]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift();
    if (cur.x === to.x && cur.y === to.y) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!prev.has(key(nx, ny)) && walkable(nx, ny, confinedTo)) {
        prev.set(key(nx, ny), cur);
        queue.push({ x: nx, y: ny });
      }
    }
  }
  if (!prev.has(key(to.x, to.y))) return null;
  const path = [];
  for (let step = to; step && !(step.x === from.x && step.y === from.y); step = prev.get(key(step.x, step.y))) path.unshift(step);
  return path;
}

// Where a patrol is right now: everyone computes the same spot from the clock, so all players see it in sync.
export function patrolPosition(patrol, now) {
  const [a, b] = patrol.points;
  const length = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
  const t = ((now / 1000) * patrol.speed) % (length * 2);
  const forward = t <= length;
  const d = forward ? t : length * 2 - t;
  const fx = (b[0] - a[0]) / length;
  const fy = (b[1] - a[1]) / length;
  const facing = fx ? (fx > 0) === forward ? "right" : "left" : (fy > 0) === forward ? "down" : "up";
  return { x: a[0] + fx * d, y: a[1] + fy * d, facing };
}
