import { applyCors } from "../../../lib/cors.js";
import { iduraConfigured } from "../../../lib/idura.js";
import { piiConfigured } from "../../../lib/personal-number.js";

// Public. Lets the app hide BankID buttons and skip BankID gates until BankID can really run.
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const idura = iduraConfigured();
  const pii = piiConfigured();
  res.setHeader("Cache-Control", "public, max-age=60");
  return res.status(200).json({
    configured: idura && pii,
    environment: process.env.VERCEL_ENV || "development",
    ...(idura ? {} : { missing: "idura" }),
    ...(idura && !pii ? { missing: "pii_secret" } : {}),
  });
}
