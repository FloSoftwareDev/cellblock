import { supabase, rpc, select } from "../api.js";
import { game } from "../state.js";
import { esc, toast, sectionHeader } from "../ui.js";

const MESSAGE_SELECT = "id, body, created_at, player:players(id, name, avatar_url, gang:gangs!players_gang_id_fkey(tag))";
let channel = null;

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

export async function render(view) {
  leave();
  const [messages, events] = await Promise.all([
    select(supabase.from("messages").select(MESSAGE_SELECT).order("created_at", { ascending: false }).limit(50)),
    select(supabase.from("events").select("text, created_at").order("created_at", { ascending: false }).limit(20)),
  ]);
  view.innerHTML = `
    ${sectionHeader("Yard chat", "Talk to the block. Your messages also pop up over your head on the map.")}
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
