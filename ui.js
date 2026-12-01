import { game, refreshMe, releaseCost } from "./state.js";

export function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function money(n) {
  return `$${Number(n).toLocaleString()}`;
}

// "4:07" for a duration in milliseconds.
export function clock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

// A countdown the app ticks every second; the page refreshes when it reaches zero.
export function timer(until) {
  return `<span class="timer" data-until="${esc(until)}">${clock(new Date(until) - Date.now())}</span>`;
}

export function toast(message, tone = "info") {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.dataset.tone = tone;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 4000);
}

// Runs a server action from a button: shows it busy, reports the outcome, refreshes the player.
// Returns the action's result, or null when it failed.
export async function act(button, action) {
  const label = button.textContent;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = "Working…";
  try {
    const result = await action();
    if (result?.message) toast(result.message, result.tone ?? "good");
    return result;
  } catch (err) {
    toast(err.message, "bad");
    return null;
  } finally {
    button.removeAttribute("aria-busy");
    button.textContent = label;
    button.disabled = false;
    await refreshMe();
  }
}

export function sectionHeader(title, hint) {
  return `<header class="view-head"><h3>${title}</h3><p class="hint">${hint}</p></header>`;
}

// Big panel shown in place of actions while the player is in jail or hospital.
// The app wires up the [data-release] button for every screen.
export function lockdownPanel(lock) {
  const cost = releaseCost(game.me, lock);
  const copy = lock.kind === "solitary"
    ? { title: "Jail", text: "The cops caught you. You can't commit crimes, work, fight or gamble until you're let out. You can still nap, lift a guard's keys, or dig your way out from the loose tile in your cell.", pay: "Post bail" }
    : { title: "Hospital", text: "You lost a fight. You can't commit crimes, work, fight or gamble until you're patched up.", pay: "Pay the hospital" };
  return `
    <div class="lockdown ${lock.kind}">
      <div class="lockdown-title">${copy.title}</div>
      <div class="lockdown-timer">${timer(lock.until)}</div>
      <p>${copy.text}</p>
      <div class="lockdown-pay">
        <button class="primary" data-release>${copy.pay}</button>
        <span>${money(cost)} to get out now. Food and medical supplies still work.</span>
      </div>
    </div>`;
}

export function resultBanner(result) {
  if (!result) return "";
  return `<div class="result ${result.tone}" role="status">${esc(result.text)}</div>`;
}
