import { supabase, rpc, select } from "../api.js";
import { game, loadItems } from "../state.js";
import { esc, money, act, sectionHeader, resultBanner } from "../ui.js";

const RARITY = ["Common", "Uncommon", "Rare", "Legendary"];
const SPOTS = { drain: "storm drain", pond: "koi pond", lake: "lake", sea: "sea" };
let last = null;

export async function render(view, { go }) {
  const [items, fish, catches, records, inventory] = await Promise.all([
    loadItems(),
    select(supabase.from("fish").select("*").order("sort")),
    select(supabase.from("catches").select("fish_id, kg, value")),
    select(supabase.from("fish_records").select("fish_id, kg, player_id, holder:players(name)")),
    select(supabase.from("inventory").select("item_id, qty")),
  ]);
  const rod = items[game.me.rod_id];
  const bait = inventory.filter((row) => items[row.item_id].kind === "bait" && row.qty > 0);
  const byFish = Object.fromEntries(fish.map((f) => [f.id, { f, count: 0, value: 0, best: 0 }]));
  for (const c of catches) {
    const g = byFish[c.fish_id];
    g.count += 1;
    g.value += Number(c.value);
    g.best = Math.max(g.best, Number(c.kg));
  }
  const inTank = Object.values(byFish).filter((g) => g.count);
  const total = inTank.reduce((s, g) => s + g.value, 0);
  const recordFor = Object.fromEntries(records.map((r) => [r.fish_id, r]));

  view.innerHTML = `
    ${sectionHeader("Fish tank", "Fish at the storm drain in the alley, the koi pond in the park, the lake or the sea off the boardwalk; each has its own fish. Your catch swims here until you sell it. Rain, fog and storms make the fish bite better.")}
    ${resultBanner(last)}
    <div class="tackle">
      <div><span>Rod</span><strong>${rod ? `${esc(rod.name)} (+${rod.luck}% luck)` : "None equipped"}</strong></div>
      <div><span>Bait</span><strong>${bait.length ? bait.map((b) => `${esc(items[b.item_id].name)} × ${b.qty}`).join(", ") : "None"}</strong></div>
      <button class="secondary" data-shop>Get rods and bait</button>
    </div>
    <section class="shelf">
      <div class="tank-head">
        <h4>Your catch</h4>
        ${inTank.length ? `<button class="primary" data-sell-all>Sell all for ${money(total)}</button>` : ""}
      </div>
      ${inTank.length ? `<ul class="rows">${inTank.map((g) => `
        <li class="row">
          <span class="rarity r${g.f.rarity}">${RARITY[g.f.rarity]}</span>
          <div class="row-main">
            <strong>${esc(g.f.name)} × ${g.count}</strong>
            <span>Biggest ${g.best} kg</span>
          </div>
          <div class="row-action"><button class="secondary" data-sell="${g.f.id}">Sell for ${money(g.value)}</button></div>
        </li>`).join("")}</ul>` : `<p class="empty">The tank is empty. Head to the water with a rod and some bait.</p>`}
    </section>
    <section class="shelf">
      <h4>Record board</h4>
      <p class="hint">The biggest of each kind ever caught, and where to find them.</p>
      <ul class="rows">${fish.map((f) => {
        const r = recordFor[f.id];
        return `
        <li class="row">
          <span class="rarity r${f.rarity}">${RARITY[f.rarity]}</span>
          <div class="row-main">
            <strong>${esc(f.name)}</strong>
            <span>${r ? `${r.kg} kg, caught by <button class="name-link" data-profile="${r.player_id}">${esc(r.holder.name)}</button>` : "Nobody has caught one yet"}.
              Found at the ${f.spots.map((s) => SPOTS[s]).join(", ")}.</span>
          </div>
        </li>`;
      }).join("")}</ul>
    </section>`;

  view.querySelector("[data-shop]").onclick = () => go("commissary");
  const sell = (btn, fishId) => async () => {
    const r = await act(btn, () => rpc("sell_fish", { fish_id: fishId }));
    if (r) last = { tone: "good", text: r.message };
    await render(view, { go });
  };
  const all = view.querySelector("[data-sell-all]");
  if (all) all.onclick = sell(all, null);
  for (const btn of view.querySelectorAll("[data-sell]")) btn.onclick = sell(btn, btn.dataset.sell);
}
