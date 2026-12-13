// The dungeon Edge Function: the only way a dungeon run moves forward on the server.
// POST { run_id, from_tick, inputs } with the player's session token. It replays the inputs (see replay.js) and
// saves the result with public.dungeon_save, which hands out the loot when the run ends at the ladder.
// Deploy: supabase functions deploy dungeon
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { advance } from "./replay.js";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth.user) return reply(401, { error: "Not signed in" });

  const { run_id, from_tick, inputs } = await req.json();
  const { data: run } = await admin.from("dungeon_runs").select("*").eq("id", run_id).eq("player_id", auth.user.id).single();
  if (!run) return reply(404, { error: "No such run" });
  // The browser lost track (a reload, or an upload that failed): it starts again from the saved run.
  if (run.tick !== from_tick) return reply(409, { error: "Out of step", run });

  let state;
  try {
    state = advance(run, from_tick, inputs);
  } catch (err) {
    return reply(400, { error: (err as Error).message });
  }
  const { data, error } = await admin.rpc("dungeon_save", { run_id, from_tick, tick: state.tick, state });
  if (error) return reply(400, { error: error.message });
  return reply(200, { ...data, tick: state.tick, status: state.status, state });
});
