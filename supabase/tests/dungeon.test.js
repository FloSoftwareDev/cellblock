// Tests for the dungeon simulation (supabase/functions/_shared/dungeon.js). Run with: node --test supabase/tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createRun, step, replay, encodeInput, decodeInput, floorMap, tileAt, TIERS, MAP_W, MAP_H, WALL, LADDER, STAIRS, TICK_RATE,
} from "../functions/_shared/dungeon.js";

const STATS = { strength: 30, defense: 30, speed: 30, maxHp: 300 };

// A made-up player: wanders in a pattern and swings often, so runs take many different paths.
function inputs(n, salt = 0) {
  let s = "";
  for (let i = 0; i < n; i++) {
    const phase = Math.floor((i + salt) / 37) % 9;
    s += encodeInput({ dx: (phase % 3) - 1, dy: Math.floor(phase / 3) - 1, attack: i % 5 === 0 });
  }
  return s;
}

test("inputs round-trip and bad input is refused", () => {
  for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) for (const attack of [false, true]) for (const use of [false, true]) {
    assert.deepEqual(decodeInput(encodeInput({ dx, dy, attack, use })), { dx, dy, attack, use });
  }
  assert.throws(() => decodeInput("~"), /Bad input/);
  assert.throws(() => decodeInput(String.fromCharCode(48 + 3)), /Bad input/);
});

test("the same seed and inputs give the same run", () => {
  const moves = inputs(4000);
  const a = replay(createRun(12345, "sewers", STATS), moves);
  const b = replay(createRun(12345, "sewers", STATS), moves);
  assert.deepEqual(a, b);
  assert.ok(a.tick > 100);
});

test("saving and loading halfway changes nothing", () => {
  const moves = inputs(4000, 11);
  const whole = replay(createRun(777, "subway", STATS), moves);
  let half = createRun(777, "subway", STATS);
  for (let i = 0; i < moves.length; i += 250) {
    half = JSON.parse(JSON.stringify(replay(half, moves.slice(i, i + 250))));
  }
  assert.deepEqual(half, whole);
});

test("floors are connected, with a ladder up and stairs down", () => {
  for (const seed of [1, 2, 3, 99, 123456, 2147483647]) {
    const map = floorMap(seed, 1, false);
    const ladder = { x: map.start.cx, y: map.start.cy };
    const seen = new Set([ladder.y * MAP_W + ladder.x]);
    const queue = [ladder];
    let stairs = false;
    while (queue.length) {
      const { x, y } = queue.shift();
      if (tileAt(map, x, y) === STAIRS) stairs = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = (y + dy) * MAP_W + x + dx;
        if (!seen.has(k) && tileAt(map, x + dx, y + dy) !== WALL) { seen.add(k); queue.push({ x: x + dx, y: y + dy }); }
      }
    }
    assert.ok(stairs, `seed ${seed}: the stairs can be reached from the ladder`);
    assert.equal(tileAt(map, ladder.x, ladder.y), LADDER);
    for (const r of map.rooms) assert.ok(seen.has(r.cy * MAP_W + r.cx), `seed ${seed}: every room is reachable`);
    for (let x = 0; x < MAP_W; x++) assert.equal(tileAt(map, x, 0), WALL);
    for (let y = 0; y < MAP_H; y++) assert.equal(tileAt(map, MAP_W - 1, y), WALL);
  }
});

test("the last floor has the boss and no stairs", () => {
  const run = createRun(5, "sewers", STATS);
  const last = floorMap(5, TIERS.sewers.floors, true);
  assert.ok(!last.grid.includes(STAIRS));
  assert.ok(!run.mobs.some((m) => m.boss), "no boss on floor 1");
});

test("walls stop you", () => {
  const run = createRun(42, "sewers", STATS);
  run.mobs = [];
  for (let i = 0; i < 400; i++) step(run, { dx: -1, dy: 0 });
  const map = floorMap(42, 1, false);
  assert.notEqual(tileAt(map, run.player.x - 0.3, run.player.y), WALL);
  assert.equal(tileAt(map, run.player.x - 0.3 - 0.11, run.player.y), WALL);
});

test("you're a bit faster than the mobs", () => {
  for (const tier of Object.values(TIERS)) assert.ok(tier.speed < 0.11 && tier.speed > 0.08);
});

test("the ladder takes you out with your loot; the stairs take you down", () => {
  const run = createRun(8, "sewers", STATS);
  run.mobs = [];
  run.loot.cash = 50;
  for (let i = 0; i < 9; i++) step(run, { dx: 0, dy: -1 }); // from the spawn one tile below the ladder onto it
  step(run, { dx: 0, dy: 0, use: true });
  assert.equal(run.status, "escaped");
  assert.equal(run.loot.cash, 50);

  const down = createRun(8, "sewers", STATS);
  const map = floorMap(8, 1, false);
  down.mobs = [];
  down.player.x = map.far.cx + 0.5;
  down.player.y = map.far.cy + 0.5;
  step(down, { dx: 0, dy: 0, use: true });
  assert.equal(down.floor, 2);
  assert.equal(down.status, "active");
});

test("standing still among mobs gets you killed", () => {
  const run = createRun(3, "wing", { strength: 10, defense: 10, speed: 10, maxHp: 100 });
  const boss = run.mobs[0];
  run.mobs = [{ ...boss, x: run.player.x, y: run.player.y, aggro: true }];
  for (let i = 0; i < TICK_RATE * 60 && run.status === "active"; i++) step(run, { dx: 0, dy: 0 });
  assert.equal(run.status, "dead");
  assert.equal(run.player.hp, 0);
});

test("killing mobs drops loot you can pick up", () => {
  let found = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const run = createRun(seed, "sewers", { strength: 500, defense: 500, speed: 500, maxHp: 5000 });
    const m = run.mobs[0];
    run.mobs = [{ ...m, x: run.player.x + 0.5, y: run.player.y }];
    for (let i = 0; i < 20 && run.mobs.length; i++) step(run, { dx: 0, dy: 0, attack: true });
    assert.equal(run.mobs.length, 0, "it goes down");
    for (let i = 0; i < 5; i++) step(run, { dx: 1, dy: 0 });
    found += run.loot.cash > 0 || run.loot.gear.length > 0 ? 1 : 0;
    for (const g of run.loot.gear) assert.ok(TIERS.sewers.gear.includes(g.item) && g.rarity <= 3);
  }
  assert.ok(found > 15, `loot from most kills (${found}/40)`);
});

test("the server refuses runs that are over, out of step, or sent too much at once", async () => {
  const { advance, MAX_CHUNK } = await import("../functions/dungeon/replay.js");
  const run = { status: "active", tick: 0, state: null, seed: 9, dungeon_id: "sewers", stats: STATS };
  assert.throws(() => advance({ ...run, status: "dead" }, 0, "0"), /over/);
  assert.throws(() => advance(run, 5, "0"), /Out of step/);
  assert.throws(() => advance(run, 0, ""), /between 1/);
  assert.throws(() => advance(run, 0, "0".repeat(MAX_CHUNK + 1)), /between 1/);
  assert.throws(() => advance(run, 0, "~"), /Bad input/);
  const first = advance(run, 0, inputs(300));
  const second = advance({ ...run, tick: first.tick, state: JSON.parse(JSON.stringify(first)) }, first.tick, inputs(300, 300));
  assert.deepEqual(second, replay(createRun(9, "sewers", STATS), inputs(300) + inputs(300, 300)));
});
