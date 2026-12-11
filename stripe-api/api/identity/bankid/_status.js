import { applyCors } from "../../../lib/cors.js";
import { piiConfigured } from "../../../lib/personal-number.js";
import { bankidReadiness } from "../../../lib/bankid-rp.js";

// Public. The app hides BankID until the RP certificate and the encryption key are both set.
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const bankid = bankidReadiness();
  const pii = piiConfigured();
  const ready = bankid.ready && pii;
  res.setHeader("Cache-Control", "public, max-age=60");
  return res.status(200).json({
    configured: ready,
    provider: "bankid-direct",
    // test = BankID's test server (CUST app). Set BANKID_ENV explicitly. Unset leaves BankID off.
    environment: bankid.environment,
    isTestMode: bankid.environment === "test",
    deployment: process.env.VERCEL_ENV || "development",
    ...(!bankid.ready ? { missing: bankid.missing } : {}),
    ...(bankid.ready && !pii ? { missing: "pii_secret" } : {}),
  });
}
