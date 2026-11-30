import { supabase, select } from "../api.js";
import { game } from "../state.js";
import { esc, money, sectionHeader } from "../ui.js";

let by = "level";

export async function render(view) {
  let query = supabase.from("players").select("id, name, avatar_url, level, cash");
  for (const col of by === "level" ? ["level", "xp"] : ["cash"]) query = query.order(col, { ascending: false });
  const players = await select(query.limit(25));
  view.innerHTML = `
    ${sectionHeader("Rankings", "The top 25 inmates on the block.")}
    <div class="toggle" role="group" aria-label="Rank by">
      <button data-by="level" aria-pressed="${by === "level"}">Level</button>
      <button data-by="cash" aria-pressed="${by === "cash"}">Cash</button>
    </div>
    <ol class="ranks">${players.map((p, i) => `
      <li class="${p.id === game.me.id ? "you" : ""}">
        <span class="place">${i + 1}</span>
        <span class="avatar small">${p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(p.name[0])}</span>
        <span class="who">${esc(p.name)}${p.id === game.me.id ? " (you)" : ""}</span>
        <span class="score">${by === "level" ? `Level ${p.level}` : money(p.cash)}</span>
      </li>`).join("")}</ol>`;
  for (const btn of view.querySelectorAll("[data-by]")) {
    btn.onclick = () => { by = btn.dataset.by; render(view); };
  }
}
