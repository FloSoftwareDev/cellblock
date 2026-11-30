import { rpc } from "../api.js";
import { game, lockdown } from "../state.js";
import { act, sectionHeader, lockdownPanel, resultBanner } from "../ui.js";

const STATS = {
  strength: "How hard you hit.",
  defense: "How much damage you shrug off.",
  speed: "Who swings first, and how often you dodge.",
};
let last = null;

export function render(view) {
  const me = game.me;
  const lock = lockdown(me);
  const most = Math.floor(me.energy / 5);
  view.innerHTML = `
    ${sectionHeader("Gym", "Each session costs 5 energy and adds 1 to a stat.")}
    ${lock ? lockdownPanel(lock) : resultBanner(last)}
    <ul class="rows">${Object.entries(STATS).map(([stat, text]) => `
      <li class="row">
        <div class="row-main">
          <strong>${stat[0].toUpperCase() + stat.slice(1)} <span class="stat-now">${me[stat]}</span></strong>
          <span>${text}</span>
        </div>
        <div class="row-action">
          <div class="stepper">
            <label for="s-${stat}">Sessions</label>
            <input id="s-${stat}" type="number" min="1" max="${Math.max(1, most)}" value="${Math.max(1, most)}" data-sessions="${stat}" ${most && !lock ? "" : "disabled"}>
          </div>
          <button class="primary" data-train="${stat}" ${most && !lock ? "" : "disabled"}>Train</button>
          <small>${most ? `Up to ${most} sessions` : "Need 5 energy"}</small>
        </div>
      </li>`).join("")}</ul>`;
  for (const btn of view.querySelectorAll("[data-train]")) {
    btn.onclick = async () => {
      const stat = btn.dataset.train;
      const sessions = Number(view.querySelector(`[data-sessions=${stat}]`).value);
      const r = await act(btn, () => rpc("train", { stat, sessions }));
      if (r) last = { tone: "good", text: r.message };
      render(view);
    };
  }
}
