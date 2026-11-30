import { rpc } from "../api.js";
import { game, lockdown } from "../state.js";
import { money, act, sectionHeader, lockdownPanel } from "../ui.js";

const REELS = { cherry: "🍒", lemon: "🍋", bar: "🟫", seven: "7️⃣", diamond: "💎" };
let reels = ["cherry", "seven", "diamond"];
let slotsOut = "";
let diceOut = "";
let under = 50;

export function render(view) {
  const lock = lockdown(game.me);
  if (lock) {
    view.innerHTML = `${sectionHeader("Casino", "Slots and dice, cash only.")}${lockdownPanel(lock)}`;
    return;
  }
  view.innerHTML = `
    ${sectionHeader("Casino", "Slots and dice, cash only. On average the house keeps about 5%.")}
    <div class="tables">
      <form class="table" id="slots">
        <h4>Slots</h4>
        <div class="reels" aria-live="polite">${reels.map((s) => `<span>${REELS[s]}</span>`).join("")}</div>
        <p class="hint">Three of a kind pays: 🍒 or 🍋 9×, 🟫 25×, 7️⃣ 75×, 💎 300×.</p>
        <div class="bet"><label for="slotsBet">Bet</label><input id="slotsBet" type="number" min="1" max="${game.me.cash}" value="10" name="bet"></div>
        <button class="primary">Spin</button>
        <p class="outcome">${slotsOut}</p>
      </form>
      <form class="table" id="dice">
        <h4>Dice</h4>
        <p class="hint">Roll 1–100. You win if the roll is at or under your number.</p>
        <div class="bet"><label for="diceBet">Bet</label><input id="diceBet" type="number" min="1" max="${game.me.cash}" value="10" name="bet"></div>
        <div class="bet"><label for="under">Roll under</label><input id="under" type="range" min="2" max="95" value="${under}" name="under"><output>${under}</output></div>
        <p class="odds-line"></p>
        <button class="primary">Roll</button>
        <p class="outcome">${diceOut}</p>
      </form>
    </div>`;
  const dice = view.querySelector("#dice");
  const showOdds = () => {
    under = Number(dice.under.value);
    dice.querySelector("output").textContent = under;
    dice.querySelector(".odds-line").textContent = `${under}% chance to win ${(95 / under).toFixed(2)}× your bet`;
  };
  dice.under.oninput = showOdds;
  showOdds();

  view.querySelector("#slots").onsubmit = async (e) => {
    e.preventDefault();
    const r = await act(e.submitter, () => rpc("play_slots", { bet: Number(e.target.bet.value) }));
    if (r) {
      reels = r.reels;
      slotsOut = r.net > 0 ? `You won ${money(r.net)}` : `You lost ${money(-r.net)}`;
    }
    render(view);
  };
  dice.onsubmit = async (e) => {
    e.preventDefault();
    const r = await act(e.submitter, () => rpc("play_dice", { bet: Number(dice.bet.value), target: under }));
    if (r) diceOut = `Rolled ${r.roll}. ${r.net > 0 ? `You won ${money(r.net)}` : `You lost ${money(-r.net)}`}`;
    render(view);
  };
}
