import { supabase, rpc, select } from "../api.js";
import { game, lockdown } from "../state.js";
import { esc, act, sectionHeader, lockdownPanel } from "../ui.js";

let last = null;

// Rough read on a matchup from total stats, so players can pick fights they can win.
function odds(me, them) {
  const ratio = (me.strength + me.defense + me.speed) / (them.strength + them.defense + them.speed);
  if (ratio > 1.25) return { label: "You're stronger", cls: "odds-good" };
  if (ratio < 0.8) return { label: "They're stronger", cls: "odds-bad" };
  return { label: "Even fight", cls: "odds-even" };
}

export async function render(view) {
  const me = game.me;
  const lock = lockdown(me);
  const players = await select(supabase.from("players")
    .select("id, name, avatar_url, level, strength, defense, speed, solitary_until, infirmary_until")
    .neq("id", me.id).order("level", { ascending: false }).limit(50));
  const blocked = lock ? "locked" : me.energy < 10 ? "Need 10 energy" : me.hp < me.max_hp / 4 ? "Too hurt to fight" : "";
  view.innerHTML = `
    ${sectionHeader("Fight", "Costs 10 energy. The loser hands over 10% of their cash and spends 15 minutes in the infirmary.")}
    ${lock ? lockdownPanel(lock) : ""}
    ${last ? `
      <div class="fight-result ${last.result}">
        <p class="verdict">${esc(last.message)}</p>
        <details><summary>Fight log (${last.rounds.length} swings)</summary>
          <ol class="fight-log">${last.rounds.map((r) => `<li>${esc(r)}</li>`).join("")}</ol></details>
      </div>` : ""}
    ${players.length ? `<ul class="rows">${players.map((p) => {
      const away = p.solitary_until && new Date(p.solitary_until) > Date.now() ? "In solitary"
        : p.infirmary_until && new Date(p.infirmary_until) > Date.now() ? "In the infirmary" : "";
      const o = odds(me, p);
      return `
      <li class="row ${away ? "locked" : ""}">
        <div class="avatar">${p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(p.name[0])}</div>
        <div class="row-main">
          <strong>${esc(p.name)}</strong>
          <span>Level ${p.level}. ${p.strength} strength, ${p.defense} defense, ${p.speed} speed.</span>
          <span class="odds ${o.cls}">${away || o.label}</span>
        </div>
        <div class="row-action">
          <button class="primary" data-attack="${p.id}" ${away || blocked ? "disabled" : ""}>Attack</button>
          ${blocked && blocked !== "locked" ? `<small>${blocked}</small>` : ""}
        </div>
      </li>`;
    }).join("")}</ul>` : `<p class="empty">No other inmates yet. Share the link with your clan.</p>`}`;
  for (const btn of view.querySelectorAll("[data-attack]")) {
    btn.onclick = async () => {
      const r = await act(btn, async () => {
        const res = await rpc("attack", { target_id: btn.dataset.attack });
        return { ...res, tone: res.result === "win" ? "good" : res.result === "loss" ? "bad" : "info" };
      });
      if (r) last = r;
      await render(view);
    };
  }
}
