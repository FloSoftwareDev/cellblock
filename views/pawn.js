import { supabase, rpc, select } from "../api.js";
import { game, loadItems, RARITIES } from "../state.js";
import { esc, money, act, sectionHeader } from "../ui.js";

// The pawn shop in the harbor: sells loose gear from your bag for half its shop price, whatever its rarity.
export async function render(view) {
  const [items, gear] = await Promise.all([
    loadItems(),
    select(supabase.from("gear")
      .select("id, item_id, rarity, locked, listing:listings(id)")
      .eq("owner_id", game.me.id)
      .is("slot", null)
      .is("stash_id", null)
      .order("rarity")),
  ]);
  const loose = gear.filter((g) => !g.listing);
  view.innerHTML = `
    ${sectionHeader("Pawn shop", "Cash for gear you don't want: half the store price, whatever its rarity. Rare pieces fetch more on the market.")}
    ${loose.length ? `<ul class="rows">${loose.map((g) => `
      <li class="row">
        <div class="row-main">
          <strong><span class="grade g${g.rarity}">${esc(items[g.item_id].name)}</span></strong>
          <span>${RARITIES[g.rarity]}${g.locked ? ". Locked" : ""}</span>
        </div>
        <div class="row-action"><button class="primary" data-pawn="${g.id}" ${g.locked ? "disabled" : ""}>Pawn for ${money(Math.floor(items[g.item_id].price / 2))}</button></div>
      </li>`).join("")}</ul>` : `<p class="empty">Nothing to pawn. Gear you wear, list or stash stays out of here.</p>`}`;
  for (const btn of view.querySelectorAll("[data-pawn]")) {
    btn.onclick = async () => { if (await act(btn, () => rpc("pawn_gear", { gear_id: Number(btn.dataset.pawn) }))) render(view); };
  }
}
