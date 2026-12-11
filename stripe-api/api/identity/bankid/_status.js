import { applyCors } from "../../../lib/cors.js";
import { iduraConfigured } from "../../../lib/idura.js";
import { iduraBrokerDomain, iduraEnvironment } from "../../../lib/idura-env.js";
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
    // BankID environment = which Idura broker is used (test broker => BankID test server), not the Vercel env.
    environment: idura ? iduraEnvironment() : "unconfigured",
    isTestMode: idura && iduraEnvironment() === "test",
    ...(idura ? { brokerDomain: iduraBrokerDomain() } : {}),
    deployment: process.env.VERCEL_ENV || "development",
    ...(idura ? {} : { missing: "idura" }),
    ...(idura && !pii ? { missing: "pii_secret" } : {}),
  });
}
