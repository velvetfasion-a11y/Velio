import { scanStuckJobs } from "../../lib/alerts.js";
import { cronAuthorized } from "../../lib/cron-auth.js";
import { adminDb } from "../../lib/firebase.js";
import { releaseDuePayouts } from "../../lib/payouts.js";

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!cronAuthorized(req.headers.authorization, process.env.CRON_SECRET)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  try {
    const results = await releaseDuePayouts();
    const stuck = await scanStuckJobs(adminDb());
    return res.status(200).json({ ok: true, count: results.length, results, stuck });
  } catch (error) {
    console.error("[cron/release-payouts]", String(error?.message || error).slice(0, 500));
    return res.status(500).json({ error: "Cron failed" });
  }
}
