import { supabase, rpc, select } from "./api.js";

// The signed-in player, refreshed from the server after every action.
export const game = { me: null };

const listeners = [];

export function onPlayerChange(fn) {
  listeners.push(fn);
}

export async function refreshMe() {
  game.me = await rpc("refresh_me");
  for (const fn of listeners) fn(game.me);
}

// Why the player can't act right now, or null when they're free.
export function lockdown(me) {
  if (me.solitary_until && new Date(me.solitary_until) > Date.now()) return { kind: "solitary", until: me.solitary_until };
  if (me.infirmary_until && new Date(me.infirmary_until) > Date.now()) return { kind: "infirmary", until: me.infirmary_until };
  return null;
}

// When the next +5 energy / +10% health tick lands.
export function nextRegen(me) {
  return new Date(new Date(me.regen_at).getTime() + 5 * 60000).toISOString();
}

let items = null;

// The store catalog, loaded once.
export async function loadItems() {
  items ??= Object.fromEntries((await select(supabase.from("items").select("*").order("sort"))).map((i) => [i.id, i]));
  return items;
}

export const SLOTS = [["weapon", "Weapon"], ["head", "Head"], ["armor", "Body"], ["feet", "Feet"], ["trinket", "Trinket"]];
export const RARITIES = ["Common", "Uncommon", "Rare", "Epic", "Legendary"];
export const GEAR_CAP = 30; // pieces of gear a player can carry, worn ones included (same as private.gear_cap in migration 26)

// The gear a player is wearing, one row per filled slot.
export async function loadWorn(playerId) {
  return select(supabase.from("gear").select("id, item_id, rarity, strength, defense, speed, slot").eq("owner_id", playerId).not("slot", "is", null));
}

// A player's stats with the gear they're wearing added.
export function effectiveStats(player, worn) {
  const total = (stat) => player[stat] + worn.reduce((sum, g) => sum + g[stat], 0);
  return { strength: total("strength"), defense: total("defense"), speed: total("speed") };
}

// Matches the server: minutes left (rounded up) x level x $40.
export function releaseCost(me, lock) {
  return Math.ceil((new Date(lock.until) - Date.now()) / 60000) * me.level * 40;
}

export function dailyReadyAt(me) {
  return me.daily_at ? new Date(new Date(me.daily_at).getTime() + 20 * 3600000).toISOString() : null;
}
