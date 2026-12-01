import { supabase, rpc, select } from "../api.js";
import { game, lockdown } from "../state.js";
import { esc, money, act, timer, sectionHeader, resultBanner } from "../ui.js";

let last = null;

function setResult(r, tone = "good") {
  if (r) last = { tone: r.success === false ? "bad" : tone, text: r.message };
}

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

// Turf list. Raid buttons only when the player is in a gang and free to act.
function turfSection(turf, odds, gangs) {
  const tags = Object.fromEntries(gangs.map((g) => [g.id, g.tag]));
  const lock = lockdown(game.me);
  const reason = !game.me.gang_id ? "Join a gang to raid"
    : lock ? "Locked up" : game.me.energy < 25 ? "Need 25 energy" : "";
  return `
    <section class="shelf">
      <h4>Turf</h4>
      <p class="hint">Each part of the prison pays its gang every hour, straight into the gang bank. Raiding costs 25 energy; a failed raid costs 30% of your health. Taken turf is protected for 30 minutes.</p>
      <ul class="rows">${turf.map((t) => {
        const mine = t.owner_gang_id && t.owner_gang_id === game.me.gang_id;
        const protectedNow = t.protected_until && new Date(t.protected_until) > Date.now();
        const o = odds[t.id];
        const blocked = reason || (mine ? "Your gang holds this" : protectedNow ? "Protected" : "");
        return `
        <li class="row ${mine ? "held" : ""}">
          <span class="gang-tag ${t.owner_gang_id ? "" : "unclaimed"}">${t.owner_gang_id ? esc(tags[t.owner_gang_id]) : "—"}</span>
          <div class="row-main">
            <strong>${esc(t.name)}</strong>
            <span>${esc(t.description)}</span>
            <dl class="facts">
              <div><dt>Pays</dt><dd>${money(t.income_per_hour)} / hour</dd></div>
              <div><dt>Held by</dt><dd>${t.owner_gang_id ? (mine ? "Your gang" : esc(tags[t.owner_gang_id])) : "The guards"}</dd></div>
              ${o && !mine ? `<div><dt>Your odds</dt><dd>${o.chance}%</dd></div>` : ""}
              ${protectedNow ? `<div><dt>Protected</dt><dd>${timer(t.protected_until)}</dd></div>` : ""}
            </dl>
          </div>
          <div class="row-action">
            <button class="primary" data-raid="${t.id}" ${blocked ? "disabled" : ""}>Raid</button>
            ${blocked ? `<small>${blocked}</small>` : ""}
          </div>
        </li>`;
      }).join("")}</ul>
    </section>`;
}

async function loadTurf() {
  const [turf, gangs, oddsRows] = await Promise.all([
    select(supabase.from("territories").select("*").order("sort")),
    select(supabase.from("gangs").select("id, tag")),
    game.me.gang_id ? rpc("raid_odds") : Promise.resolve([]),
  ]);
  return { turf, gangs, odds: Object.fromEntries(oddsRows.map((o) => [o.territory_id, o])) };
}

async function myGang(view) {
  const collected = await rpc("collect_turf");
  const [gang, members, turfData] = await Promise.all([
    select(supabase.from("gang_standings").select("*").eq("id", game.me.gang_id).single()),
    select(supabase.from("players").select("id, name, avatar_url, level").eq("gang_id", game.me.gang_id)
      .order("level", { ascending: false })),
    loadTurf(),
  ]);
  const leader = gang.leader_id === game.me.id;
  const held = turfData.turf.filter((t) => t.owner_gang_id === gang.id);
  view.innerHTML = `
    ${sectionHeader("Gangs", "Hold turf, fill the bank and climb the gang rankings together.")}
    ${resultBanner(last)}
    <div class="gang-banner">
      <span class="gang-tag big">${esc(gang.tag)}</span>
      <div>
        <h4>${esc(gang.name)}</h4>
        <dl class="facts">
          <div><dt>Members</dt><dd>${gang.members}</dd></div>
          <div><dt>Total level</dt><dd>${gang.total_level}</dd></div>
          <div><dt>Turf</dt><dd>${held.length}, ${money(held.reduce((s, t) => s + t.income_per_hour, 0))} / hour</dd></div>
        </dl>
      </div>
    </div>
    <form class="bank" id="bank">
      <div class="bank-total"><span>Gang bank</span><strong>${money(gang.bank)}</strong>
        ${collected > 0 ? `<span class="bank-earned">+${money(collected)} from turf just now</span>` : ""}</div>
      <div class="bank-move">
        <label class="visually-hidden" for="bankAmount">Amount</label>
        <input id="bankAmount" name="amount" type="number" min="1" value="100">
        <button class="secondary" value="deposit">Deposit</button>
        ${leader ? `<button class="secondary" value="withdraw">Withdraw</button>` : ""}
      </div>
      <small>${leader ? "Anyone can deposit. Only you, the leader, can withdraw." : "Anyone can deposit. Only the leader can withdraw."}</small>
    </form>
    ${turfSection(turfData.turf, turfData.odds, turfData.gangs)}
    <section class="shelf">
      <h4>Members</h4>
      <ul class="rows">${members.map((p) => memberRow(p, gang.leader_id)).join("")}</ul>
      <div class="gang-leave">
        <button class="secondary" data-leave>Leave ${esc(gang.name)}</button>
        <small>${leader ? "As leader, the highest-level member takes over when you leave." : ""}</small>
      </div>
    </section>`;

  const bank = view.querySelector("#bank");
  bank.onsubmit = async (e) => {
    e.preventDefault();
    const fn = e.submitter.value === "withdraw" ? "withdraw_from_gang" : "deposit_to_gang";
    setResult(await act(e.submitter, () => rpc(fn, { amount: Number(bank.amount.value) })));
    await render(view);
  };
  const leave = view.querySelector("[data-leave]");
  leave.onclick = async () => {
    setResult(await act(leave, () => rpc("leave_gang")));
    await render(view);
  };
  bindRaids(view);
}

function bindRaids(view) {
  for (const btn of view.querySelectorAll("[data-raid]")) {
    btn.onclick = async () => {
      setResult(await act(btn, async () => {
        const r = await rpc("raid_territory", { territory_id: btn.dataset.raid });
        return { ...r, tone: r.success ? "good" : "bad" };
      }));
      await render(view);
    };
  }
}

async function noGang(view) {
  const [gangs, turfData] = await Promise.all([
    select(supabase.from("gang_standings").select("*").order("total_level", { ascending: false })),
    loadTurf(),
  ]);
  const canAfford = game.me.cash >= 5000;
  view.innerHTML = `
    ${sectionHeader("Gangs", "Run with a crew. Gangs hold turf that pays, and members can't attack each other.")}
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
    <section class="shelf">
      <h4>Join a gang</h4>
      ${gangs.length ? `<ul class="rows">${gangs.map((g) => `
        <li class="row">
          <span class="gang-tag">${esc(g.tag)}</span>
          <div class="row-main"><strong>${esc(g.name)}</strong>
            <span>${g.members} ${g.members === 1 ? "member" : "members"}, total level ${g.total_level}</span></div>
          <div class="row-action"><button class="primary" data-join="${g.id}">Join</button></div>
        </li>`).join("")}</ul>` : `<p class="empty">No gangs yet. Start the first one.</p>`}
    </section>
    ${turfSection(turfData.turf, turfData.odds, turfData.gangs)}`;

  const form = view.querySelector("#createGang");
  form.onsubmit = async (e) => {
    e.preventDefault();
    setResult(await act(e.submitter, () => rpc("create_gang", { gang_name: form.gangName.value, gang_tag: form.gangTag.value })));
    await render(view);
  };
  for (const btn of view.querySelectorAll("[data-join]")) {
    btn.onclick = async () => {
      setResult(await act(btn, () => rpc("join_gang", { gang_id: btn.dataset.join })));
      await render(view);
    };
  }
}

export async function render(view) {
  await (game.me.gang_id ? myGang(view) : noGang(view));
}
