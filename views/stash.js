import { supabase, rpc, select } from "../api.js";
import { game, loadItems, RARITIES } from "../state.js";
import { esc, act, sectionHeader } from "../ui.js";

const STATS = [["strength", "STR"], ["defense", "DEF"], ["speed", "SPD"]];

function row(g, items, button) {
  const stats = STATS.filter(([key]) => g[key]).map(([key, label]) => `+${g[key]} ${label}`).join(", ");
  return `
    <li class="row gear-row">
      <div class="row-main">
        <strong><span class="grade g${g.rarity}">${esc(items[g.item_id].name)}</span></strong>
        <span>${RARITIES[g.rarity]}. ${stats}</span>
      </div>
      <div class="row-action">${button}</div>
    </li>`;
}

// The stash in one of your houses (arg is the holding): gear kept here doesn't count against your bag.
export async function render(view, { arg: holdingId }) {
  const [holding, gear, items] = await Promise.all([
    select(supabase.from("holdings").select("id, plot:plots(address, property:properties(name, stash))").eq("id", holdingId).single()),
    select(supabase.from("gear").select("*, listing:listings(id)").eq("owner_id", game.me.id).is("slot", null)),
    loadItems(),
  ]);
  const stashed = gear.filter((g) => g.stash_id === holdingId);
  const bag = gear.filter((g) => g.stash_id === null && !g.listing);
  const full = stashed.length >= holding.plot.property.stash;
  view.innerHTML = `
    ${sectionHeader(`Stash at ${esc(holding.plot.address)}`, `${esc(holding.plot.property.name)}: room for ${holding.plot.property.stash} pieces of gear. Stashed gear doesn't take up room in your bag.`)}
    <h3>In the stash (${stashed.length}/${holding.plot.property.stash})</h3>
    ${stashed.length ? `<ul class="rows">${stashed.map((g) => row(g, items, `<button class="secondary" data-take="${g.id}">Take out</button>`)).join("")}</ul>` : `<p class="hint">Nothing in here yet.</p>`}
    <h3>In your bag</h3>
    ${bag.length ? `<ul class="rows">${bag.map((g) => row(g, items, `<button class="primary" data-put="${g.id}" ${full ? "disabled" : ""}>Stash</button>`)).join("")}</ul>` : `<p class="hint">No loose gear in your bag. Take worn gear off first to stash it.</p>`}`;

  const run = (btn, name, args) => async () => { if (await act(btn, () => rpc(name, args))) render(view, { arg: holdingId }); };
  view.querySelectorAll("[data-take]").forEach((btn) => { btn.onclick = run(btn, "unstash_gear", { gear_id: Number(btn.dataset.take) }); });
  view.querySelectorAll("[data-put]").forEach((btn) => { btn.onclick = run(btn, "stash_gear", { gear_id: Number(btn.dataset.put), holding_id: holdingId }); });
}
