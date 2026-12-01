import { supabase, select } from "../api.js";
import { game } from "../state.js";
import { esc, money, sectionHeader } from "../ui.js";

const BOARDS = {
  level: { label: "Inmates by level", table: "players", order: ["level", "xp"], score: (r) => `Level ${r.level}` },
  cash: { label: "Inmates by cash", table: "players", order: ["cash"], score: (r) => money(r.cash) },
  anglers: { label: "Anglers", table: "players", order: ["fish_value_total"], score: (r) => `${r.fish_caught} fish, ${money(r.fish_value_total)}` },
  gangs: { label: "Gangs", table: "gang_standings", order: ["total_level"], score: (r) => `Total level ${r.total_level}` },
  crews: { label: "Fishing crews", table: "gang_standings", order: ["fishing_total"], score: (r) => `${money(r.fishing_total)} caught` },
};
let board = "level";

function inmateRow(p, i) {
  return `
    <li class="${p.id === game.me.id ? "you" : ""}">
      <span class="place">${i + 1}</span>
      <span class="avatar small">${p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(p.name[0])}</span>
      <span class="who"><button class="name-link" data-profile="${p.id}">${esc(p.name)}</button>${p.gang ? ` <span class="gang-tag">${esc(p.gang.tag)}</span>` : ""}${p.id === game.me.id ? " (you)" : ""}</span>
      <span class="score">${BOARDS[board].score(p)}</span>
    </li>`;
}

function gangRow(g, i) {
  return `
    <li class="${g.id === game.me.gang_id ? "you" : ""}">
      <span class="place">${i + 1}</span>
      <span class="gang-tag">${esc(g.tag)}</span>
      <span class="who">${esc(g.name)} <small>${g.members} ${g.members === 1 ? "member" : "members"}</small></span>
      <span class="score">${BOARDS[board].score(g)}</span>
    </li>`;
}

export async function render(view) {
  const b = BOARDS[board];
  let query = supabase.from(b.table).select(b.table === "players" ? "id, name, avatar_url, level, cash, fish_caught, fish_value_total, gang:gangs!players_gang_id_fkey(tag)" : "*");
  for (const col of b.order) query = query.order(col, { ascending: false });
  const rows = await select(query.limit(25));
  view.innerHTML = `
    ${sectionHeader("Notice board", "The top 25 on the block. Click a name to size them up or start a fight.")}
    <div class="toggle" role="group" aria-label="Ranking">
      ${Object.entries(BOARDS).map(([key, x]) => `<button data-board="${key}" aria-pressed="${key === board}">${x.label}</button>`).join("")}
    </div>
    ${rows.length ? `<ol class="ranks">${rows.map(b.table === "gang_standings" ? gangRow : inmateRow).join("")}</ol>`
      : `<p class="empty">${b.table === "gang_standings" ? "No gangs yet. Start one at the gang wall in the yard." : "Nobody here yet."}</p>`}`;
  for (const btn of view.querySelectorAll("[data-board]")) {
    btn.onclick = () => { board = btn.dataset.board; render(view); };
  }
}
