import { rpc } from "../api.js";
import { esc, money, act, sectionHeader } from "../ui.js";

function trend(index) {
  const pct = Math.round((index - 1) * 100);
  return pct === 0 ? "at list price" : pct > 0 ? `${pct}% above list price` : `${-pct}% below list price`;
}

export async function render(view) {
  const m = await rpc("realty_market");
  const pending = m.holdings.reduce((s, h) => s + h.pending, 0);
  view.innerHTML = `
    ${sectionHeader("Realtor", "Every house in the suburbs is for sale until someone buys it. Rent is 0.8% of the list price a day, piling up for at most 3 days. Or live in one: naps there restore twice as much, but it earns no rent.")}
    <dl class="facts bank-balance">
      <div><dt>Housing market today</dt><dd>${trend(m.index)}</dd></div>
      <div><dt>Rent waiting</dt><dd>${money(pending)}</dd></div>
    </dl>
    ${m.holdings.length ? `
      <section class="shelf">
        <div class="tank-head">
          <h4>Your properties (${m.holdings.length} of 10)</h4>
          <button class="primary" data-collect ${pending ? "" : "disabled"}>Collect ${money(pending)}</button>
        </div>
        <ul class="rows">${m.holdings.map((h) => `
          <li class="row">
            <div class="row-main">
              <strong>${esc(h.address)}${h.home ? ` <span class="gang-tag">HOME</span>` : ""}</strong>
              <span>${esc(h.name)}. Paid ${money(h.paid)}. ${h.home ? "You live here." : `Rent waiting: ${money(h.pending)}.`}</span>
            </div>
            <div class="row-action">
              <button class="secondary" data-home="${h.home ? "" : h.id}">${h.home ? "Move out" : "Live here"}</button>
              <button class="secondary" data-sell="${h.id}">Sell for ${money(h.value)}</button>
            </div>
          </li>`).join("")}</ul>
      </section>` : ""}
    <section class="shelf">
      <h4>Houses</h4>
      <p class="hint">Prices move with the housing market every day. Selling pays today's price minus 5%. Walk over to a house's sign to see it up close.</p>
      <ul class="rows">${m.plots.map((p) => `
        <li class="row">
          <div class="row-main">
            <strong>${esc(p.address)}</strong>
            <span>${esc(p.name)}. ${esc(p.description)}</span>
            <dl class="facts"><div><dt>Rent</dt><dd>${money(p.rent)} a day</dd></div></dl>
          </div>
          <div class="row-action">${p.owner
            ? `<button class="secondary" disabled>${p.mine ? "Yours" : "Sold"}</button><small>${p.mine ? "" : `Owned by ${esc(p.owner)}`}</small>`
            : `<button class="primary" data-buy="${p.id}">Buy ${money(p.price)}</button>`}</div>
        </li>`).join("")}</ul>
    </section>`;

  const run = (btn, name, args) => async () => { if (await act(btn, () => rpc(name, args))) render(view); };
  const collect = view.querySelector("[data-collect]");
  if (collect) collect.onclick = run(collect, "collect_rent", {});
  for (const btn of view.querySelectorAll("[data-buy]")) btn.onclick = run(btn, "buy_property", { plot_id: btn.dataset.buy });
  for (const btn of view.querySelectorAll("[data-sell]")) btn.onclick = run(btn, "sell_property", { holding_id: Number(btn.dataset.sell) });
  for (const btn of view.querySelectorAll("[data-home]")) {
    btn.onclick = run(btn, "move_in", { holding_id: btn.dataset.home ? Number(btn.dataset.home) : null });
  }
}
