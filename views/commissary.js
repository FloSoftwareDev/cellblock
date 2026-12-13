import { supabase, rpc, select } from "../api.js";
import { game, loadItems, RARITIES, GEAR_CAP } from "../state.js";
import { esc, money, act, sectionHeader, resultBanner } from "../ui.js";

const GROUPS = [
  { kind: "weapon", title: "Weapons", hint: "Goes in your weapon slot. Put it on from the Gear button." },
  { kind: "armor", title: "Armor", hint: "Goes in your body slot. Put it on from the Gear button." },
  { kind: "head", title: "Headgear", hint: "Goes in your head slot. Put it on from the Gear button." },
  { kind: "feet", title: "Footwear", hint: "Goes in your feet slot. Put it on from the Gear button." },
  { kind: "trinket", title: "Trinkets", hint: "Goes in your trinket slot. Put it on from the Gear button." },
  { kind: "food", title: "Food", hint: "Restores energy. Works even in solitary." },
  { kind: "bag", title: "Backpack", hint: "Food has to be carried: your pockets hold 3. A backpack holds more." },
  { kind: "medical", title: "Medical", hint: "Restores health. Works even in the infirmary." },
  { kind: "rod", title: "Fishing rods", hint: "One equipped at a time. Better rods get more bites and rarer fish at the yard pond." },
  { kind: "bait", title: "Bait", hint: "One per cast. Your best bait goes on the hook first." },
  { kind: "axe", title: "Axes", hint: "For chopping trees in the woods at the east edge of the suburbs. Your best axe is used automatically." },
  { kind: "tool", title: "Digging tools", hint: "For breaking out of jail: dig from the loose floor tile in your cell. Your best tool is used automatically." },
];
const GEAR = new Set(["weapon", "armor", "head", "feet", "trinket"]);
const BONUSES = [["strength", "Strength"], ["defense", "Defense"], ["speed", "Speed"], ["energy", "Energy"], ["heal", "Health"], ["luck", "Luck %"]];
const POCKETS = 3; // food that fits without a backpack (same as private.food_cap in migration 21)
let mode = "shop";

// How much food you carry and how much fits: { held, cap }.
function foodCarry(items, owned) {
  let held = 0;
  // Until the database has the backpack (migration 21), don't limit food on screen either.
  let cap = Object.values(items).some((i) => i.kind === "bag") ? POCKETS : Infinity;
  for (const [id, qty] of Object.entries(owned)) {
    const item = items[id];
    if (!item || !qty) continue;
    if (item.kind === "food") held += qty;
    if (item.kind === "bag") cap = Math.max(cap, item.holds ?? 0);
  }
  return { held, cap };
}

function fullReason(carry, adding = 1) {
  if (carry.held + adding <= carry.cap) return "";
  return carry.cap <= POCKETS ? "Pockets full: buy a backpack" : `Backpack full (${carry.held}/${carry.cap})`;
}
let last = null;

function bonusFacts(item) {
  return BONUSES.filter(([key]) => item[key])
    .map(([key, label]) => `<div><dt>${item.kind === "axe" && key === "luck" ? "Pay %" : label}</dt><dd>+${item[key]}</dd></div>`).join("");
}

function shopActions(item, owned, carry, bagged) {
  const me = game.me;
  if (me.level < item.min_level) return `<button class="primary" disabled>Buy</button><small>Unlocks at level ${item.min_level}</small>`;
  if (item.kind === "bag") {
    if (owned) return `<button class="secondary" disabled>Owned</button><small>Carrying ${carry.held}/${carry.cap} food</small>`;
    return `<button class="primary" data-buy="${item.id}" ${me.cash < item.price ? "disabled" : ""}>Buy ${money(item.price)}</button>
      <small>${me.cash < item.price ? `Need ${money(item.price - me.cash)} more` : `Holds ${item.holds} food`}</small>`;
  }
  if (item.kind === "axe") {
    if (owned) return `<button class="secondary" disabled>Owned</button><small>Used automatically when you chop</small>`;
    return `<button class="primary" data-buy="${item.id}" ${me.cash < item.price ? "disabled" : ""}>Buy ${money(item.price)}</button>
      <small>${me.cash < item.price ? `Need ${money(item.price - me.cash)} more` : "One of each"}</small>`;
  }
  if (item.kind === "tool") {
    if (owned) return `<button class="secondary" disabled>Owned</button><small>Used automatically when you dig</small>`;
    if (item.id === "keyring") return `<button class="secondary" disabled>Not for sale</button><small>Lift one off a guard</small>`;
    return `<button class="primary" data-buy="${item.id}" ${me.cash < item.price ? "disabled" : ""}>Buy ${money(item.price)}</button>
      <small>${me.cash < item.price ? `Need ${money(item.price - me.cash)} more` : "One per inmate"}</small>`;
  }
  if (item.kind === "bait") {
    return `
      <div class="buy-use">
        <button class="secondary" data-buy="${item.id}" data-qty="10" ${me.cash < item.price * 10 ? "disabled" : ""}>Buy 10, ${money(item.price * 10)}</button>
        <button class="primary" data-buy="${item.id}" ${me.cash < item.price ? "disabled" : ""}>Buy ${money(item.price)}</button>
      </div>
      <small>You have ${owned}</small>`;
  }
  if (GEAR.has(item.kind)) {
    const full = bagged.total >= GEAR_CAP;
    return `<button class="primary" data-buy="${item.id}" ${me.cash < item.price || full ? "disabled" : ""}>Buy ${money(item.price)}</button>
      <small>${full ? `Gear bag full (${GEAR_CAP})` : me.cash < item.price ? `Need ${money(item.price - me.cash)} more` : bagged[item.id] ? `You have ${bagged[item.id]}` : "Common quality"}</small>`;
  }
  if (item.kind === "rod") {
    const equipped = me.rod_id === item.id;
    if (owned) return `<button class="${equipped ? "secondary" : "primary"}" data-equip="${item.id}">${equipped ? "Take off" : "Equip"}</button>
      <small>${equipped ? "Equipped" : "Owned"}</small>`;
    return `<button class="primary" data-buy="${item.id}" ${me.cash < item.price ? "disabled" : ""}>Buy ${money(item.price)}</button>
      <small>${me.cash < item.price ? `Need ${money(item.price - me.cash)} more` : "One per inmate"}</small>`;
  }
  const full = item.kind === "food" ? fullReason(carry) : "";
  return `
    <div class="buy-use">
      <button class="secondary" data-use="${item.id}" ${owned ? "" : "disabled"}>Use</button>
      <button class="primary" data-buy="${item.id}" ${me.cash < item.price || full ? "disabled" : ""}>Buy ${money(item.price)}</button>
    </div>
    <small>${full || `You have ${owned}`}</small>`;
}

function shopHtml(items, owned, bagged) {
  const carry = foodCarry(items, owned);
  return GROUPS.map((g) => `
    <section class="shelf">
      <h4>${g.title}</h4>
      <p class="hint">${g.hint}${g.kind === "food" && carry.cap !== Infinity ? ` You're carrying <strong>${carry.held}/${carry.cap}</strong>.` : ""}</p>
      <ul class="rows">${Object.values(items).filter((i) => i.kind === g.kind).map((i) => `
        <li class="row ${game.me.level < i.min_level ? "locked" : ""}">
          <div class="row-main">
            <strong>${esc(i.name)}</strong>
            <span>${esc(i.description)}</span>
            <dl class="facts">${bonusFacts(i)}</dl>
          </div>
          <div class="row-action">${shopActions(i, owned[i.id] ?? 0, carry, bagged)}</div>
        </li>`).join("")}</ul>
    </section>`).join("");
}

function buyReason(listing, item, owned, carry, bagged) {
  if (listing.gear && bagged.total >= GEAR_CAP) return `Gear bag full (${GEAR_CAP})`;
  if (!listing.gear && game.me.level < item.min_level) return `Needs level ${item.min_level}`;
  if ((item.kind === "rod" || item.kind === "bag" || item.kind === "axe") && owned[item.id]) return "You already own one";
  if (item.kind === "food" && fullReason(carry)) return fullReason(carry);
  if (game.me.cash < listing.price) return `Need ${money(listing.price - game.me.cash)} more`;
  return "";
}

// A listing's name: gear shows its rarity and its own stats, everything else the item's.
function listingName(listing, item) {
  return listing.gear ? `<span class="grade g${listing.gear.rarity}">${esc(item.name)}</span>` : esc(item.name);
}

function marketHtml(items, owned, listings, bagged) {
  const carry = foodCarry(items, owned);
  const mine = listings.filter((l) => l.seller_id === game.me.id);
  const theirs = listings.filter((l) => l.seller_id !== game.me.id);
  const sellable = Object.entries(owned).filter(([id, qty]) => qty > 0 && id !== game.me.rod_id);
  return `
    <form class="sell-form" id="sellForm">
      <h4>Sell an item</h4>
      ${sellable.length ? `
        <div class="sell-fields">
          <label>Item <select name="sellItem">${sellable.map(([id, qty]) =>
            `<option value="${id}">${esc(items[id].name)} (you have ${qty}, shop price ${money(items[id].price)})</option>`).join("")}</select></label>
          <label>Price <input name="sellPrice" type="number" min="1" max="100000000" value="${items[sellable[0][0]].price}"></label>
          <button class="primary">List it</button>
        </div>
        <small>You get 95% when it sells; the house keeps 5%. Sell gear from the Gear button.</small>`
        : `<p class="hint">Nothing to sell. Sell gear from the Gear button.</p>`}
    </form>
    <section class="shelf">
      <h4>For sale</h4>
      ${theirs.length ? `<ul class="rows">${theirs.map((l) => {
        const item = items[l.item_id];
        const reason = buyReason(l, item, owned, carry, bagged);
        return `
        <li class="row">
          <div class="row-main">
            <strong>${listingName(l, item)}</strong>
            <span>${l.gear ? `${RARITIES[l.gear.rarity]}. ` : ""}Sold by <button class="name-link" data-profile="${l.seller_id}">${esc(l.seller.name)}</button>. Shop price ${money(item.price)}.</span>
            <dl class="facts">${bonusFacts(l.gear ? { ...l.gear, kind: item.kind } : item)}</dl>
          </div>
          <div class="row-action">
            <button class="primary" data-buy-listing="${l.id}" ${reason ? "disabled" : ""}>Buy ${money(l.price)}</button>
            ${reason ? `<small>${reason}</small>` : ""}
          </div>
        </li>`;
      }).join("")}</ul>` : `<p class="empty">Nothing for sale right now.</p>`}
    </section>
    ${mine.length ? `
      <section class="shelf">
        <h4>Your listings</h4>
        <ul class="rows">${mine.map((l) => `
          <li class="row">
            <div class="row-main"><strong>${listingName(l, items[l.item_id])}</strong><span>Listed for ${money(l.price)}</span></div>
            <div class="row-action"><button class="secondary" data-cancel-listing="${l.id}">Cancel</button></div>
          </li>`).join("")}</ul>
      </section>` : ""}`;
}

export async function render(view) {
  const [items, inventory, gear, listings] = await Promise.all([
    loadItems(),
    select(supabase.from("inventory").select("item_id, qty")),
    select(supabase.from("gear").select("item_id").eq("owner_id", game.me.id).is("stash_id", null)),
    mode === "market"
      ? select(supabase.from("listings")
        .select("id, item_id, price, seller_id, seller:players(name), gear(rarity, strength, defense, speed)")
        .order("created_at", { ascending: false }))
      : Promise.resolve([]),
  ]);
  const owned = Object.fromEntries(inventory.map((row) => [row.item_id, row.qty]));
  const bagged = { total: gear.length };
  for (const g of gear) bagged[g.item_id] = (bagged[g.item_id] ?? 0) + 1;
  view.innerHTML = `
    ${sectionHeader("Store", "Buy from the shop, or trade with other players on the market.")}
    <div class="toggle" role="group" aria-label="Store section">
      <button data-mode="shop" aria-pressed="${mode === "shop"}">Shop</button>
      <button data-mode="market" aria-pressed="${mode === "market"}">Market</button>
    </div>
    ${resultBanner(last)}
    ${mode === "shop" ? shopHtml(items, owned, bagged) : marketHtml(items, owned, listings, bagged)}`;

  const run = (btn, name, args) => async () => {
    const r = await act(btn, () => rpc(name, args));
    if (r) last = { tone: "good", text: r.message };
    await render(view);
  };
  for (const btn of view.querySelectorAll("[data-mode]")) {
    btn.onclick = () => { mode = btn.dataset.mode; last = null; render(view); };
  }
  for (const btn of view.querySelectorAll("[data-buy]")) btn.onclick = run(btn, "buy_item", { item_id: btn.dataset.buy, qty: Number(btn.dataset.qty ?? 1) });
  for (const btn of view.querySelectorAll("[data-equip]")) btn.onclick = run(btn, "equip_item", { item_id: btn.dataset.equip });
  for (const btn of view.querySelectorAll("[data-use]")) btn.onclick = run(btn, "use_item", { item_id: btn.dataset.use });
  for (const btn of view.querySelectorAll("[data-buy-listing]")) btn.onclick = run(btn, "buy_listing", { listing_id: Number(btn.dataset.buyListing) });
  for (const btn of view.querySelectorAll("[data-cancel-listing]")) btn.onclick = run(btn, "cancel_listing", { listing_id: Number(btn.dataset.cancelListing) });
  const sell = view.querySelector("#sellForm");
  if (mode === "market" && sell.sellItem) {
    sell.sellItem.onchange = () => { sell.sellPrice.value = items[sell.sellItem.value].price; };
    sell.onsubmit = async (e) => {
      e.preventDefault();
      await run(e.submitter, "list_item", { item_id: sell.sellItem.value, price: Number(sell.sellPrice.value) })();
    };
  }
}
