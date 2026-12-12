import { supabase, rpc, select } from "../api.js";
import { game, loadItems, SLOTS, RARITIES, GEAR_CAP } from "../state.js";
import { esc, money, act, sectionHeader } from "../ui.js";

const STATS = [["strength", "STR"], ["defense", "DEF"], ["speed", "SPD"]];

function name(g, items) {
  return `<span class="grade g${g.rarity}">${esc(items[g.item_id].name)}</span>`;
}

function stats(g) {
  return STATS.filter(([key]) => g[key]).map(([key, label]) => `<div><dt>${label}</dt><dd>+${g[key]}</dd></div>`).join("");
}

// How a piece in the bag compares to what's worn in its slot, stat by stat.
function compare(g, worn) {
  if (!worn) return "";
  return STATS.map(([key, label]) => {
    const diff = g[key] - worn[key];
    return diff ? `<span class="${diff > 0 ? "up" : "down"}">${diff > 0 ? "+" : ""}${diff} ${label}</span>` : "";
  }).filter(Boolean).join(" ") || "Same as worn";
}

function slotHtml([slot, label], worn, items) {
  return `
    <li class="gear-slot ${worn ? "" : "empty-slot"}">
      <span class="gear-slot-label">${label}</span>
      ${worn ? `
        <strong>${name(worn, items)}</strong>
        <small>${RARITIES[worn.rarity]}</small>
        <dl class="facts">${stats(worn)}</dl>
        <button class="secondary" data-equip="${worn.id}">Take off</button>` : `<small>Empty</small>`}
    </li>`;
}

function bagRow(g, worn, items) {
  const item = items[g.item_id];
  const listing = g.listing;
  const tooLow = game.me.level < item.min_level;
  const actions = listing ? `
      <button class="secondary" data-cancel-listing="${listing.id}">Cancel listing</button>
      <small>Listed for ${money(listing.price)}</small>` : `
      <div class="buy-use">
        <button class="primary" data-equip="${g.id}" ${tooLow ? "disabled" : ""}>Equip</button>
        <button class="secondary" data-lock="${g.id}">${g.locked ? "Unlock" : "Lock"}</button>
        <button class="secondary" data-discard="${g.id}" ${g.locked ? "disabled" : ""}>Throw away</button>
      </div>
      <form class="buy-use" data-sell="${g.id}">
        <input name="price" type="number" min="1" max="100000000" value="${item.price}" aria-label="Price" ${g.locked ? "disabled" : ""}>
        <button class="secondary" ${g.locked ? "disabled" : ""}>Sell</button>
      </form>
      <small>${tooLow ? `Needs level ${item.min_level}` : g.locked ? "Locked" : "You get 95% when it sells"}</small>`;
  return `
    <li class="row gear-row">
      <div class="row-main">
        <strong>${name(g, items)}</strong>
        <span>${RARITIES[g.rarity]} ${SLOTS.find(([slot]) => slot === item.kind)[1].toLowerCase()}. ${compare(g, worn)}</span>
        <dl class="facts">${stats(g)}</dl>
      </div>
      <div class="row-action">${actions}</div>
    </li>`;
}

export async function render(view) {
  const [items, gear] = await Promise.all([
    loadItems(),
    select(supabase.from("gear")
      .select("id, item_id, rarity, strength, defense, speed, slot, locked, listing:listings(id, price)")
      .eq("owner_id", game.me.id)
      .is("stash_id", null)
      .order("rarity", { ascending: false })
      .order("created_at", { ascending: false })),
  ]);
  const worn = Object.fromEntries(gear.filter((g) => g.slot).map((g) => [g.slot, g]));
  const bag = gear.filter((g) => !g.slot);

  view.innerHTML = `
    ${sectionHeader("Gear", `What you wear adds to your strength, defense and speed in fights. You carry ${gear.length}/${GEAR_CAP} pieces.`)}
    <ul class="gear-slots">${SLOTS.map((s) => slotHtml(s, worn[s[0]], items)).join("")}</ul>
    <section class="shelf">
      <h4>Bag</h4>
      <p class="hint">Buy gear at the store, trade it on the market, or find it in the dungeons. Lock a piece so it can't be sold or thrown away by accident. Keep more in the stash of a house you own.</p>
      ${bag.length ? `<ul class="rows">${bag.map((g) => bagRow(g, worn[items[g.item_id].kind], items)).join("")}</ul>`
        : `<p class="empty">Your bag is empty.</p>`}
    </section>`;

  const run = (btn, fn, args) => async () => { if (await act(btn, () => rpc(fn, args))) render(view); };
  for (const btn of view.querySelectorAll("[data-equip]")) btn.onclick = run(btn, "equip_gear", { gear_id: Number(btn.dataset.equip) });
  for (const btn of view.querySelectorAll("[data-lock]")) btn.onclick = run(btn, "lock_gear", { gear_id: Number(btn.dataset.lock) });
  for (const btn of view.querySelectorAll("[data-discard]")) btn.onclick = run(btn, "discard_gear", { gear_id: Number(btn.dataset.discard) });
  for (const btn of view.querySelectorAll("[data-cancel-listing]")) btn.onclick = run(btn, "cancel_listing", { listing_id: Number(btn.dataset.cancelListing) });
  for (const form of view.querySelectorAll("[data-sell]")) {
    form.onsubmit = (e) => {
      e.preventDefault();
      run(e.submitter, "list_gear", { gear_id: Number(form.dataset.sell), price: Number(form.price.value) })();
    };
  }
}
