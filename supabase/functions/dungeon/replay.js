// The part of the dungeon Edge Function that decides what happened: it takes a saved run and the inputs the browser
// sent, and plays them with the shared simulation. Kept apart from index.ts so the tests can run it in Node.
import { createRun, replay, TICK_RATE } from "../_shared/dungeon.js";

export const MAX_CHUNK = TICK_RATE * 30; // at most 30 seconds of inputs per upload

// run: a row of public.dungeon_runs. Returns the simulation after the inputs; throws when they can't be applied.
export function advance(run, fromTick, inputs) {
  if (run.status !== "active") throw new Error("That run is over");
  if (run.tick !== fromTick) throw new Error(`Out of step: the run is at tick ${run.tick}`);
  if (typeof inputs !== "string" || inputs.length === 0 || inputs.length > MAX_CHUNK) {
    throw new Error(`Send between 1 and ${MAX_CHUNK} inputs`);
  }
  return replay(run.state ?? createRun(run.seed, run.dungeon_id, run.stats), inputs);
}
