import { supabase, rpc, select } from "../api.js";
import { game, lockdown } from "../state.js";
import { esc, money, act, sectionHeader } from "../ui.js";

function status(p) {
  const lock = lockdown(p);
  if (lock) return lock.kind === "solitary" ? "In jail" : "In hospital";
  return "Free";
}

function playerRow(p) {
  return `
    <li class="row admin-row">
      <div class="row-main">
        <strong>${esc(p.name)} ${p.is_admin ? `<span class="gang-tag">ADMIN</span>` : ""}</strong>
        <dl class="facts">
          <div><dt>Level</dt><dd>${p.level}</dd></div>
          <div><dt>Cash</dt><dd>${money(p.cash)}</dd></div>
          <div><dt>Bank</dt><dd>${money(p.savings)}</dd></div>
          <div><dt>Energy</dt><dd>${p.energy}/${p.max_energy}</dd></div>
          <div><dt>Health</dt><dd>${p.hp}/${p.max_hp}</dd></div>
          <div><dt>Status</dt><dd>${status(p)}</dd></div>
        </dl>
      </div>
      <div class="admin-actions">
        <form class="admin-cash" data-cash="${p.id}">
          <input name="amount" type="number" step="1" value="1000" aria-label="Amount for ${esc(p.name)}">
          <button class="primary" value="give">Give</button>
          <button class="secondary" value="take">Take</button>
        </form>
        <div class="admin-buttons">
          <button class="secondary" data-release-player="${p.id}" ${lockdown(p) ? "" : "disabled"}>Release</button>
          <button class="secondary" data-refill="${p.id}">Refill</button>
          ${p.id === game.me.id ? "" : `<button class="secondary" data-admin="${p.id}" data-value="${!p.is_admin}">${p.is_admin ? "Remove admin" : "Make admin"}</button>`}
        </div>
      </div>
    </li>`;
}

export async function render(view) {
  const [players, [settings], log] = await Promise.all([
    select(supabase.from("players")
      .select("id, name, level, cash, energy, max_energy, hp, max_hp, solitary_until, infirmary_until, savings, is_admin")
      .order("name")),
    select(supabase.from("settings").select("casino_open, min_bet, max_bet")),
    select(supabase.from("admin_log").select("text, created_at").order("created_at", { ascending: false }).limit(20)),
  ]);

  view.innerHTML = `
    ${sectionHeader("Admin", "Admin tools. Every action here is logged.")}
    <form class="sell-form" id="casinoSettings">
      <h4>Casino</h4>
      <div class="sell-fields">
        <label class="check"><input type="checkbox" name="open" ${settings.casino_open ? "checked" : ""}> Open</label>
        <label>Minimum bet <input name="minBet" type="number" min="1" value="${settings.min_bet}"></label>
        <label>Maximum bet <input name="maxBet" type="number" min="1" value="${settings.max_bet}"></label>
        <button class="primary">Save</button>
      </div>
      <small>Applies to blackjack, video poker, roulette, slots and dice.</small>
    </form>
    <form class="sell-form" id="giveAll">
      <h4>Give everyone cash</h4>
      <div class="sell-fields">
        <label>Amount <input name="amount" type="number" min="1" value="1000"></label>
        <button class="primary">Give to all ${players.length} players</button>
      </div>
    </form>
    <section class="shelf">
      <h4>Players</h4>
      <ul class="rows">${players.map(playerRow).join("")}</ul>
    </section>
    <section class="shelf">
      <h4>Recent admin actions</h4>
      ${log.length ? `<ul class="admin-log">${log.map((l) =>
        `<li><time>${new Date(l.created_at).toLocaleString()}</time> ${esc(l.text)}</li>`).join("")}</ul>`
        : `<p class="empty">Nothing yet.</p>`}
    </section>`;

  const run = (btn, name, args) => async () => {
    if (await act(btn, () => rpc(name, args))) await render(view);
  };

  const casino = view.querySelector("#casinoSettings");
  casino.onsubmit = (e) => {
    e.preventDefault();
    run(e.submitter, "admin_set_casino",
      { open: casino.open.checked, min_bet: Number(casino.minBet.value), max_bet: Number(casino.maxBet.value) })();
  };
  const all = view.querySelector("#giveAll");
  all.onsubmit = (e) => {
    e.preventDefault();
    run(e.submitter, "admin_grant_cash_all", { amount: Number(all.amount.value) })();
  };
  for (const form of view.querySelectorAll("[data-cash]")) {
    form.onsubmit = (e) => {
      e.preventDefault();
      const amount = Math.abs(Number(form.amount.value));
      run(e.submitter, "admin_grant_cash",
        { target_id: form.dataset.cash, amount: e.submitter.value === "take" ? -amount : amount })();
    };
  }
  for (const btn of view.querySelectorAll("[data-release-player]")) btn.onclick = run(btn, "admin_release", { target_id: btn.dataset.releasePlayer });
  for (const btn of view.querySelectorAll("[data-refill]")) btn.onclick = run(btn, "admin_refill", { target_id: btn.dataset.refill });
  for (const btn of view.querySelectorAll("[data-admin]")) {
    btn.onclick = run(btn, "admin_set_admin", { target_id: btn.dataset.admin, value: btn.dataset.value === "true" });
  }
}
