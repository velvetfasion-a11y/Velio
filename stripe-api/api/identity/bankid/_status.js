import { applyCors } from "../../../lib/cors.js";
import { piiConfigured } from "../../../lib/personal-number.js";
import { ticConfigured, ticEnvironment } from "../../../lib/tic.js";

// Public. The app hides BankID until TIC Identity and the encryption key are both set.
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const tic = ticConfigured();
  const environment = tic ? ticEnvironment() : "unconfigured";
  const pii = piiConfigured();
  const ready = tic && environment !== "unconfigured" && pii;
  res.setHeader("Cache-Control", "public, max-age=60");
  return res.status(200).json({
    configured: ready,
    provider: "tic",
    // test = TIC Identity key talks to BankID's test server (CUST app). Set TIC_ENV explicitly.
    environment,
    isTestMode: environment === "test",
    deployment: process.env.VERCEL_ENV || "development",
    ...(!tic ? { missing: "tic" } : {}),
    ...(tic && environment === "unconfigured" ? { missing: "tic_env" } : {}),
    ...(tic && environment !== "unconfigured" && !pii ? { missing: "pii_secret" } : {}),
  });
}
