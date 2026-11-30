import { rpc } from "./api.js";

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
