import { rpc } from "../api.js";
import { game, lockdown } from "../state.js";
import { money, act, sectionHeader, lockdownPanel } from "../ui.js";

const REELS = { cherry: "🍒", lemon: "🍋", bar: "🟫", seven: "7️⃣", diamond: "💎" };
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["♠", "♥", "♦", "♣"];
const OUTCOMES = {
  blackjack: "Blackjack! Paid 3 to 2.",
  win: "You win.",
  push: "Push. Your bet is returned.",
  loss: "Dealer wins.",
  bust: "Bust. Over 21.",
};
let reels = ["cherry", "seven", "diamond"];
let slotsOut = "";
let diceOut = "";
let under = 50;
let finishedHand = null;
let lastSpin = null;
let rouletteKind = "red";

const ROULETTE_BETS = {
  red: "Red (pays 1 to 1)", black: "Black (pays 1 to 1)", odd: "Odd (pays 1 to 1)", even: "Even (pays 1 to 1)",
  low: "1 to 18 (pays 1 to 1)", high: "19 to 36 (pays 1 to 1)", dozen: "A dozen (pays 2 to 1)", number: "One number (pays 35 to 1)",
};

function rouletteTable() {
  const needsPick = rouletteKind === "dozen" || rouletteKind === "number";
  return `
    <form class="table roulette" id="roulette">
      <h4>Roulette</h4>
      <p class="hint">European wheel with a single zero.</p>
      <div class="roulette-body">
        <div class="wheel-result ${lastSpin ? lastSpin.color : "idle"}" aria-live="polite">${lastSpin ? lastSpin.spin : "?"}</div>
        <div class="roulette-controls">
          <div class="bet"><label for="rouletteKind">Bet on</label>
            <select id="rouletteKind" name="kind">${Object.entries(ROULETTE_BETS).map(([k, label]) =>
              `<option value="${k}" ${k === rouletteKind ? "selected" : ""}>${label}</option>`).join("")}</select></div>
          ${needsPick ? `<div class="bet"><label for="roulettePick">${rouletteKind === "dozen" ? "Dozen (1-3)" : "Number (0-36)"}</label>
            <input id="roulettePick" name="pick" type="number" min="${rouletteKind === "dozen" ? 1 : 0}" max="${rouletteKind === "dozen" ? 3 : 36}" value="${rouletteKind === "dozen" ? 1 : 17}"></div>` : ""}
          <div class="bet"><label for="rouletteBet">Bet</label><input id="rouletteBet" type="number" min="1" max="${game.me.cash}" value="10" name="bet"></div>
          <button class="primary">Spin</button>
        </div>
      </div>
      <p class="outcome ${lastSpin ? (lastSpin.net > 0 ? "won" : "lost") : ""}">${lastSpin
        ? `${lastSpin.spin} ${lastSpin.color}. ${lastSpin.net > 0 ? `You won ${money(lastSpin.net)}` : `You lost ${money(-lastSpin.net)}`}` : ""}</p>
    </form>`;
}

function card(c) {
  const suit = Math.floor(c / 13);
  return `<span class="card ${suit === 1 || suit === 2 ? "red" : ""}" aria-label="${RANKS[c % 13]} of ${["spades", "hearts", "diamonds", "clubs"][suit]}">
    <span>${RANKS[c % 13]}</span><span>${SUITS[suit]}</span></span>`;
}

function hand(label, cards, value, hidden) {
  return `
    <div class="hand">
      <div class="hand-label">${label} <strong>${value}</strong></div>
      <div class="cards">${cards.map(card).join("")}${hidden ? `<span class="card back" aria-label="Face-down card"></span>` : ""}</div>
    </div>`;
}

function blackjackTable(live) {
  const shown = live ?? finishedHand;
  return `
    <form class="table blackjack" id="blackjack">
      <h4>Blackjack</h4>
      <p class="hint">Get closer to 21 than the dealer without going over. Blackjack pays 3 to 2; the dealer stands on 17.</p>
      ${shown ? `
        <div class="hands">
          ${hand("Dealer", shown.dealer_cards, shown.dealer_value, !shown.finished)}
          ${hand("You", shown.player_cards, shown.player_value, false)}
        </div>` : ""}
      ${finishedHand && !live ? `<p class="outcome ${finishedHand.net > 0 ? "won" : finishedHand.net < 0 ? "lost" : ""}">
        ${OUTCOMES[finishedHand.outcome]} ${finishedHand.net > 0 ? `+${money(finishedHand.net)}` : finishedHand.net < 0 ? `−${money(-finishedHand.net)}` : ""}</p>` : ""}
      ${live ? `
        <div class="bj-actions">
          <button class="primary" value="hit">Hit</button>
          <button class="secondary" value="stand">Stand</button>
          <small>Bet ${money(live.bet)}</small>
        </div>` : `
        <div class="bj-actions">
          <div class="bet"><label for="bjBet">Bet</label><input id="bjBet" type="number" min="1" max="${game.me.cash}" value="${finishedHand?.bet ?? 10}" name="bet"></div>
          <button class="primary" value="deal">Deal</button>
        </div>`}
    </form>`;
}

export async function render(view) {
  const lock = lockdown(game.me);
  if (lock) {
    view.innerHTML = `${sectionHeader("Casino", "Blackjack, roulette, slots and dice, cash only.")}${lockdownPanel(lock)}`;
    return;
  }
  const live = await rpc("blackjack_state");
  view.innerHTML = `
    ${sectionHeader("Casino", "Blackjack, roulette, slots and dice, cash only. On average the house keeps a few percent.")}
    ${blackjackTable(live)}
    <div class="tables">
      ${rouletteTable()}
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

  const blackjack = view.querySelector("#blackjack");
  blackjack.onsubmit = async (e) => {
    e.preventDefault();
    const move = e.submitter.value;
    const r = await act(e.submitter, () => move === "deal" ? rpc("blackjack_deal", { bet: Number(blackjack.bet.value) })
      : rpc(move === "hit" ? "blackjack_hit" : "blackjack_stand"));
    if (r?.finished) finishedHand = r;
    else if (r) finishedHand = null;
    await render(view);
  };

  const roulette = view.querySelector("#roulette");
  roulette.kind.onchange = () => { rouletteKind = roulette.kind.value; render(view); };
  roulette.onsubmit = async (e) => {
    e.preventDefault();
    const pick = roulette.pick ? Number(roulette.pick.value) : null;
    const r = await act(e.submitter, () => rpc("play_roulette", { bet: Number(roulette.bet.value), bet_kind: rouletteKind, pick }));
    if (r) lastSpin = r;
    await render(view);
  };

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
    await render(view);
  };
  dice.onsubmit = async (e) => {
    e.preventDefault();
    const r = await act(e.submitter, () => rpc("play_dice", { bet: Number(dice.bet.value), target: under }));
    if (r) diceOut = `Rolled ${r.roll}. ${r.net > 0 ? `You won ${money(r.net)}` : `You lost ${money(-r.net)}`}`;
    await render(view);
  };
}
