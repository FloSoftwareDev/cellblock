import { rpc } from "../api.js";
import { act, sectionHeader } from "../ui.js";
import { TAXI_STANDS } from "../map/world.js";
import { taxiTo } from "./map.js";

export async function render(view, { close }) {
  view.innerHTML = `
    ${sectionHeader("Taxi", "Anywhere with a taxi stand, $25.")}
    <ul class="rows">${TAXI_STANDS.map((t, i) => `
      <li class="row">
        <div class="row-main"><strong>${t.name}</strong></div>
        <div class="row-action"><button class="primary" data-stand="${i}">Go</button></div>
      </li>`).join("")}</ul>`;
  for (const btn of view.querySelectorAll("[data-stand]")) {
    btn.onclick = async () => {
      if (!(await act(btn, () => rpc("city_action", { action: "taxi" })))) return;
      close();
      taxiTo(TAXI_STANDS[Number(btn.dataset.stand)]);
    };
  }
}
