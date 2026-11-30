import { supabase, rpc, select } from "../api.js";
import { game, loadItems } from "../state.js";
import { esc, money, act, sectionHeader, resultBanner } from "../ui.js";

const GROUPS = [
  { kind: "weapon", title: "Weapons", hint: "One equipped at a time. Adds to your stats in fights." },
  { kind: "armor", title: "Armor", hint: "One equipped at a time. Adds to your defense in fights." },
  { kind: "food", title: "Food", hint: "Restores energy. Works even in solitary." },
  { kind: "medical", title: "Medical", hint: "Restores health. Works even in the infirmary." },
];
const BONUSES = [["strength", "Strength"], ["defense", "Defense"], ["speed", "Speed"], ["energy", "Energy"], ["heal", "Health"]];
let last = null;

function bonusFacts(item) {
  return BONUSES.filter(([key]) => item[key]).map(([key, label]) => `<div><dt>${label}</dt><dd>+${item[key]}</dd></div>`).join("");
}

function actions(item, owned) {
  const me = game.me;
  const equipped = me.weapon_id === item.id || me.armor_id === item.id;
  if (me.level < item.min_level) return `<button class="primary" disabled>Buy</button><small>Unlocks at level ${item.min_level}</small>`;
  if (item.kind === "weapon" || item.kind === "armor") {
    if (owned) return `<button class="${equipped ? "secondary" : "primary"}" data-equip="${item.id}">${equipped ? "Take off" : "Equip"}</button>
      <small>${equipped ? "Equipped" : "Owned"}</small>`;
    return `<button class="primary" data-buy="${item.id}" ${me.cash < item.price ? "disabled" : ""}>Buy ${money(item.price)}</button>
      <small>${me.cash < item.price ? `Need ${money(item.price - me.cash)} more` : "One per inmate"}</small>`;
  }
  return `
    <div class="buy-use">
      <button class="secondary" data-use="${item.id}" ${owned ? "" : "disabled"}>Use</button>
      <button class="primary" data-buy="${item.id}" ${me.cash < item.price ? "disabled" : ""}>Buy ${money(item.price)}</button>
    </div>
    <small>You have ${owned}</small>`;
}

export async function render(view) {
  const [items, inventory] = await Promise.all([
    loadItems(),
    select(supabase.from("inventory").select("item_id, qty")),
  ]);
  const owned = Object.fromEntries(inventory.map((row) => [row.item_id, row.qty]));
  view.innerHTML = `
    ${sectionHeader("Commissary", "Gear to win fights, food for energy and supplies to patch you up.")}
    ${resultBanner(last)}
    ${GROUPS.map((g) => `
      <section class="shelf">
        <h4>${g.title}</h4>
        <p class="hint">${g.hint}</p>
        <ul class="rows">${Object.values(items).filter((i) => i.kind === g.kind).map((i) => `
          <li class="row ${game.me.level < i.min_level ? "locked" : ""}">
            <div class="row-main">
              <strong>${esc(i.name)}</strong>
              <span>${esc(i.description)}</span>
              <dl class="facts">${bonusFacts(i)}</dl>
            </div>
            <div class="row-action">${actions(i, owned[i.id] ?? 0)}</div>
          </li>`).join("")}</ul>
      </section>`).join("")}`;

  const run = (btn, name, args) => async () => {
    const r = await act(btn, () => rpc(name, args));
    if (r) last = { tone: "good", text: r.message };
    await render(view);
  };
  for (const btn of view.querySelectorAll("[data-buy]")) btn.onclick = run(btn, "buy_item", { item_id: btn.dataset.buy, qty: 1 });
  for (const btn of view.querySelectorAll("[data-equip]")) btn.onclick = run(btn, "equip_item", { item_id: btn.dataset.equip });
  for (const btn of view.querySelectorAll("[data-use]")) btn.onclick = run(btn, "use_item", { item_id: btn.dataset.use });
}
