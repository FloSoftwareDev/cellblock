import { supabase, rpc, select } from "../api.js";
import { game, lockdown, dailyReadyAt } from "../state.js";
import { esc, money, timer, act, sectionHeader, lockdownPanel } from "../ui.js";

const STEPS = [
  { section: "crimes", title: "Commit a crime", text: "Earn your first cash and xp. Pickpocketing is the safest start." },
  { section: "gym", title: "Train a stat", text: "Strength, defense and speed decide who wins a fight." },
  { section: "fight", title: "Pick a fight", text: "Beat another inmate and take 10% of their cash." },
];

function rationCard() {
  const readyAt = dailyReadyAt(game.me);
  const ready = !readyAt || new Date(readyAt) <= Date.now();
  return `
    <div class="ration ${ready ? "ready" : ""}">
      <div><strong>Daily ration</strong>
        <span>${money(250 + 50 * game.me.level)} and +50 energy, once every 20 hours.</span></div>
      ${ready ? `<button class="primary" data-claim>Collect</button>` : `<span class="ration-wait">Next one in ${timer(readyAt)}</span>`}
    </div>`;
}

export async function render(view, { go }) {
  const events = await select(supabase.from("events").select("text, created_at")
    .order("created_at", { ascending: false }).limit(30));
  const lock = lockdown(game.me);
  view.innerHTML = `
    ${sectionHeader("Yard", "What's happened to you lately. Energy and health refill every 5 minutes.")}
    ${lock ? lockdownPanel(lock) : ""}
    ${rationCard()}
    ${events.length ? "" : `
      <div class="welcome">
        <h4>Welcome to the block, ${esc(game.me.name)}</h4>
        <p>You start with $500 and nothing else. Here's how to get going:</p>
        <ol class="steps">${STEPS.map((s) => `
          <li><button class="step" data-go="${s.section}"><strong>${s.title}</strong><span>${s.text}</span></button></li>`).join("")}
        </ol>
      </div>`}
    ${events.length ? `<ol class="feed">${events.map((e) => `
      <li><time datetime="${e.created_at}">${new Date(e.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time>${esc(e.text)}</li>`).join("")}</ol>` : ""}`;
  for (const btn of view.querySelectorAll("[data-go]")) btn.onclick = () => go(btn.dataset.go);
  const claim = view.querySelector("[data-claim]");
  if (claim) claim.onclick = async () => { await act(claim, () => rpc("claim_daily")); await render(view, { go }); };
}
