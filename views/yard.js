import { supabase, rpc, select } from "../api.js";
import { game, lockdown, dailyReadyAt } from "../state.js";
import { esc, money, timer, act, toast, sectionHeader, lockdownPanel } from "../ui.js";

const STEPS = [
  { section: "crimes", title: "Commit a crime", text: "Earn your first cash and xp. Pickpocketing is the safest start." },
  { section: "gym", title: "Train a stat", text: "Strength, defense and speed decide who wins a fight." },
  { section: "fight", title: "Pick a fight", text: "Beat another inmate and take 10% of their cash." },
];
const MESSAGE_SELECT = "id, body, created_at, player:players(id, name, avatar_url, gang:gangs!players_gang_id_fkey(tag))";
let channel = null;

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

function messageItem(m) {
  const time = new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `
    <li class="${m.player.id === game.me.id ? "mine" : ""}">
      <div class="msg-head">
        <button class="name-link" data-profile="${m.player.id}">${esc(m.player.name)}</button>
        ${m.player.gang ? `<span class="gang-tag">${esc(m.player.gang.tag)}</span>` : ""}
        <time datetime="${m.created_at}">${time}</time>
      </div>
      <p>${esc(m.body)}</p>
    </li>`;
}

function scrollToBottom(list) {
  list.scrollTop = list.scrollHeight;
}

// Live chat: new messages arrive through Supabase Realtime while the Yard is open.
function subscribe(list) {
  channel = supabase.channel("yard-chat")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, async (change) => {
      const m = await select(supabase.from("messages").select(MESSAGE_SELECT).eq("id", change.new.id).single());
      list.querySelector(".empty")?.remove();
      list.insertAdjacentHTML("beforeend", messageItem(m));
      scrollToBottom(list);
    })
    .subscribe();
}

export function leave() {
  if (channel) supabase.removeChannel(channel);
  channel = null;
}

export async function render(view, { go }) {
  leave();
  const [messages, events] = await Promise.all([
    select(supabase.from("messages").select(MESSAGE_SELECT).order("created_at", { ascending: false }).limit(50)),
    select(supabase.from("events").select("text, created_at").order("created_at", { ascending: false }).limit(20)),
  ]);
  const lock = lockdown(game.me);
  view.innerHTML = `
    ${sectionHeader("Yard", "Talk to the block and keep track of what's happened to you.")}
    ${lock ? lockdownPanel(lock) : ""}
    ${events.length ? "" : `
      <div class="welcome">
        <h4>Welcome to the block, ${esc(game.me.name)}</h4>
        <p>You start with $500 and nothing else. Here's how to get going:</p>
        <ol class="steps">${STEPS.map((s) => `
          <li><button class="step" data-go="${s.section}"><strong>${s.title}</strong><span>${s.text}</span></button></li>`).join("")}
        </ol>
      </div>`}
    ${rationCard()}
    <div class="yard-grid">
      <section class="chat" aria-label="Yard chat">
        <h4>Yard chat</h4>
        <ol class="messages">${messages.length ? messages.reverse().map(messageItem).join("")
          : `<li class="empty">Nobody's talking yet. Say something.</li>`}</ol>
        <form class="chat-form" id="chatForm">
          <label class="visually-hidden" for="chatBody">Message</label>
          <input id="chatBody" name="body" maxlength="300" autocomplete="off" placeholder="Say something to the block">
          <button class="primary">Send</button>
        </form>
      </section>
      <section class="history" aria-label="Your history">
        <h4>Your history</h4>
        ${events.length ? `<ol class="feed">${events.map((e) => `
          <li><time datetime="${e.created_at}">${new Date(e.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time>${esc(e.text)}</li>`).join("")}</ol>`
          : `<p class="empty">Nothing yet.</p>`}
      </section>
    </div>`;

  const list = view.querySelector(".messages");
  scrollToBottom(list);
  subscribe(list);

  for (const btn of view.querySelectorAll("[data-go]")) btn.onclick = () => go(btn.dataset.go);
  const claim = view.querySelector("[data-claim]");
  if (claim) claim.onclick = async () => { await act(claim, () => rpc("claim_daily")); await render(view, { go }); };

  const form = view.querySelector("#chatForm");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = form.body.value;
    if (!body.trim()) return;
    try {
      await rpc("send_message", { body });
      form.body.value = "";
    } catch (err) {
      toast(err.message, "bad");
    }
  };
}
