import { supabase, rpc, select } from "../api.js";
import { game, lockdown } from "../state.js";
import { esc, money, act, sectionHeader, lockdownPanel, resultBanner } from "../ui.js";

let crimes = null;
let last = null;

export async function render(view) {
  crimes ??= await select(supabase.from("crimes").select("*").order("sort"));
  const me = game.me;
  const lock = lockdown(me);
  view.innerHTML = `
    ${sectionHeader("Hustle board", "Jobs pinned up by the block's fixers. Spend energy for cash and xp; get caught and you sit in solitary.")}
    ${lock ? lockdownPanel(lock) : resultBanner(last)}
    <ul class="rows">${crimes.map((c) => {
      const chance = Math.min(95, Math.round((c.success_chance + (me.level - c.min_level) * 0.01) * 100));
      const reason = me.level < c.min_level ? `Unlocks at level ${c.min_level}`
        : me.energy < c.energy_cost ? `Need ${c.energy_cost} energy` : "";
      return `
      <li class="row ${me.level < c.min_level ? "locked" : ""}">
        <div class="row-main">
          <strong>${esc(c.name)}</strong>
          <span>${esc(c.description)}</span>
          ${me.level < c.min_level ? "" : `<dl class="facts">
            <div><dt>Success</dt><dd>${chance}%</dd></div>
            <div><dt>Pays</dt><dd>${money(c.cash_min)}–${money(c.cash_max)}</dd></div>
            <div><dt>Xp</dt><dd>${c.xp}</dd></div>
            <div><dt>If caught</dt><dd>${c.solitary_minutes} min</dd></div>
          </dl>`}
        </div>
        <div class="row-action">
          <button class="primary" data-crime="${esc(c.id)}" ${reason || lock ? "disabled" : ""}>Commit</button>
          <small>${reason || `${c.energy_cost} energy`}</small>
        </div>
      </li>`;
    }).join("")}</ul>`;
  for (const btn of view.querySelectorAll("[data-crime]")) {
    btn.onclick = async () => {
      const r = await act(btn, () => rpc("commit_crime", { crime_id: btn.dataset.crime }));
      if (r) last = { tone: r.success ? "good" : "bad", text: r.message };
      render(view);
    };
  }
}
