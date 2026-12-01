import { supabase, rpc, select } from "../api.js";
import { game } from "../state.js";
import { esc, money, act, sectionHeader, timer } from "../ui.js";

// Mirrors private.job_rank and work_shift in migration 0013.
const TITLES = ["Trainee", "Worker", "Senior", "Manager"];
const PROMOTE_AT = [5, 15, 30];
const SHIFT_MS = 4 * 3600 * 1000;

function rank(shifts) {
  return PROMOTE_AT.filter((n) => shifts >= n).length;
}

function payFor(job, r) {
  return Math.round(job.base_pay * (1 + 0.4 * r));
}

function currentJob(job) {
  const me = game.me;
  const r = rank(me.job_shifts);
  const next = PROMOTE_AT[r];
  const readyAt = me.shift_at ? new Date(me.shift_at).getTime() + SHIFT_MS : 0;
  return `
    <section class="sell-form">
      <h4>${esc(TITLES[r])} at the ${esc(job.name.toLowerCase())}</h4>
      <dl class="facts">
        <div><dt>Pay per shift</dt><dd>${money(payFor(job, r))}</dd></div>
        <div><dt>Shifts worked</dt><dd>${me.job_shifts}</dd></div>
        <div><dt>Next promotion</dt><dd>${next ? `after ${next} shifts` : "Top of the ladder"}</dd></div>
        <div><dt>Next shift</dt><dd>${readyAt > Date.now() ? timer(new Date(readyAt).toISOString()) : "Ready now"}</dd></div>
      </dl>
      <small>Walk to the ${esc(job.name.toLowerCase())} and press E to work a shift: 10 energy, once every 4 hours.</small>
    </section>`;
}

export async function render(view) {
  const jobs = await select(supabase.from("jobs").select("*").order("sort"));
  const me = game.me;
  const mine = jobs.find((j) => j.id === me.job_id);
  view.innerHTML = `
    ${sectionHeader("Job desk", "Steady pay for honest work. Each promotion pays 40% more; switching jobs starts you over as a trainee.")}
    ${mine ? currentJob(mine) : ""}
    <ul class="rows">${jobs.map((j) => {
      const reason = me.level < j.min_level ? `Hires from level ${j.min_level}` : "";
      return `
      <li class="row ${reason ? "locked" : ""}">
        <div class="row-main">
          <strong>${esc(j.name)}</strong>
          <span>${esc(j.description)}</span>
          <dl class="facts">
            <div><dt>Trainee pay</dt><dd>${money(j.base_pay)}</dd></div>
            <div><dt>Manager pay</dt><dd>${money(payFor(j, 3))}</dd></div>
          </dl>
        </div>
        <div class="row-action">
          ${j.id === me.job_id
            ? `<button class="secondary" data-quit>Quit</button><small>Your job</small>`
            : `<button class="primary" data-take="${j.id}" ${reason ? "disabled" : ""}>Apply</button>${reason ? `<small>${reason}</small>` : ""}`}
        </div>
      </li>`;
    }).join("")}</ul>`;

  for (const btn of view.querySelectorAll("[data-take]")) {
    btn.onclick = async () => { if (await act(btn, () => rpc("take_job", { job_id: btn.dataset.take }))) render(view); };
  }
  const quit = view.querySelector("[data-quit]");
  if (quit) quit.onclick = async () => { if (await act(quit, () => rpc("quit_job"))) render(view); };
}
