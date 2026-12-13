// The dungeon simulation. The browser runs it live while you play; the server (supabase/functions/dungeon) runs the
// same code over the same inputs to check the run before any loot becomes yours. So everything in here has to give
// exactly the same result on both: the only randomness is the run's own seeded generator, time only moves in fixed
// ticks, and the maths sticks to + - * / Math.sqrt Math.floor Math.round, which every JavaScript engine does alike.
//
// A run is a few floors of rooms and corridors. Mobs wander until you come close, then chase you; you walk a bit
// faster than they do. Stairs lead down, a ladder in the first room of every floor leads back up to the city, and
// the last floor has a boss. Die and the run is over: you're back at the entrance and the loot you found is gone.

export const TICK_RATE = 20; // simulation steps per second
export const MAX_TICKS = TICK_RATE * 60 * 20; // a run lasts at most 20 minutes
export const MAP_W = 44;
export const MAP_H = 32;
export const WALL = 0;
export const FLOOR = 1;
export const LADDER = 2;
export const STAIRS = 3;

const PLAYER_SPEED = 0.11; // tiles per tick
const RADIUS = 0.3; // half the width of anyone walking around
const DIAGONAL = 0.7071067811865476;
const REACH = 1.4; // how far your swing reaches, in tiles
const MOB_REACH = 0.85;
const AGGRO = 6; // mobs notice you within this many tiles...
const FORGET = 10; // ...and give up beyond this
const PICKUP = 0.7;

// Rarity odds (common, uncommon, rare, epic, legendary) for a drop on each floor, and for the boss.
const RARITY_ODDS = { 1: [70, 24, 6, 0, 0], 2: [55, 30, 12, 3, 0], 3: [40, 34, 18, 8, 0], boss: [0, 0, 60, 30, 10] };
const GEAR_CHANCE = 0.1;
const CASH_CHANCE = 0.6;

// What each dungeon holds. Its name, level and energy cost live in public.dungeons, where the server checks them.
// Mob speed is in tiles per tick and always below the player's. hp, str, def and spd work like a player's stats in
// a fight; cd is the ticks between their swings.
export const TIERS = {
  sewers: {
    floors: 3, speed: 0.09, cash: [5, 25], bossCash: 600,
    gear: ["toothbrush", "sock-lock", "magazine-vest", "mattress-padding", "bandana", "hard-hat", "sneakers", "steel-toes", "lucky-dice"],
    mobs: [
      { kind: "rat", name: "Sewer rat", hp: 24, str: 6, def: 4, spd: 12, cd: 16, weight: 3 },
      { kind: "junkie", name: "Junkie", hp: 45, str: 10, def: 8, spd: 8, cd: 22, weight: 2 },
    ],
    boss: { kind: "gator", name: "Sewer gator", hp: 240, str: 15, def: 14, spd: 8, cd: 26 },
  },
  subway: {
    floors: 3, speed: 0.095, cash: [20, 70], bossCash: 2500,
    gear: ["shiv", "pipe-wrench", "mattress-padding", "riot-vest", "hard-hat", "riot-helmet", "steel-toes", "combat-boots", "gold-chain"],
    mobs: [
      { kind: "dog", name: "Stray dog", hp: 60, str: 16, def: 10, spd: 22, cd: 14, weight: 3 },
      { kind: "tagger", name: "Tagger", hp: 90, str: 22, def: 18, spd: 14, cd: 20, weight: 2 },
    ],
    boss: { kind: "conductor", name: "The conductor", hp: 600, str: 32, def: 30, spd: 16, cd: 24 },
  },
  wing: {
    floors: 3, speed: 0.1, cash: [60, 180], bossCash: 8000,
    gear: ["pipe-wrench", "brass-knuckles", "riot-vest", "body-armor", "riot-helmet", "combat-boots", "gold-chain", "saints-medal"],
    mobs: [
      { kind: "inmate", name: "Lifer", hp: 140, str: 34, def: 28, spd: 20, cd: 20, weight: 3 },
      { kind: "guard", name: "Crooked guard", hp: 200, str: 40, def: 40, spd: 18, cd: 22, weight: 2 },
    ],
    boss: { kind: "warden", name: "The old warden", hp: 1200, str: 60, def: 55, spd: 24, cd: 22 },
  },
};

// ---------- randomness ----------

// mulberry32: a small generator whose whole state is one 32-bit number, kept in the run so it survives a save.
function next(state) {
  state.rng = (state.rng + 0x6d2b79f5) | 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function int(state, n) {
  return Math.floor(next(state) * n);
}

function pick(state, weights) {
  let r = next(state) * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return weights.length - 1;
}

// ---------- the map ----------

const maps = new Map(); // "seed:floor" -> generated floor, so neither side keeps the grid in the saved run

// Rooms placed at random, each joined to the one before it by a corridor two tiles wide. The ladder up is in the
// first room; the stairs down (or the boss, on the last floor) in the room farthest from it.
export function floorMap(seed, floor, last) {
  const key = `${seed}:${floor}`;
  if (maps.has(key)) return maps.get(key);
  const gen = { rng: (seed * 31 + floor * 7919) | 0 };
  const grid = new Uint8Array(MAP_W * MAP_H);
  const rooms = [];
  for (let tries = 0; tries < 300 && rooms.length < 9; tries++) {
    const w = 5 + int(gen, 5);
    const h = 4 + int(gen, 4);
    const x = 1 + int(gen, MAP_W - w - 2);
    const y = 1 + int(gen, MAP_H - h - 2);
    if (rooms.some((r) => x < r.x + r.w + 2 && r.x < x + w + 2 && y < r.y + r.h + 2 && r.y < y + h + 2)) continue;
    rooms.push({ x, y, w, h, cx: x + Math.floor(w / 2), cy: y + Math.floor(h / 2) });
  }
  if (rooms.length < 2) throw new Error(`Floor ${floor} of dungeon ${seed} has fewer than two rooms`);
  const carve = (x, y) => { if (x > 0 && y > 0 && x < MAP_W - 1 && y < MAP_H - 1) grid[y * MAP_W + x] = FLOOR; };
  for (const r of rooms) for (let j = r.y; j < r.y + r.h; j++) for (let i = r.x; i < r.x + r.w; i++) carve(i, j);
  for (let i = 1; i < rooms.length; i++) {
    const a = rooms[i - 1];
    const b = rooms[i];
    for (let x = Math.min(a.cx, b.cx); x <= Math.max(a.cx, b.cx) + 1; x++) { carve(x, a.cy); carve(x, a.cy + 1); }
    for (let y = Math.min(a.cy, b.cy); y <= Math.max(a.cy, b.cy) + 1; y++) { carve(b.cx, y); carve(b.cx + 1, y); }
  }
  const start = rooms[0];
  let far = rooms[1];
  for (const r of rooms) if (Math.abs(r.cx - start.cx) + Math.abs(r.cy - start.cy) > Math.abs(far.cx - start.cx) + Math.abs(far.cy - start.cy)) far = r;
  grid[start.cy * MAP_W + start.cx] = LADDER;
  if (!last) grid[far.cy * MAP_W + far.cx] = STAIRS;
  const map = { grid, rooms, start, far };
  maps.set(key, map);
  return map;
}

export function tileAt(map, x, y) {
  if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return WALL;
  return map.grid[Math.floor(y) * MAP_W + Math.floor(x)];
}

function blocked(map, x, y) {
  return tileAt(map, x - RADIUS, y - RADIUS) === WALL || tileAt(map, x + RADIUS, y - RADIUS) === WALL
    || tileAt(map, x - RADIUS, y + RADIUS) === WALL || tileAt(map, x + RADIUS, y + RADIUS) === WALL;
}

// Walls stop each axis on its own, so you slide along them.
function move(map, e, dx, dy) {
  if (!blocked(map, e.x + dx, e.y)) e.x += dx;
  if (!blocked(map, e.x, e.y + dy)) e.y += dy;
}

// ---------- a run ----------

// stats: the player's fight stats with their gear, and their max health, when the run started.
export function createRun(seed, tier, stats) {
  if (!TIERS[tier]) throw new Error(`Unknown dungeon ${tier}`);
  const state = {
    seed, tier, floor: 0, tick: 0, rng: seed | 0, status: "active",
    stats: { strength: stats.strength, defense: stats.defense, speed: stats.speed, maxHp: stats.maxHp },
    player: { x: 0, y: 0, hp: stats.maxHp, cd: 0, fx: 0, fy: 1 },
    mobs: [], drops: [], nextId: 1, kills: 0, boss: false,
    loot: { cash: 0, gear: [] },
  };
  enterFloor(state, 1);
  return state;
}

function enterFloor(state, floor) {
  const tier = TIERS[state.tier];
  const last = floor === tier.floors;
  const map = floorMap(state.seed, floor, last);
  state.floor = floor;
  state.player.x = map.start.cx + 0.5;
  state.player.y = map.start.cy + 1.5;
  state.mobs = [];
  state.drops = [];
  const scale = 1 + 0.15 * (floor - 1);
  for (const room of map.rooms) {
    if (room === map.start) continue;
    const count = Math.min(4, 1 + int(state, 2) + (floor - 1));
    for (let n = 0; n < count; n++) {
      const kind = tier.mobs[pick(state, tier.mobs.map((m) => m.weight))];
      spawn(state, kind, room.x + 0.5 + int(state, room.w), room.y + 0.5 + int(state, room.h), scale, false);
    }
  }
  if (last) spawn(state, tier.boss, map.far.cx + 0.5, map.far.cy + 0.5, 1, true);
}

function spawn(state, kind, x, y, scale, boss) {
  const hp = Math.round(kind.hp * scale);
  state.mobs.push({
    id: state.nextId++, kind: kind.kind, boss, x, y, hp, maxHp: hp, cd: 0, aggro: false, tx: x, ty: y, wt: 0,
    str: Math.round(kind.str * scale), def: Math.round(kind.def * scale), spd: Math.round(kind.spd * scale), cdMax: kind.cd,
  });
}

export function mobName(tier, kind) {
  const t = TIERS[tier];
  return t.boss.kind === kind ? t.boss.name : t.mobs.find((m) => m.kind === kind).name;
}

// The same as a hit in a fight in the city (private.hit): the defender may dodge, strength sets the damage and
// defense soaks some of it.
function hit(state, a, d) {
  if (next(state) < Math.min(0.4, (0.1 * d.spd) / a.spd)) return 0;
  return Math.max(1, Math.round(a.str * (0.75 + next(state) * 0.5) * 3 * a.str / (a.str + d.def)));
}

export function swingCooldown(speed) {
  return Math.max(5, Math.round(240 / (10 + speed)));
}

// ---------- inputs ----------

// One input per tick, as one character: which way you're pushing, whether you swing, whether you use what you're
// standing on (the ladder or the stairs).
export function encodeInput({ dx = 0, dy = 0, attack = false, use = false }) {
  const n = (dx < 0 ? 1 : dx > 0 ? 2 : 0) | ((dy < 0 ? 1 : dy > 0 ? 2 : 0) << 2) | (attack ? 16 : 0) | (use ? 32 : 0);
  return String.fromCharCode(48 + n);
}

export function decodeInput(ch) {
  const n = ch.charCodeAt(0) - 48;
  if (!(n >= 0 && n < 64) || (n & 3) === 3 || ((n >> 2) & 3) === 3) throw new Error("Bad input");
  return { dx: [0, -1, 1][n & 3], dy: [0, -1, 1][(n >> 2) & 3], attack: !!(n & 16), use: !!(n & 32) };
}

// ---------- one tick ----------

// Moves the run on by one tick. Returns what happened, for the screen to show; the server ignores it.
export function step(state, input) {
  const events = [];
  if (state.status !== "active") return events;
  const tier = TIERS[state.tier];
  const map = floorMap(state.seed, state.floor, state.floor === tier.floors);
  const p = state.player;
  state.tick++;

  if (input.dx || input.dy) {
    const s = input.dx && input.dy ? PLAYER_SPEED * DIAGONAL : PLAYER_SPEED;
    move(map, p, input.dx * s, input.dy * s);
    p.fx = input.dx;
    p.fy = input.dy;
  }

  const under = tileAt(map, p.x, p.y);
  if (input.use && under === LADDER) {
    state.status = "escaped";
    events.push({ type: "escaped" });
    return events;
  }
  if (input.use && under === STAIRS) {
    enterFloor(state, state.floor + 1);
    events.push({ type: "floor", floor: state.floor });
    return events;
  }

  if (p.cd > 0) p.cd--;
  if (input.attack && p.cd === 0) {
    p.cd = swingCooldown(state.stats.speed);
    let target = null;
    let best = REACH * REACH;
    for (const m of state.mobs) {
      const d2 = (m.x - p.x) * (m.x - p.x) + (m.y - p.y) * (m.y - p.y);
      if (d2 <= best) { best = d2; target = m; }
    }
    events.push({ type: "swing" });
    if (target) {
      const dmg = hit(state, { str: state.stats.strength, spd: state.stats.speed }, target);
      target.hp -= dmg;
      target.aggro = true;
      events.push({ type: "hit", id: target.id, dmg });
      if (target.hp <= 0) kill(state, target, events);
    }
  }

  for (const m of state.mobs) {
    const dx = p.x - m.x;
    const dy = p.y - m.y;
    const d2 = dx * dx + dy * dy;
    if (m.aggro && d2 > FORGET * FORGET) m.aggro = false;
    else if (!m.aggro && d2 < AGGRO * AGGRO) m.aggro = true;
    if (m.aggro) {
      if (d2 > 0.36) {
        const d = Math.sqrt(d2);
        move(map, m, (tier.speed * dx) / d, (tier.speed * dy) / d);
      }
    } else {
      if (m.wt <= 0) {
        m.tx = m.x + next(state) * 6 - 3;
        m.ty = m.y + next(state) * 6 - 3;
        m.wt = 40 + int(state, 40);
      }
      m.wt--;
      const wx = m.tx - m.x;
      const wy = m.ty - m.y;
      const w2 = wx * wx + wy * wy;
      if (w2 > 0.04) {
        const w = Math.sqrt(w2);
        move(map, m, (tier.speed * 0.5 * wx) / w, (tier.speed * 0.5 * wy) / w);
      }
    }
    if (m.cd > 0) m.cd--;
    if (m.cd === 0 && d2 < MOB_REACH * MOB_REACH) {
      m.cd = m.cdMax;
      const dmg = hit(state, m, { def: state.stats.defense, spd: state.stats.speed });
      p.hp -= dmg;
      events.push({ type: "hurt", id: m.id, dmg });
      if (p.hp <= 0) {
        p.hp = 0;
        state.status = "dead";
        events.push({ type: "dead" });
        return events;
      }
    }
  }

  state.drops = state.drops.filter((d) => {
    if ((d.x - p.x) * (d.x - p.x) + (d.y - p.y) * (d.y - p.y) > PICKUP * PICKUP) return true;
    if (d.cash) state.loot.cash += d.cash;
    else state.loot.gear.push({ item: d.item, rarity: d.rarity });
    events.push({ type: "pickup", drop: d });
    return false;
  });

  if (state.tick >= MAX_TICKS) {
    state.status = "dead";
    events.push({ type: "lost" });
  }
  return events;
}

function kill(state, m, events) {
  const tier = TIERS[state.tier];
  state.mobs = state.mobs.filter((o) => o !== m);
  state.kills++;
  events.push({ type: "kill", id: m.id, kind: m.kind, boss: m.boss });
  const drop = (extra) => state.drops.push({ id: state.nextId++, x: m.x, y: m.y, ...extra });
  if (m.boss) {
    state.boss = true;
    drop({ cash: tier.bossCash });
    drop({ item: tier.gear[int(state, tier.gear.length)], rarity: pick(state, RARITY_ODDS.boss) });
    return;
  }
  if (next(state) < CASH_CHANCE) drop({ cash: tier.cash[0] + int(state, tier.cash[1] - tier.cash[0] + 1) });
  if (next(state) < GEAR_CHANCE) drop({ item: tier.gear[int(state, tier.gear.length)], rarity: pick(state, RARITY_ODDS[state.floor]) });
}

// Runs a string of inputs, one character per tick, until they run out or the run ends.
export function replay(state, inputs) {
  for (const ch of inputs) {
    if (state.status !== "active") break;
    step(state, decodeInput(ch));
  }
  return state;
}
