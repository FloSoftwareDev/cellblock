import { supabase, select } from "../api.js";
import { game, loadItems } from "../state.js";
import { esc, money, sectionHeader } from "../ui.js";

const RARITY = ["Common", "Uncommon", "Rare", "Legendary"];
const SPOTS = { drain: "storm drain", pond: "koi pond", lake: "lake", sea: "sea" };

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
  const recordFor = Object.fromEntries(records.map((r) => [r.fish_id, r]));

  view.innerHTML = `
    ${sectionHeader("Fish tank", "Fish at the storm drain in the alley, the koi pond in the park, the lake or the sea off the boardwalk; each has its own fish. Your catch swims here until you sell it at the fish market by the lake. Rain, fog and storms make the fish bite better.")}
    <div class="tackle">
      <div><span>Rod</span><strong>${rod ? `${esc(rod.name)} (+${rod.luck}% luck)` : "None equipped"}</strong></div>
      <div><span>Bait</span><strong>${bait.length ? bait.map((b) => `${esc(items[b.item_id].name)} × ${b.qty}`).join(", ") : "None"}</strong></div>
      <button class="secondary" data-shop>Get rods and bait</button>
    </div>
    <section class="shelf">
      <div class="tank-head">
        <h4>Your catch</h4>
        ${inTank.length ? `<button class="primary" data-market>Sell at the fish market</button>` : ""}
      </div>
      ${inTank.length ? `<ul class="rows">${inTank.map((g) => `
        <li class="row">
          <span class="rarity r${g.f.rarity}">${RARITY[g.f.rarity]}</span>
          <div class="row-main">
            <strong>${esc(g.f.name)} × ${g.count}</strong>
            <span>Biggest ${g.best} kg. Worth about ${money(g.value)}, depending on the market.</span>
          </div>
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
            <strong>${esc(f.name)}${f.night ? " 🌙" : ""}</strong>
            <span>${r ? `${r.kg} kg, caught by <button class="name-link" data-profile="${r.player_id}">${esc(r.holder.name)}</button>` : "Nobody has caught one yet"}.
              Found at the ${f.spots.map((s) => SPOTS[s]).join(", ")}${f.night ? ", only from 10 PM to 6 AM" : ""}.</span>
          </div>
        </li>`;
      }).join("")}</ul>
    </section>`;

  view.querySelector("[data-shop]").onclick = () => go("commissary");
  const market = view.querySelector("[data-market]");
  if (market) market.onclick = () => go("market");
}
