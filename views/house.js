import { rpc } from "../api.js";
import { esc, money, act, sectionHeader } from "../ui.js";

// One house on the map, opened from its sign: buy it if it's for sale, or manage it if it's yours.
export async function render(view, { arg: plotId, enterHouse }) {
  const m = await rpc("realty_market");
  const plot = m.plots.find((p) => p.id === plotId);
  const holding = m.holdings.find((h) => h.plot_id === plotId);
  view.innerHTML = `
    ${sectionHeader(esc(plot.address), `${esc(plot.name)}. ${esc(plot.description)}`)}
    ${holding || !plot.owner ? `<button class="secondary" data-enter>${holding ? "Go inside" : "Look inside"}</button>` : ""}
    <dl class="facts bank-balance">
      <div><dt>Price today</dt><dd>${money(plot.price)}</dd></div>
      <div><dt>Rent</dt><dd>${money(plot.rent)} a day</dd></div>
      <div><dt>Owner</dt><dd>${plot.owner ? (plot.mine ? "You" : esc(plot.owner)) : "For sale"}</dd></div>
    </dl>
    ${!plot.owner ? `
      <button class="primary" data-buy>Buy for ${money(plot.price)}</button>
      <p class="hint">Rent piles up for at most 3 days; collect it here or at the realtor. Or live here: naps restore twice as much, but it earns no rent.</p>`
    : holding ? `
      <p class="hint">${holding.home ? "You live here." : `Rent waiting here: ${money(holding.pending)}.`}</p>
      <div class="buy-use">
        ${holding.pending ? `<button class="primary" data-collect>Collect all rent</button>` : ""}
        <button class="secondary" data-home>${holding.home ? "Move out" : "Live here"}</button>
        <button class="secondary" data-sell>Sell for ${money(holding.value)}</button>
      </div>`
    : `<p class="hint">${esc(plot.owner)} owns this house. Houses only come back on the market when their owner sells.</p>`}`;

  const enter = view.querySelector("[data-enter]");
  if (enter) enter.onclick = () => enterHouse({ plot, holding: holding ?? null });
  const run = (btn, name, args) => async () => { if (await act(btn, () => rpc(name, args))) render(view, { arg: plotId, enterHouse }); };
  const on = (selector, name, args) => { const btn = view.querySelector(selector); if (btn) btn.onclick = run(btn, name, args); };
  on("[data-buy]", "buy_property", { plot_id: plotId });
  on("[data-collect]", "collect_rent", {});
  on("[data-home]", "move_in", { holding_id: holding?.home ? null : holding?.id });
  on("[data-sell]", "sell_property", { holding_id: holding?.id });
}
