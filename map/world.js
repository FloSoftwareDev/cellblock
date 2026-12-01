// The prison layout: a grid of tiles, solid props, and the things you can use by walking up to them.

export const W = 40;
export const H = 26;

// Tile kinds. Walls and bars block movement; doors and floors don't.
export const T = { WALL: 0, FLOOR: 1, CELL: 2, BARS: 3, DOOR: 4, ASPHALT: 5, GRASS: 6, GYM: 7, SHOP: 8, FELT: 9, CLINIC: 10, DARK: 11 };
const SOLID_TILES = new Set([T.WALL, T.BARS]);

export const tiles = Array.from({ length: H }, () => Array(W).fill(T.WALL));
export const props = []; // { kind, x, y, w, h } in tiles; all solid
export const rooms = {}; // interior rectangles, for lockdown confinement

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


// ---------- layout ----------

// Cell block: four cells along the top, barred doors onto the corridor.
for (let c = 0; c < 4; c++) {
  const x = 1 + c * 5;
  room(`cell${c}`, x, 1, 4, 4, T.CELL);
  prop("bunk", x, 1, 1, 2);
  prop("toilet", x + 3, 1);
  tiles[5][x] = T.BARS; tiles[5][x + 2] = T.BARS; tiles[5][x + 3] = T.BARS;
  tiles[5][x + 1] = T.DOOR;
}
room("corridor", 1, 6, 19, 3, T.FLOOR);
prop("tank", 16, 8, 2, 1);
prop("board", 8, 5, 4, 1);
tiles[5][8] = T.WALL; tiles[5][9] = T.WALL; tiles[5][10] = T.WALL; tiles[5][11] = T.WALL;

// Yard: open asphalt with a court, grass edges and the gang wall.
room("yard", 21, 1, 18, 10, T.ASPHALT);
fill(21, 1, 18, 1, T.GRASS);
fill(21, 10, 18, 1, T.GRASS);
tiles[7][20] = T.DOOR; tiles[6][20] = T.DOOR;
prop("hoop", 37, 5, 1, 2);
prop("bench", 24, 8, 3, 1);
prop("bench", 31, 8, 3, 1);
prop("graffiti", 23, 0, 6, 1);
prop("pond", 22, 3, 5, 4); // the old fire-water reservoir, good for fishing

// Hallway linking everything.
room("hall", 1, 12, 38, 2, T.FLOOR);
fill(9, 9, 2, 3, T.FLOOR); // passage from the cell block corridor down to the hall
fill(28, 11, 3, 1, T.DOOR); // yard gate onto the hall
prop("noticeboard", 15, 11, 3, 1);
tiles[11][15] = T.WALL; tiles[11][16] = T.WALL; tiles[11][17] = T.WALL;

// Bottom row of rooms, each with a door onto the hall.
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
prop("bunk", 38, 16, 1, 2);
tiles[14][37] = T.BARS;
tiles[14][36] = T.DOOR;

// What each kind of prop does when you stand next to it and press E.
// "train" happens right on the map; "panel" opens a pop-up over the map.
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
};

// Spawn in the corridor outside your cell.
export const SPAWN = { x: 4, y: 7 };
export const LOCKUP_SPAWN = { solitary: { x: 37, y: 20 }, infirmary: { x: 31, y: 20 } };

// ---------- queries ----------

const solidGrid = tiles.map((row) => row.map((t) => SOLID_TILES.has(t)));
for (const p of props) {
  for (let j = p.y; j < p.y + p.h; j++) for (let i = p.x; i < p.x + p.w; i++) solidGrid[j][i] = true;
}

function inside(r, x, y) {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

// Locked-up players can only walk inside their room.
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
