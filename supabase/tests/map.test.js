// Checks on the city map (map/world.js): everything usable can be reached on foot, nothing overlaps, and the houses
// on the map are the ones in the database. Run with: node --test supabase/tests/map.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  W, H, T, tiles, props, rooms, PLOTS, TAXI_STANDS, ACTIONS, SPAWN, LOCKUP_SPAWN, walkable, actionAt,
} from "../../map/world.js";

// Every tile you can walk to from where you start in a region.
function reachable(from, region) {
  const seen = new Set([from.y * W + from.x]);
  const queue = [from];
  for (let head = 0; head < queue.length; head++) {
    const { x, y } = queue[head];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: x + dx, y: y + dy };
      if (!seen.has(n.y * W + n.x) && walkable(n.x, n.y, region)) { seen.add(n.y * W + n.x); queue.push(n); }
    }
  }
  return seen;
}

const REGIONS = {
  city: reachable(SPAWN, "city"),
  solitary: reachable(LOCKUP_SPAWN.solitary, "solitary"),
  infirmary: reachable(LOCKUP_SPAWN.infirmary, "infirmary"),
};

function regionOf(p) {
  for (const name of ["solitary", "infirmary"]) {
    const r = rooms[name];
    if (p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h) return name;
  }
  return "city";
}

test("every usable prop can be walked up to and used", () => {
  for (const p of props.filter((q) => ACTIONS[q.kind])) {
    const spots = REGIONS[regionOf(p)];
    let usable = false;
    for (let y = p.y - 1; y <= p.y + p.h && !usable; y++) {
      for (let x = p.x - 1; x <= p.x + p.w && !usable; x++) {
        usable = spots.has(y * W + x) && actionAt(x, y)?.prop === p;
      }
    }
    assert.ok(usable, `${p.kind} at ${p.x},${p.y} can't be reached and used`);
  }
});

test("taxis drop you somewhere you can walk from", () => {
  for (const t of TAXI_STANDS) assert.ok(REGIONS.city.has(t.ay * W + t.ax), `the ${t.name} stand drops you at ${t.ax},${t.ay}, off the streets`);
});

test("most of the city can be walked", () => {
  let open = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (walkable(x, y, "city")) open++;
  assert.ok(REGIONS.city.size > open * 0.9, `only ${REGIONS.city.size} of ${open} open tiles can be reached`);
});

test("props don't overlap each other or sit on roads", () => {
  const owner = new Map();
  for (const p of props) {
    for (let y = p.y; y < p.y + p.h; y++) {
      for (let x = p.x; x < p.x + p.w; x++) {
        assert.ok(!owner.has(y * W + x), `${p.kind} at ${p.x},${p.y} overlaps ${owner.get(y * W + x)?.kind}`);
        assert.notEqual(tiles[y][x], T.ROAD, `${p.kind} at ${p.x},${p.y} is on the road`);
        owner.set(y * W + x, p);
      }
    }
  }
});

test("the houses on the map are the plots in the database, of the same kinds", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const plots = new Map();
  for (const file of readdirSync(dir).sort()) {
    const sql = readFileSync(new URL(file, dir), "utf8");
    for (const block of sql.matchAll(/insert into public\.plots[^;]*;/g)) {
      for (const [, id, kind] of block[0].matchAll(/\('([a-z0-9-]+)', '([a-z]+)'/g)) plots.set(id, kind);
    }
  }
  const houses = props.filter((p) => p.kind === "house");
  assert.deepEqual(houses.map((h) => h.plot).sort(), [...plots.keys()].sort());
  for (const h of houses) assert.equal(h.style, plots.get(h.plot), `${h.plot} is drawn as a ${h.style}`);
  assert.equal(PLOTS.length, plots.size);
});
