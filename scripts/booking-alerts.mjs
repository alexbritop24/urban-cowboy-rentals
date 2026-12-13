// Run from a trusted scheduler. Never import server credentials into Vite.
import { createClient } from "@supabase/supabase-js";
import { pathToFileURL } from "node:url";

export async function dispatchOne(client, endpoint, secret, send = fetch) {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password || !secret?.trim())
    throw new Error("Configure a protected HTTPS webhook.");
  const { data: job, error } = await client.rpc("claim_booking_alert");
  if (error) throw new Error("Claim unconfirmed. Check the alert queue.");
  if (!job) return "idle";
  if (job.suppressed) return "suppressed";

  let status = null;
  try {
    const response = await send(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { "Content-Type": "application/json", "Idempotency-Key": job.payload.eventId,
        "X-UCR-Webhook-Key": secret },
      body: JSON.stringify(job.payload),
    });
    status = response.status;
  } catch {
    // Transport failure does not prove that the receiver did nothing.
  }
  const result = await client.rpc("finish_booking_alert", {
    event_key: job.payload.eventId, attempt_key: job.attempt, response_code: status,
  });
  if (result.error) throw new Error("Attempt unresolved. Reconcile before retrying.");
  return status >= 200 && status < 300 ? "accepted" : "review";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  if (env.UCR_DISPATCH_ENABLED !== "true") throw new Error("Dispatch disabled.");
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    for (let i = 0; i < 20; i++) {
      const outcome = await dispatchOne(client, env.UCR_BOOKING_WEBHOOK_URL, env.UCR_BOOKING_WEBHOOK_KEY);
      if (outcome === "idle") break;
      console.log("Booking webhook", outcome);
      if (outcome === "review") { process.exitCode = 1; break; }
    }
  } catch {
    console.error("Booking dispatch stopped. Review the alert queue without resending.");
    process.exitCode = 1;
  }
}
