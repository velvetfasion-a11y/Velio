import { scanStuckJobs } from "../../lib/alerts.js";
import { cronAuthorized } from "../../lib/cron-auth.js";
import { adminDb } from "../../lib/firebase.js";
import { releaseDuePayouts } from "../../lib/payouts.js";

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!cronAuthorized(req.headers.authorization, process.env.CRON_SECRET)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  // Reuse this function: the Vercel Hobby plan allows at most 12 functions.
  const path = String(req.url || "").split("?")[0];
  if (req.query?.task === "renotify" || path === "/api/cron/renotify-jobs") {
    try {
      const { renotifyOpenJobs } = await import("../../lib/renotify-jobs.js");
      const { checkStaleJobs } = await import("../../lib/stale-jobs.js");
      const db = adminDb();
      const stale = await checkStaleJobs(db);
      const result = await renotifyOpenJobs(db);
      const errors = result.errors + stale.errors;
      return res.status(errors ? 500 : 200).json({ ok: errors === 0, ...result, errors, stale });
    } catch (error) {
      console.error("[cron/renotify-jobs]", String(error?.message || error).slice(0, 500));
      return res.status(500).json({ error: "Cron failed" });
    }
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
