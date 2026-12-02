import { supabase, rpc, select } from "../api.js";
import { esc, money, act, sectionHeader, timer } from "../ui.js";

const RARITY = ["Common", "Uncommon", "Rare", "Legendary"];
const SPOTS = { drain: "the storm drain", pond: "the koi pond", lake: "the lake", sea: "the sea" };

function arrow(r) {
  return r.mult > r.prev ? `<span class="up">▲</span>` : r.mult < r.prev ? `<span class="down">▼</span>` : "";
}

export async function render(view) {
  const [m, fish] = await Promise.all([rpc("fish_market"), select(supabase.from("fish").select("id, name, rarity"))]);
  const fishById = Object.fromEntries(fish.map((f) => [f.id, f]));
  const kinds = [...new Set(m.quotes.map((q) => q.fish_id))].sort((a, b) => fishById[b].rarity - fishById[a].rarity);
  const quote = (vendor, fishId) => m.quotes.find((q) => q.vendor === vendor && q.fish_id === fishId);
  const vendorTotal = (vendor) => m.quotes.filter((q) => q.vendor === vendor).reduce((s, q) => s + Number(q.total), 0);

  view.innerHTML = `
    ${sectionHeader("Fish market", "Four vendors buy your catch. Prices change every 6 hours; shop around.")}
    <dl class="facts bank-balance">
      ${m.rarities.map((r) => `<div><dt>${RARITY[r.rarity]}</dt><dd>×${r.mult} ${arrow(r)}</dd></div>`).join("")}
      <div><dt>Prices change in</dt><dd>${timer(m.ends_at)}</dd></div>
    </dl>
    ${kinds.length ? "" : `<p class="empty">Your tank is empty. Catch something first.</p>`}
    ${m.vendors.map((v) => `
      <section class="shelf">
        <div class="tank-head">
          <h4>${esc(v.name)}</h4>
          ${kinds.length ? `<button class="primary" data-sell-all="${v.id}">Sell everything for ${money(vendorTotal(v.id))}</button>` : ""}
        </div>
        <p class="hint">${esc(v.description)}${v.wanted_spot ? ` Right now: 25% extra for fish from ${SPOTS[v.wanted_spot]}.` : ""}</p>
        ${kinds.length ? `<ul class="rows">${kinds.map((id) => {
          const q = quote(v.id, id);
          return `
          <li class="row">
            <span class="rarity r${fishById[id].rarity}">${RARITY[fishById[id].rarity]}</span>
            <div class="row-main"><strong>${esc(fishById[id].name)} × ${q.count}</strong></div>
            <div class="row-action"><button class="secondary" data-sell="${v.id}" data-fish="${id}">Sell for ${money(q.total)}</button></div>
          </li>`;
        }).join("")}</ul>` : ""}
      </section>`).join("")}`;

  const sell = (btn, vendor, fishId) => async () => {
    if (await act(btn, () => rpc("market_sell", { vendor_id: vendor, fish_id: fishId }))) render(view);
  };
  for (const btn of view.querySelectorAll("[data-sell-all]")) btn.onclick = sell(btn, btn.dataset.sellAll, null);
  for (const btn of view.querySelectorAll("[data-sell]")) btn.onclick = sell(btn, btn.dataset.sell, btn.dataset.fish);
}
