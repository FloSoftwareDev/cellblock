import { supabase, rpc, select } from "../api.js";
import { game } from "../state.js";
import { esc, money, act, sectionHeader, resultBanner } from "../ui.js";

let last = null;

function memberRow(p, leaderId) {
  return `
    <li class="row">
      <div class="avatar">${p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(p.name[0])}</div>
      <div class="row-main">
        <button class="name-link" data-profile="${p.id}">${esc(p.name)}</button>
        <span>Level ${p.level}${p.id === leaderId ? ". Leader" : ""}${p.id === game.me.id ? ". You" : ""}</span>
      </div>
    </li>`;
}

async function myGang(view) {
  const [gang, members] = await Promise.all([
    select(supabase.from("gang_standings").select("*").eq("id", game.me.gang_id).single()),
    select(supabase.from("players").select("id, name, avatar_url, level").eq("gang_id", game.me.gang_id)
      .order("level", { ascending: false })),
  ]);
  view.innerHTML = `
    ${sectionHeader("Gangs", "Gang members can't attack each other. Climb the gang rankings together.")}
    ${resultBanner(last)}
    <div class="gang-banner">
      <span class="gang-tag big">${esc(gang.tag)}</span>
      <div>
        <h4>${esc(gang.name)}</h4>
        <dl class="facts">
          <div><dt>Members</dt><dd>${gang.members}</dd></div>
          <div><dt>Total level</dt><dd>${gang.total_level}</dd></div>
          <div><dt>Total cash</dt><dd>${money(gang.total_cash)}</dd></div>
        </dl>
      </div>
    </div>
    <ul class="rows">${members.map((p) => memberRow(p, gang.leader_id)).join("")}</ul>
    <div class="gang-leave">
      <button class="secondary" data-leave>Leave ${esc(gang.name)}</button>
      <small>${gang.leader_id === game.me.id ? "As leader, the highest-level member takes over when you leave." : ""}</small>
    </div>`;
  const leave = view.querySelector("[data-leave]");
  leave.onclick = async () => {
    const r = await act(leave, () => rpc("leave_gang"));
    if (r) last = { tone: "good", text: r.message };
    await render(view);
  };
}

async function noGang(view) {
  const gangs = await select(supabase.from("gang_standings").select("*").order("total_level", { ascending: false }));
  const canAfford = game.me.cash >= 5000;
  view.innerHTML = `
    ${sectionHeader("Gangs", "Run with a crew. Gang members can't attack each other.")}
    ${resultBanner(last)}
    <form class="gang-form" id="createGang">
      <h4>Start a gang</h4>
      <div class="gang-fields">
        <label>Name <input name="gangName" required minlength="3" maxlength="24" placeholder="Night Shift"></label>
        <label>Tag <input name="gangTag" required minlength="2" maxlength="4" placeholder="NS" class="tag-input"></label>
      </div>
      <div class="gang-submit">
        <button class="primary" ${canAfford ? "" : "disabled"}>Start for $5,000</button>
        <small>${canAfford ? "Tags are 2 to 4 letters or digits." : `You need ${money(5000 - game.me.cash)} more.`}</small>
      </div>
    </form>
    <h4 class="list-title">Join a gang</h4>
    ${gangs.length ? `<ul class="rows">${gangs.map((g) => `
      <li class="row">
        <span class="gang-tag">${esc(g.tag)}</span>
        <div class="row-main"><strong>${esc(g.name)}</strong>
          <span>${g.members} ${g.members === 1 ? "member" : "members"}, total level ${g.total_level}</span></div>
        <div class="row-action"><button class="primary" data-join="${g.id}">Join</button></div>
      </li>`).join("")}</ul>` : `<p class="empty">No gangs yet. Start the first one.</p>`}`;

  const form = view.querySelector("#createGang");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const r = await act(e.submitter, () => rpc("create_gang", { gang_name: form.gangName.value, gang_tag: form.gangTag.value }));
    if (r) last = { tone: "good", text: r.message };
    await render(view);
  };
  for (const btn of view.querySelectorAll("[data-join]")) {
    btn.onclick = async () => {
      const r = await act(btn, () => rpc("join_gang", { gang_id: btn.dataset.join }));
      if (r) last = { tone: "good", text: r.message };
      await render(view);
    };
  }
}

export async function render(view) {
  await (game.me.gang_id ? myGang(view) : noGang(view));
}
