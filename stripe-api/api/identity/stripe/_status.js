import { applyCors } from "../../../lib/cors.js";

// Public health check. Rewritten onto the BankID function so it does not add a Vercel function.
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  return res.status(200).json({
    configured: Boolean(process.env.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY_LIVE),
    provider: "stripe_identity",
  });
}
