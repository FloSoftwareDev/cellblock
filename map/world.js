// The prison layout: a grid of tiles, solid props, and named zones that open game screens.

export const W = 40;
export const H = 26;

// Tile kinds. Walls and bars block movement; doors and floors don't.
export const T = { WALL: 0, FLOOR: 1, CELL: 2, BARS: 3, DOOR: 4, ASPHALT: 5, GRASS: 6, GYM: 7, SHOP: 8, FELT: 9, CLINIC: 10, DARK: 11 };
const SOLID_TILES = new Set([T.WALL, T.BARS]);

export const tiles = Array.from({ length: H }, () => Array(W).fill(T.WALL));
export const props = []; // { kind, x, y, w, h } in tiles; all solid
export const zones = []; // { id, label, section, x, y, w, h }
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

function zone(id, label, section, x, y, w, h) {
  zones.push({ id, label, section, x, y, w, h });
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
zone("hustle", "Hustle board", "crimes", 8, 6, 4, 1);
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
zone("chat", "Yard chat", "yard", 21, 2, 18, 8);
zone("gangwall", "Gang wall", "gangs", 22, 1, 8, 1);

// Hallway linking everything.
room("hall", 1, 12, 38, 2, T.FLOOR);
fill(9, 9, 2, 3, T.FLOOR); // passage from the cell block corridor down to the hall
fill(28, 11, 3, 1, T.DOOR); // yard gate onto the hall
prop("noticeboard", 15, 11, 3, 1);
zone("notices", "Notice board", "ranks", 15, 12, 3, 1);
tiles[11][15] = T.WALL; tiles[11][16] = T.WALL; tiles[11][17] = T.WALL;

// Bottom row of rooms, each with a door onto the hall.
room("gym", 1, 15, 8, 9, T.GYM);
prop("bench-press", 2, 17, 2, 1);
prop("weights", 6, 16, 2, 1);
prop("bag", 6, 20);
prop("bench-press", 2, 21, 2, 1);
tiles[14][4] = T.DOOR;
zone("gym", "Gym", "gym", 1, 15, 8, 9);

room("commissary", 10, 15, 8, 9, T.SHOP);
prop("counter", 11, 18, 6, 1);
prop("shelf", 10, 22, 8, 1);
tiles[14][13] = T.DOOR;
zone("commissary", "Commissary", "commissary", 10, 15, 8, 9);

room("casino", 19, 15, 10, 9, T.FELT);
prop("card-table", 20, 17, 3, 2);
prop("card-table", 25, 17, 3, 2);
prop("slots", 20, 22, 2, 1);
prop("slots", 25, 22, 2, 1);
tiles[14][23] = T.DOOR;
zone("casino", "Back-room casino", "casino", 19, 15, 10, 9);

room("infirmary", 30, 15, 5, 9, T.CLINIC);
prop("bed", 33, 16, 1, 2);
prop("bed", 33, 19, 1, 2);
prop("bed", 33, 22, 1, 2);
tiles[14][31] = T.DOOR;

room("solitary", 36, 15, 3, 9, T.DARK);
prop("bunk", 38, 16, 1, 2);
tiles[14][37] = T.BARS;
tiles[14][36] = T.DOOR;

// Fight: anywhere you meet another inmate. Spawn in the corridor outside your cell.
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

export function zoneAt(x, y) {
  return zones.find((z) => inside(z, x, y)) ?? null;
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
