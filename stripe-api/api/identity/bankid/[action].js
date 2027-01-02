import start from "./_start.js";
import collect from "./_collect.js";
import cancel from "./_cancel.js";
import status from "./_status.js";
import sync from "./_sync.js";
import stripeStart from "../stripe/_start.js";
import stripeComplete from "../stripe/_complete.js";
import stripeCancel from "../stripe/_cancel.js";
import stripeStatus from "../stripe/_status.js";
// "poll" is an alias of "collect". "cancel" ends the same session.
// Stripe Identity is rewritten here (vercel.json) so Hobby stays within 12 functions.
const routes = {
  start,
  collect,
  poll: collect,
  cancel,
  status,
  sync,
  "stripe-start": stripeStart,
  "stripe-complete": stripeComplete,
  "stripe-cancel": stripeCancel,
  "stripe-status": stripeStatus,
};
export default async function handler(req, res) {
  const fn = routes[req.query.action];
  if (!fn) return res.status(404).json({ error: "Not found" });
  return fn(req, res);
}
