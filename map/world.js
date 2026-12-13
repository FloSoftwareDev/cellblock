// The map: a city you roam, as a grid of tiles, solid props, and the things you can use by walking up to them.
// Roads split it into twelve blocks. The jail sits in the top-left block, walled off from the street; the suburbs,
// with houses players can buy, fill the column on the right.

export const W = 200;
export const H = 200;

// Tile kinds. Walls and bars block movement; doors and floors don't.
export const T = { WALL: 0, FLOOR: 1, CELL: 2, BARS: 3, DOOR: 4, ASPHALT: 5, GRASS: 6, GYM: 7, SHOP: 8, FELT: 9, CLINIC: 10, DARK: 11, ROAD: 12, PAVEMENT: 13, BOARDWALK: 14, WATER: 15 };
const SOLID_TILES = new Set([T.WALL, T.BARS, T.WATER]);

export const tiles = Array.from({ length: H }, () => Array(W).fill(T.WALL));
export const props = []; // { kind, x, y, w, h } in tiles; all solid
export const rooms = {}; // named rectangles: building interiors, and the regions players are confined to
export const LABELS = []; // { text, x, y }: names painted on the ground
export const LAMPS = []; // [x, y]: warm ceiling lights inside buildings

function fill(x, y, w, h, kind) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) tiles[j][i] = kind;
}

function prop(kind, x, y, w = 1, h = 1, extra = {}) {
  props.push({ kind, x, y, w, h, ...extra });
}

// A house players can buy (plot ids match public.plots), with its sign out front.
export const PLOTS = [];
function house(id, style, x, y, w, h, signX, signY) {
  prop("house", x, y, w, h, { plot: id, style });
  prop("plot-sign", signX, signY, 1, 1, { plot: id });
  PLOTS.push({ id, x, y, w, h });
}

function label(text, x, y) {
  LABELS.push({ text, x, y });
}

// A building: walls all round an interior of w x h tiles, with doors at the given wall tiles.
function building(id, name, x, y, w, h, kind, doors) {
  fill(x - 1, y - 1, w + 2, h + 2, T.WALL);
  fill(x, y, w, h, kind);
  rooms[id] = { x, y, w, h };
  for (const [dx, dy] of doors) tiles[dy][dx] = T.DOOR;
  if (name) label(name, x + w / 2, y + h - 0.6);
  for (let lx = x + 2; lx < x + w; lx += 6) LAMPS.push([lx + 0.5, y + h / 2]);
}

// ---------- streets ----------

// Downtown is the top left (rows 1-44, with the bay below it); uptown, the industrial zone and the stadium are east of
// it, and the old town, the farms and the forest south of the bay.
fill(1, 1, W - 2, H - 2, T.PAVEMENT);
for (const y of [14, 30]) fill(1, y, W - 2, 2, T.ROAD);
for (const y of [75, 105, 135, 165]) fill(1, y, W - 2, 2, T.ROAD);
fill(99, 50, W - 100, 2, T.ROAD);
for (const x of [18, 55]) fill(x, 1, 2, 44, T.ROAD);
for (const x of [37, 75]) fill(x, 1, 2, H - 2, T.ROAD); // crossing the bay on bridges
for (const x of [99, 137, 170]) fill(x, 1, 2, H - 2, T.ROAD);
for (const x of [18, 55]) fill(x, 61, 2, H - 62, T.ROAD);
rooms.city = { x: 1, y: 1, w: W - 2, h: H - 2 };

// ---------- top left: the jail ----------

fill(1, 1, 17, 13, T.WALL);
fill(2, 2, 15, 11, T.FLOOR);
rooms.solitary = { x: 2, y: 2, w: 15, h: 11 }; // the jail; the column behind it is still called solitary_until
for (const x of [2, 6, 10, 14]) {
  fill(x, 2, 3, 4, T.CELL);
  prop("bunk", x, 2, 1, 2);
  prop("toilet", x + 2, 2);
  prop("loose-tile", x + 2, 5);
  fill(x, 6, 3, 1, T.BARS);
  tiles[6][x + 1] = T.DOOR;
}
for (const x of [5, 9, 13]) fill(x, 2, 1, 5, T.WALL);
fill(2, 9, 15, 1, T.WALL);
tiles[9][9] = T.DOOR;
fill(2, 10, 15, 3, T.ASPHALT);
prop("bench", 3, 11, 3, 1);
prop("bench", 12, 11, 3, 1);
fill(8, 13, 3, 1, T.BARS); // the gate onto the street
tiles[13][13] = T.DOOR;
prop("wing-door", 13, 13); // the shut-down old wing, a dungeon
label("JAIL", 9.5, 12.4);
LAMPS.push([5, 7.5], [12, 7.5]);

// ---------- top middle: realtor and bank ----------

building("realtor", "REALTOR", 21, 2, 6, 6, T.SHOP, [[23, 8]]);
prop("realty-desk", 21, 3, 5, 1);
building("bank", "BANK", 30, 2, 6, 8, T.SHOP, [[32, 10]]);
prop("vault", 31, 2, 4, 2);
prop("bank-desk", 30, 7, 3, 1);

// ---------- top right: casino ----------

building("casino", "CASINO", 40, 2, 14, 8, T.FELT, [[46, 10], [47, 10]]);
prop("card-table", 41, 3, 3, 2);
prop("card-table", 46, 3, 3, 2);
prop("card-table", 50, 3, 3, 2);
prop("slots", 41, 7, 2, 1);
prop("slots", 50, 7, 2, 1);

// ---------- middle left: gym, hospital, apartments ----------

building("gym", "GYM", 2, 17, 7, 6, T.GYM, [[5, 16]]);
prop("bench-press", 2, 19, 2, 1);
prop("bench-press", 2, 21, 2, 1);
prop("weights", 6, 19, 2, 1);
prop("bag", 7, 22);
building("infirmary", "HOSPITAL", 11, 17, 6, 6, T.CLINIC, [[13, 16]]); // the column behind it is still called infirmary_until
prop("bed", 16, 17, 1, 2);
prop("bed", 16, 20, 1, 2);
building("apartments", "APARTMENTS", 2, 25, 15, 4, T.CELL, [[9, 29]]);
for (const x of [2, 5, 13, 16]) prop("bunk", x, 25, 1, 2);

// ---------- center: the park ----------

fill(20, 16, 17, 14, T.GRASS);
fill(21, 17, 9, 5, T.ASPHALT); // basketball court
prop("hoop", 29, 18, 1, 2);
prop("bench", 22, 23, 3, 1);
prop("bench", 22, 27, 3, 1);
prop("fountain", 26, 24, 2, 2);
prop("hotdog", 27, 28, 2, 1);
prop("pond", 32, 17, 4, 4);
building("aquarium", "AQUARIUM", 30, 24, 6, 4, T.CLINIC, [[32, 23]]);
prop("tank", 31, 26, 2, 1);
prop("tank", 34, 26, 2, 1);
label("PARK", 26, 26.4);

// ---------- middle right: store, diner, city hall ----------

building("commissary", "STORE", 40, 17, 7, 6, T.SHOP, [[43, 16]]);
prop("counter", 41, 19, 5, 1);
prop("shelf", 40, 22, 7, 1);
building("diner", "DINER", 49, 17, 5, 6, T.CLINIC, [[51, 16]]);
prop("diner-counter", 49, 19, 5, 1);
prop("booth", 49, 21, 2, 1);
prop("booth", 52, 21, 2, 1);
building("cityhall", "CITY HALL", 40, 25, 14, 4, T.FLOOR, [[46, 29], [47, 29]]);
prop("noticeboard", 41, 25, 3, 1);
prop("job-desk", 49, 26, 4, 1);

// ---------- bottom left: workplaces ----------

building("coffee", "COFFEE", 2, 33, 7, 4, T.SHOP, [[5, 32]]);
prop("coffee-counter", 3, 35, 5, 1);
building("warehouse", "WAREHOUSE", 11, 33, 6, 4, T.FLOOR, [[13, 32]]);
prop("crates", 11, 35, 2, 1);
prop("crates", 15, 34, 2, 2);
building("garage", "GARAGE", 2, 40, 7, 4, T.ASPHALT, [[5, 39]]);
prop("car", 3, 41, 3, 2);
building("office", "OFFICE", 11, 40, 6, 4, T.CLINIC, [[13, 39]]);
prop("desk", 11, 42, 3, 1);
prop("desk", 15, 41, 2, 1);

// ---------- bottom middle: the alley ----------

fill(21, 33, 15, 5, T.WALL); // a row of old brick buildings
fill(20, 38, 17, 7, T.ASPHALT);
prop("graffiti", 23, 37, 6, 1);
prop("board", 31, 39, 4, 1);
prop("bench", 22, 43, 3, 1);
prop("dumpster", 21, 40, 2, 1);
prop("dumpster", 34, 42, 2, 1);
prop("drain", 27, 41, 2, 1);
prop("manhole", 30, 42); // down into the sewers, a dungeon
label("ALLEY", 28, 43.4);

// ---------- bottom right: the lake ----------

fill(39, 32, 16, 13, T.GRASS);
prop("lake", 41, 34, 12, 7);
label("LAKE", 47, 33.4);
prop("fish-market", 42, 43, 7, 1);

// ---------- the suburbs: lawns, sidewalks along the roads, and houses for sale ----------

for (const [y, h] of [[1, 13], [16, 14], [32, 13]]) fill(57, y, 18, h, T.GRASS);
fill(57, 1, 1, 44, T.PAVEMENT);
for (const y of [13, 16, 29, 32]) fill(57, y, 18, 1, T.PAVEMENT);
house("tower", "tower", 58, 2, 5, 6, 60, 8);
house("apartments", "apartments", 65, 2, 5, 5, 67, 7);
house("family-1", "family", 71, 2, 3, 3, 72, 5);
house("mansion", "mansion", 59, 18, 6, 4, 61, 22);
house("duplex-1", "duplex", 67, 17, 4, 3, 68, 20);
house("family-2", "family", 72, 17, 3, 3, 73, 20);
house("starter-1", "starter", 59, 25, 3, 2, 60, 27);
house("starter-2", "starter", 63, 25, 3, 2, 64, 27);
house("duplex-2", "duplex", 67, 24, 4, 3, 68, 27);
house("family-3", "family", 72, 24, 3, 3, 73, 27);
house("shack-1", "shack", 59, 34, 2, 2, 59, 36);
house("shack-2", "shack", 62, 34, 2, 2, 62, 36);
house("starter-3", "starter", 65, 34, 3, 2, 66, 36);
house("beach-1", "beach", 59, 40, 3, 3, 60, 43);
house("beach-2", "beach", 64, 40, 3, 3, 65, 43);
house("beach-3", "beach", 69, 40, 3, 3, 70, 43);
label("SUBURBS", 66, 31 + 0.4);

// ---------- the woods: trees to chop at the east edge of the suburbs ----------

for (const [x, y] of [[70, 35], [73, 34], [72, 37], [69, 38]]) prop("tree", x, y);
label("WOODS", 71.5, 39.4);

// ---------- the harbor: the pawn shop, more houses, and the lighthouse ----------

fill(87, 1, 12, 12, T.GRASS);
fill(77, 17, 22, 12, T.GRASS);
fill(77, 33, 6, 12, T.GRASS);
fill(84, 33, 15, 12, T.BOARDWALK); // the dock
building("pawn", "PAWN SHOP", 78, 2, 8, 6, T.SHOP, [[81, 8]]);
prop("shelf", 78, 2, 8, 1);
prop("pawn-counter", 79, 4, 6, 1);
house("harbor-apartments", "apartments", 88, 2, 5, 5, 90, 7);
house("harbor-family-1", "family", 94, 2, 3, 3, 95, 5);
house("harbor-duplex-1", "duplex", 78, 17, 4, 3, 79, 20);
house("harbor-starter-1", "starter", 83, 17, 3, 2, 84, 19);
house("harbor-starter-2", "starter", 87, 17, 3, 2, 88, 19);
house("harbor-family-2", "family", 92, 17, 3, 3, 93, 20);
house("harbor-mansion", "mansion", 90, 23, 6, 4, 92, 27);
house("harbor-shack-1", "shack", 78, 34, 2, 2, 78, 36);
house("harbor-shack-2", "shack", 81, 34, 2, 2, 81, 36);
house("harbor-beach", "beach", 78, 40, 3, 3, 79, 43);
prop("lighthouse", 95, 38, 2, 5);
prop("bench", 86, 37, 3, 1);
prop("bench", 86, 41, 3, 1);
label("HARBOR", 87, 31 + 0.4);

// ---------- helpers for the outer districts ----------

// Grass over the pavement of a rectangle, leaving the roads that cross it.
function lawn(x, y, w, h) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (tiles[j][i] === T.PAVEMENT) tiles[j][i] = T.GRASS;
}

// Whether a w x h rectangle is open ground: inside the walls, no road, wall or water, and no prop on it.
function open(x, y, w, h) {
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) {
      if (i < 1 || j < 1 || i >= W - 1 || j >= H - 1) return false;
      if (![T.GRASS, T.PAVEMENT, T.ASPHALT].includes(tiles[j][i])) return false;
    }
  }
  return !props.some((p) => p.x < x + w && p.x + p.w > x && p.y < y + h && p.y + p.h > y);
}

// A stand of trees over a rectangle: about one per spacing x spacing square, at a random-looking (but fixed) spot in
// it, with some squares left empty. Each tree keeps the tiles around it clear, so there's always room to walk.
function hash(x, y, k) {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(k, 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function woods(x0, y0, x1, y1, spacing) {
  for (let y = y0; y <= y1; y += spacing) {
    for (let x = x0; x <= x1; x += spacing) {
      if (hash(x, y, 3) % 4 === 0) continue;
      const tx = x + (hash(x, y, 1) % spacing);
      const ty = y + (hash(x, y, 2) % spacing);
      if (tx <= x1 && ty <= y1 && open(tx - 1, ty - 1, 3, 3)) prop("tree", tx, ty);
    }
  }
}

// ---------- uptown: towers, the mall, a gym and a hotel, the park, and mansions ----------

house("uptown-tower-1", "tower", 102, 2, 5, 6, 104, 8);
house("uptown-tower-2", "tower", 109, 2, 5, 6, 111, 8);
house("uptown-apartments-1", "apartments", 117, 2, 5, 5, 119, 7);
house("uptown-apartments-2", "apartments", 124, 2, 5, 5, 126, 7);
house("uptown-apartments-3", "apartments", 131, 2, 5, 5, 133, 7);

building("mall", "MALL", 102, 17, 33, 10, T.SHOP, [[118, 16], [119, 16]]);
prop("counter", 103, 18, 6, 1);
prop("shelf", 103, 22, 6, 1);
prop("diner-counter", 112, 18, 5, 1);
prop("booth", 112, 21, 2, 1);
prop("booth", 115, 21, 2, 1);
prop("coffee-counter", 121, 18, 5, 1);
prop("slots", 129, 18, 2, 1);
prop("slots", 132, 18, 2, 1);
prop("shelf", 127, 23, 7, 1);

lawn(101, 32, 36, 18);
for (const [n, x] of [[1, 102], [2, 110], [3, 118], [4, 126]]) house(`uptown-mansion-${n}`, "mansion", x, 33, 6, 4, x + 2, 37);
for (const [n, x] of [[1, 103], [2, 111], [3, 119], [4, 127]]) house(`uptown-duplex-${n}`, "duplex", x, 42, 4, 3, x + 1, 45);

building("gym2", "GYM", 140, 2, 10, 6, T.GYM, [[144, 8]]);
prop("bench-press", 140, 3, 2, 1);
prop("bench-press", 140, 6, 2, 1);
prop("weights", 145, 3, 2, 1);
prop("bag", 149, 6);
building("hotel", "HOTEL", 153, 2, 15, 9, T.CLINIC, [[160, 11]]);
prop("bank-desk", 154, 3, 3, 1);
prop("booth", 160, 4, 2, 1);
prop("booth", 164, 4, 2, 1);

lawn(139, 16, 31, 14);
prop("pond", 141, 18, 4, 4);
prop("fountain", 153, 21, 2, 2);
prop("bench", 149, 18, 3, 1);
prop("bench", 158, 18, 3, 1);
prop("hotdog", 162, 26, 2, 1);
label("UPTOWN", 154, 27.4);
woods(140, 24, 168, 28, 4);

// ---------- the industrial zone: warehouse, garage, factory, the scrapyard, and the trailer park ----------

building("warehouse2", "WAREHOUSE", 140, 33, 12, 6, T.FLOOR, [[145, 32]]);
prop("crates", 141, 35, 2, 1);
prop("crates", 146, 36, 2, 2);
prop("crates", 149, 34, 2, 1);
building("garage2", "GARAGE", 155, 33, 12, 6, T.ASPHALT, [[160, 32]]);
prop("car", 156, 35, 3, 2);
prop("car", 162, 35, 3, 2);
fill(139, 41, 31, 9, T.ASPHALT);
for (const x of [141, 146, 151, 156]) prop("parked-car", x, 44, 2, 1, { color: ["#7a3b2e", "#3f6f9f", "#c9a227", "#e9e5db"][(x - 141) / 5] });

building("factory", "FACTORY", 173, 2, 24, 10, T.FLOOR, [[184, 12], [185, 12]]);
for (const x of [174, 180, 186, 192]) prop("machine", x, 3, 4, 2);
prop("crates", 174, 9, 2, 1);
prop("crates", 193, 9, 2, 1);
fill(172, 16, 27, 14, T.ASPHALT);
for (const x of [174, 179, 184, 189, 194]) prop("parked-car", x, 18, 2, 1, { color: "#5f6b66" });
label("INDUSTRIAL", 185, 27.4);

fill(139, 52, 31, 23, T.ASPHALT);
for (const [x, y] of [[141, 54], [150, 55], [160, 54], [143, 64], [155, 66], [164, 62]]) prop("scrap", x, y, 3, 2);
prop("dumpster", 147, 70, 2, 1);
prop("dumpster", 160, 71, 2, 1);
prop("parked-car", 152, 60, 2, 1, { color: "#8a4f2a" });
prop("parked-car", 166, 69, 2, 1, { color: "#4f5a8a" });
label("SCRAPYARD", 154, 73.4);

lawn(172, 32, 27, 43);
for (const [n, x, y] of [[1, 174, 34], [2, 179, 34], [3, 184, 34], [4, 174, 41], [5, 179, 41], [6, 184, 41]]) {
  house(`trailer-${n}`, "shack", x, y, 2, 2, x, y + 2);
}
label("TRAILER PARK", 182, 48.4);
woods(173, 52, 197, 73, 3);
woods(190, 33, 197, 47, 3);

// ---------- the stadium ----------

lawn(101, 52, 36, 23);
prop("bleachers", 102, 53, 34, 2);
prop("pitch", 104, 57, 30, 12);
prop("bleachers", 102, 71, 34, 2);
prop("hotdog", 101, 66, 2, 1);
label("STADIUM", 119, 70.4);

// ---------- south of the bay: the shore, the market square and the old alley ----------

lawn(1, 61, 17, 14);
for (const [n, x] of [[1, 2], [2, 7], [3, 12]]) house(`shore-beach-${n}`, "beach", x, 62, 3, 3, x + 1, 65);
woods(2, 68, 16, 73, 4);

fill(20, 61, 17, 14, T.ASPHALT);
fill(21, 61, 15, 4, T.WALL); // old brick buildings
prop("graffiti", 24, 64, 6, 1);
prop("board", 31, 66, 4, 1);
prop("dumpster", 21, 70, 2, 1);
prop("dumpster", 33, 72, 2, 1);
label("OLD ALLEY", 28, 73.4);

prop("fountain", 46, 66, 2, 2);
prop("hotdog", 41, 63, 2, 1);
prop("hotdog", 51, 70, 2, 1);
prop("bench", 40, 68, 3, 1);
prop("bench", 50, 63, 3, 1);
prop("fish-market", 40, 72, 7, 1);
label("MARKET", 47, 70.4);

building("diner2", "DINER", 58, 62, 8, 6, T.CLINIC, [[61, 68]]);
prop("diner-counter", 58, 63, 8, 1);
prop("booth", 58, 66, 2, 1);
prop("booth", 64, 66, 2, 1);
building("coffee2", "COFFEE", 68, 62, 6, 6, T.SHOP, [[70, 68]]);
prop("coffee-counter", 68, 63, 6, 1);

lawn(77, 61, 22, 14);
for (const [n, x] of [[1, 78], [2, 83], [3, 88]]) house(`shore-starter-${n}`, "starter", x, 63, 3, 2, x + 1, 65);
house("shore-family", "family", 94, 62, 3, 3, 95, 65);

// ---------- the old town: rows of houses south of the market ----------

lawn(1, 77, 98, 28);
for (const [col, x0] of [[1, 2], [2, 21], [3, 40], [4, 58], [5, 78]]) {
  const kinds = ["family", "starter", "duplex"];
  for (const [row, y] of [[1, 79], [2, 92]]) {
    const kind = kinds[(col + row) % 3];
    const [w, h] = { family: [3, 3], starter: [3, 2], duplex: [4, 3] }[kind];
    house(`oldtown-${col}-${row}`, kind, x0 + 1, y, w, h, x0 + 2, y + h);
    house(`oldtown-${col}-${row}b`, "starter", x0 + 8, y, 3, 2, x0 + 9, y + 2);
  }
}
woods(2, 86, 97, 89, 5);
woods(2, 99, 97, 103, 5);
label("OLD TOWN", 47, 103.4);

// ---------- the farms: fields, barns and farmhouses ----------

lawn(1, 107, 98, 92);
for (const [x, y] of [[3, 109], [22, 109], [41, 109], [59, 109], [79, 109], [3, 139], [41, 139], [79, 139], [22, 169], [59, 169]]) {
  prop("crops", x, y, 12, 7);
}
for (const [x, y] of [[3, 120], [41, 120], [79, 150], [3, 169]]) prop("barn", x, y, 5, 4);
for (const [n, x, y] of [[1, 22, 121], [2, 60, 121], [3, 23, 150], [4, 60, 150], [5, 80, 170]]) {
  house(`farm-${n}`, "family", x, y, 3, 3, x + 1, y + 3);
}
prop("pond", 60, 140, 5, 4);
woods(2, 180, 97, 197, 4);
label("FARMS", 47, 133.4);

// ---------- the forest: trees to chop, the big lake, and cabins ----------

lawn(101, 77, 98, 122);
prop("lake", 110, 112, 20, 14);
for (const [n, x, y] of [[1, 104, 110], [2, 118, 130], [3, 158, 108], [4, 163, 130], [5, 140, 140]]) {
  house(`cabin-${n}`, "shack", x, y, 2, 2, x, y + 2);
}
woods(102, 78, 197, 197, 3);
woods(102, 78, 197, 197, 2); // undergrowth: fills some of the gaps
label("FOREST", 120, 128.4);

// ---------- parked cars and taxi stands ----------

prop("parked-car", 24, 12, 2, 1, { color: "#7a3b2e" });
prop("subway", 34, 12, 2, 1); // the closed subway line, a dungeon
prop("parked-car", 41, 12, 2, 1, { color: "#3f6f9f" });
prop("parked-car", 70, 13, 2, 1, { color: "#e9e5db" });
prop("parked-car", 70, 32, 2, 1, { color: "#c9a227" });

// Taxi stands: the sign, and the tile you step out onto when a taxi drops you there.
export const TAXI_STANDS = [
  { name: "Downtown", x: 28, y: 12, ax: 28, ay: 11 },
  { name: "Park", x: 20, y: 19, ax: 20, ay: 20 },
  { name: "Lake", x: 51, y: 43, ax: 52, ay: 43 },
  { name: "Suburbs", x: 58, y: 13, ax: 57, ay: 12 },
  { name: "Harbor", x: 86, y: 13, ax: 86, ay: 12 },
  { name: "Uptown", x: 101, y: 13, ax: 101, ay: 12 },
  { name: "Industrial", x: 139, y: 40, ax: 140, ay: 40 },
  { name: "Stadium", x: 101, y: 52, ax: 101, ay: 53 },
  { name: "Market", x: 39, y: 61, ax: 40, ay: 61 },
  { name: "Old Town", x: 20, y: 77, ax: 21, ay: 77 },
  { name: "Farms", x: 20, y: 107, ax: 21, ay: 107 },
  { name: "Forest", x: 139, y: 107, ax: 140, ay: 107 },
];
for (const t of TAXI_STANDS) prop("taxi", t.x, t.y);

// ---------- the boardwalk, the bay and its two bridges ----------

// Three stretches of water between the bridges, each with a boardwalk along both shores.
for (const [x, w, extra] of [[1, 36, {}], [39, 36, { pier: 6 }], [77, 22, {}]]) {
  fill(x, 45, w, 1, T.BOARDWALK);
  fill(x, 46, w, 14, T.WATER);
  fill(x, 60, w, 1, T.BOARDWALK);
  prop("sea", x, 46, w, 14, extra);
}

// What each kind of prop does when you stand next to it and press E.
// "train", "nap", "dig", "fish", "chop", "city" and "work" happen right on the map; "panel" opens a pop-up over it.
// "city" actions run public.city_action on the server.
export const ACTIONS = {
  "bench-press": { label: "Bench press", verb: "Train strength", kind: "train", stat: "strength" },
  weights: { label: "Weight rack", verb: "Train defense", kind: "train", stat: "defense" },
  bag: { label: "Punching bag", verb: "Train speed", kind: "train", stat: "speed" },
  board: { label: "Fixer's board", verb: "Find a crime", kind: "panel", panel: "crimes" },
  counter: { label: "Store counter", verb: "Shop", kind: "panel", panel: "commissary" },
  "card-table": { label: "Card table", verb: "Play", kind: "panel", panel: "casino" },
  slots: { label: "Slot machine", verb: "Play", kind: "panel", panel: "casino" },
  noticeboard: { label: "Notice board", verb: "Read rankings", kind: "panel", panel: "ranks" },
  graffiti: { label: "Gang wall", verb: "Gangs", kind: "panel", panel: "gangs" },
  "job-desk": { label: "Job desk", verb: "Find a job", kind: "panel", panel: "jobs" },
  tank: { label: "Fish tank", verb: "Your catch", kind: "panel", panel: "fishing" },
  "fish-market": { label: "Fish market", verb: "Sell your catch", kind: "panel", panel: "market" },
  "realty-desk": { label: "Realtor", verb: "Property", kind: "panel", panel: "realty" },
  "pawn-counter": { label: "Pawnbroker", verb: "Pawn gear", kind: "panel", panel: "pawn" },
  "plot-sign": { label: "House", verb: "Look", kind: "plot" },
  "parked-car": { label: "Parked car", verb: "Break in", kind: "city", action: "carjack" },
  taxi: { label: "Taxi stand", verb: "Call a taxi ($25)", kind: "panel", panel: "taxi" },
  drain: { label: "Storm drain", verb: "Cast a line", kind: "fish", spot: "drain", note: "Sewer fish" },
  pond: { label: "Koi pond", verb: "Cast a line", kind: "fish", spot: "pond", note: "+5% luck" },
  lake: { label: "Lake", verb: "Cast a line", kind: "fish", spot: "lake", note: "+10% luck" },
  sea: { label: "The sea", verb: "Cast a line", kind: "fish", spot: "sea", note: "+20% luck, level 5+" },
  bunk: { label: "Bed", verb: "Take a nap", kind: "nap" },
  "loose-tile": { label: "Loose floor tile", verb: "Dig", kind: "dig" },
  "diner-counter": { label: "Diner", verb: "Order a meal ($60)", kind: "city", action: "diner" },
  hotdog: { label: "Hot dog stand", verb: "Buy a hot dog ($25)", kind: "city", action: "hotdog" },
  fountain: { label: "Wishing fountain", verb: "Toss in $10", kind: "city", action: "fountain" },
  hoop: { label: "Basketball hoop", verb: "Shoot hoops", kind: "city", action: "hoops" },
  dumpster: { label: "Dumpster", verb: "Search it", kind: "city", action: "dumpster" },
  vault: { label: "Bank vault", verb: "Rob the bank", kind: "city", action: "heist" },
  "bank-desk": { label: "Bank teller", verb: "Your account", kind: "panel", panel: "bank" },
  "coffee-counter": { label: "Coffee shop", verb: "Work a shift", kind: "work", job: "coffee" },
  crates: { label: "Warehouse", verb: "Work a shift", kind: "work", job: "warehouse" },
  car: { label: "Garage", verb: "Work a shift", kind: "work", job: "garage" },
  desk: { label: "Office", verb: "Work a shift", kind: "work", job: "office" },
  crops: { label: "Farm", verb: "Work a shift", kind: "work", job: "farm" },
  machine: { label: "Factory", verb: "Work a shift", kind: "work", job: "factory" },
  scrap: { label: "Scrapyard", verb: "Dig through it", kind: "city", action: "scrap" },
  pitch: { label: "Stadium pitch", verb: "Play a pickup match", kind: "city", action: "match" },
  tree: { label: "Tree", verb: "Chop wood", kind: "chop" },
  manhole: { label: "Manhole", verb: "Climb into the sewers", kind: "dungeon", dungeon: "sewers", note: "Level 3+" },
  subway: { label: "Old subway", verb: "Go down to the tracks", kind: "dungeon", dungeon: "subway", note: "Level 8+" },
  "wing-door": { label: "Old wing", verb: "Break into the old wing", kind: "dungeon", dungeon: "wing", note: "Level 14+" },
};

// Where you appear: at home in your apartment; inside jail or hospital while locked up; at the door when let out.
export const SPAWN = { x: 9, y: 27 };
export const LOCKUP_SPAWN = { solitary: { x: 3, y: 7 }, infirmary: { x: 12, y: 19 } };
export const LOCKUP_EXIT = { solitary: { x: 9, y: 15 }, infirmary: { x: 13, y: 15 } };

// The armoured bank truck's route while it's in town (see truckInTown in map/weather.js).
export const BANK_TRUCK = { kind: "truck", speed: 1.2, points: [[1, 15], [W - 2, 15]] };

// Routes walked or driven back and forth (tile waypoints): the jail guard, and traffic on the roads.
export const PATROLS = [
  { kind: "guard", speed: 1.6, points: [[2, 7], [16, 7]] },
  { kind: "car", color: "#c2412d", speed: 3, points: [[1, 14], [W - 2, 14]] },
  { kind: "car", color: "#3f7fbf", speed: 2.4, points: [[W - 2, 15], [1, 15]] },
  { kind: "car", color: "#e3c04a", speed: 2.6, points: [[38, 1], [38, 44]] },
  { kind: "car", color: "#e9e5db", speed: 2.2, points: [[18, 44], [18, 1]] },
  { kind: "car", color: "#6a8f3a", speed: 3.2, points: [[W - 2, 31], [1, 31]] },
  { kind: "car", color: "#8a4fb0", speed: 2.4, points: [[56, 1], [56, 44]] },
  { kind: "car", color: "#d07a2a", speed: 2.6, points: [[76, 198], [76, 1]] },
  { kind: "car", color: "#2f8f8a", speed: 2.8, points: [[37, 1], [37, 198]] },
  { kind: "car", color: "#c9a227", speed: 3, points: [[100, 1], [100, 198]] },
  { kind: "car", color: "#7a3b2e", speed: 2.4, points: [[137, 198], [137, 1]] },
  { kind: "car", color: "#e9e5db", speed: 2.6, points: [[171, 1], [171, 198]] },
  { kind: "car", color: "#3f6f9f", speed: 3, points: [[1, 75], [W - 2, 75]] },
  { kind: "car", color: "#8a4fb0", speed: 2.6, points: [[W - 2, 106], [1, 106]] },
  { kind: "car", color: "#6a8f3a", speed: 2.8, points: [[1, 135], [W - 2, 135]] },
  { kind: "car", color: "#c2412d", speed: 2.4, points: [[W - 2, 166], [1, 166]] },
  { kind: "car", color: "#e3c04a", speed: 2.6, points: [[99, 50], [W - 2, 50]] },
];

// ---------- queries ----------

const solidGrid = tiles.map((row) => row.map((t) => SOLID_TILES.has(t)));
for (const p of props) {
  for (let j = p.y; j < p.y + p.h; j++) for (let i = p.x; i < p.x + p.w; i++) solidGrid[j][i] = true;
}

function inside(r, x, y) {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

// Players are always confined to a region: the city, or the jail or hospital while locked up.
export function walkable(x, y, confinedTo) {
  if (x < 0 || y < 0 || x >= W || y >= H || solidGrid[y][x]) return false;
  return !confinedTo || inside(rooms[confinedTo], x, y);
}

// The usable prop next to (x, y), if any: touching it on a side, or else on a corner.
export function actionAt(x, y) {
  let corner = null;
  for (const p of props) {
    const action = ACTIONS[p.kind];
    if (!action) continue;
    const dx = Math.max(p.x - x, 0, x - (p.x + p.w - 1));
    const dy = Math.max(p.y - y, 0, y - (p.y + p.h - 1));
    if (dx + dy === 1) return { ...action, prop: p };
    if (dx === 1 && dy === 1) corner ??= { ...action, prop: p };
  }
  return corner;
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
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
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
