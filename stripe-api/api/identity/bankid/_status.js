import { applyCors } from "../../../lib/cors.js";
import { piiConfigured } from "../../../lib/personal-number.js";
import { bankidEnabled, iduraBrokerDomain, iduraConfigured, iduraEnvironment } from "../../../lib/idura-env.js";

// Public. The app hides BankID until Idura and the encryption key are both set.
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const enabled = bankidEnabled();
  const idura = enabled && iduraConfigured();
  const pii = piiConfigured();
  const environment = idura ? iduraEnvironment() : "unconfigured";
  res.setHeader("Cache-Control", "public, max-age=60");
  return res.status(200).json({
    configured: enabled && idura && pii,
    enabled,
    provider: "idura",
    // test = an Idura test broker, which talks to BankID's test server (CUST app).
    environment,
    isTestMode: environment === "test",
    ...(idura ? { brokerDomain: iduraBrokerDomain() } : {}),
    deployment: process.env.VERCEL_ENV || "development",
    ...(!enabled ? { missing: "disabled" } : !idura ? { missing: "idura" } : {}),
    ...(idura && !pii ? { missing: "pii_secret" } : {}),
  });
}
