import { rpc } from "../api.js";
import { game } from "../state.js";
import { money, act, sectionHeader } from "../ui.js";

export async function render(view) {
  const me = game.me;
  view.innerHTML = `
    ${sectionHeader("Bank", "Money in your account can't be taken in a fight, by a pickpocket or by the police. Come back here to use it.")}
    <dl class="facts bank-balance">
      <div><dt>On you</dt><dd>${money(me.cash)}</dd></div>
      <div><dt>In the bank</dt><dd>${money(me.savings)}</dd></div>
    </dl>
    <form class="sell-form" id="bankForm">
      <div class="sell-fields">
        <label>Amount <input name="amount" type="number" min="1" value="${Math.max(1, me.cash)}"></label>
        <button class="primary" value="deposit">Deposit</button>
        <button class="secondary" value="withdraw">Withdraw</button>
      </div>
      <div class="sell-fields">
        <button class="secondary" type="button" data-all="deposit" ${me.cash ? "" : "disabled"}>Deposit all ${money(me.cash)}</button>
        <button class="secondary" type="button" data-all="withdraw" ${me.savings ? "" : "disabled"}>Withdraw all ${money(me.savings)}</button>
      </div>
    </form>`;

  const move = async (btn, kind, amount) => {
    if (await act(btn, () => rpc(kind === "deposit" ? "bank_deposit" : "bank_withdraw", { amount }))) render(view);
  };
  const form = view.querySelector("#bankForm");
  form.onsubmit = (e) => {
    e.preventDefault();
    move(e.submitter, e.submitter.value, Number(form.amount.value));
  };
  for (const btn of view.querySelectorAll("[data-all]")) {
    btn.onclick = () => move(btn, btn.dataset.all, btn.dataset.all === "deposit" ? game.me.cash : game.me.savings);
  }
}
