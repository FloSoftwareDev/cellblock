import { supabase, rpc, select } from "../api.js";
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
let pokerResult = null;
let pokerHolds = [false, false, false, false, false];
const PAYTABLE = [["Royal flush", 250], ["Straight flush", 50], ["Four of a kind", 25], ["Full house", 9], ["Flush", 6],
  ["Straight", 4], ["Three of a kind", 3], ["Two pair", 2], ["Jacks or better", 1]];

function pokerTable(live, limits) {
  const cards = live?.cards ?? pokerResult?.cards;
  return `
    <form class="table poker" id="poker">
      <h4>Video poker</h4>
      <p class="hint">Jacks or Better. Hold the cards you want, draw the rest. A pair of jacks or better pays your bet back.</p>
      ${cards ? `<div class="cards poker-cards">${cards.map((c, i) => live
        ? `<button type="button" class="hold ${pokerHolds[i] ? "held" : ""}" data-hold="${i}" aria-pressed="${pokerHolds[i]}">${card(c)}<span>${pokerHolds[i] ? "Held" : "Hold"}</span></button>`
        : `<div class="hold">${card(c)}</div>`).join("")}</div>` : ""}
      ${pokerResult && !live ? `<p class="outcome ${pokerResult.net > 0 ? "won" : pokerResult.net < 0 ? "lost" : ""}">${pokerResult.hand}. ${pokerResult.net > 0 ? `+${money(pokerResult.net)}` : pokerResult.net < 0 ? `−${money(-pokerResult.net)}` : "Bet returned"}</p>` : ""}
      <div class="bj-actions">
        ${live ? `<button class="primary" value="draw">Draw</button><small>Bet ${money(live.bet)}</small>`
          : `<div class="bet"><label for="pokerBet">Bet</label><input id="pokerBet" type="number" min="${limits.min_bet}" max="${Math.min(game.me.cash, limits.max_bet)}" value="${Math.max(10, limits.min_bet)}" name="bet"></div>
             <button class="primary" value="deal">Deal</button>`}
      </div>
      <details class="paytable"><summary>Pays</summary>
        <dl>${PAYTABLE.map(([h, m]) => `<div><dt>${h}</dt><dd>${m}×</dd></div>`).join("")}</dl></details>
    </form>`;
}
let lastSpin = null;
let rouletteKind = "red";

const ROULETTE_BETS = {
  red: "Red (pays 1 to 1)", black: "Black (pays 1 to 1)", odd: "Odd (pays 1 to 1)", even: "Even (pays 1 to 1)",
  low: "1 to 18 (pays 1 to 1)", high: "19 to 36 (pays 1 to 1)", dozen: "A dozen (pays 2 to 1)", number: "One number (pays 35 to 1)",
};

function rouletteTable(limits) {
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
          <div class="bet"><label for="rouletteBet">Bet</label><input id="rouletteBet" type="number" min="${limits.min_bet}" max="${Math.min(game.me.cash, limits.max_bet)}" value="${Math.max(10, limits.min_bet)}" name="bet"></div>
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

function blackjackTable(live, limits) {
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
          ${live.player_cards.length === 2 ? `<button class="secondary" value="double" ${game.me.cash < live.bet ? "disabled" : ""}>Double</button>` : ""}
          <small>Bet ${money(live.bet)}</small>
        </div>` : `
        <div class="bj-actions">
          <div class="bet"><label for="bjBet">Bet</label><input id="bjBet" type="number" min="${limits.min_bet}" max="${Math.min(game.me.cash, limits.max_bet)}" value="${finishedHand?.bet ?? Math.max(10, limits.min_bet)}" name="bet"></div>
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
  const [[limits], live, pokerLive] = await Promise.all([
    select(supabase.from("settings").select("casino_open, min_bet, max_bet")), rpc("blackjack_state"), rpc("poker_state")]);
  const header = sectionHeader("Casino", `Blackjack, video poker, roulette, slots and dice, cash only. Bets from ${money(limits.min_bet)} to ${money(limits.max_bet)}.`);
  if (!limits.casino_open && !live && !pokerLive) {
    view.innerHTML = `${header}<p class="empty">The casino is closed right now. Check back later.</p>`;
    return;
  }
  view.innerHTML = `
    ${header}
    ${blackjackTable(live, limits)}
    ${pokerTable(pokerLive, limits)}
    <div class="tables">
      ${rouletteTable(limits)}
      <form class="table" id="slots">
        <h4>Slots</h4>
        <div class="reels" aria-live="polite">${reels.map((s) => `<span>${REELS[s]}</span>`).join("")}</div>
        <p class="hint">Three of a kind pays: 🍒 or 🍋 9×, 🟫 25×, 7️⃣ 75×, 💎 300×.</p>
        <div class="bet"><label for="slotsBet">Bet</label><input id="slotsBet" type="number" min="${limits.min_bet}" max="${Math.min(game.me.cash, limits.max_bet)}" value="${Math.max(10, limits.min_bet)}" name="bet"></div>
        <button class="primary">Spin</button>
        <p class="outcome">${slotsOut}</p>
      </form>
      <form class="table" id="dice">
        <h4>Dice</h4>
        <p class="hint">Roll 1–100. You win if the roll is at or under your number.</p>
        <div class="bet"><label for="diceBet">Bet</label><input id="diceBet" type="number" min="${limits.min_bet}" max="${Math.min(game.me.cash, limits.max_bet)}" value="${Math.max(10, limits.min_bet)}" name="bet"></div>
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
      : rpc({ hit: "blackjack_hit", stand: "blackjack_stand", double: "blackjack_double" }[move]));
    if (r?.finished) finishedHand = r;
    else if (r) finishedHand = null;
    await render(view);
  };

  const poker = view.querySelector("#poker");
  for (const btn of poker.querySelectorAll("[data-hold]")) {
    btn.onclick = () => { pokerHolds[Number(btn.dataset.hold)] = !pokerHolds[Number(btn.dataset.hold)]; render(view); };
  }
  poker.onsubmit = async (e) => {
    e.preventDefault();
    if (e.submitter.value === "deal") {
      const r = await act(e.submitter, () => rpc("poker_deal", { bet: Number(poker.bet.value) }));
      if (r) { pokerResult = null; pokerHolds = [false, false, false, false, false]; }
    } else {
      const r = await act(e.submitter, () => rpc("poker_draw", { holds: pokerHolds }));
      if (r) pokerResult = r;
    }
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
