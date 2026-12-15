/**
 * Which Idura Verify broker velio-api talks to. Pure and secret-free so /status can expose it.
 * Test tenants live on *.test.idura.broker (older: *.test.criipto.id / *.test.criipto.io).
 * A test broker only accepts BankID apps configured for BankID's test server (CUST).
 */

export const ACR_BANKID = "urn:grn:authn:se:bankid";
export const ACR_ANOTHER_DEVICE_QR = "urn:grn:authn:se:bankid:another-device:qr";
export const ACR_SAME_DEVICE = "urn:grn:authn:se:bankid:same-device";

export function iduraBrokerDomain(raw = process.env.IDURA_DOMAIN) {
  const domain = String(raw || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(domain) || domain.includes("..") || domain.startsWith(".") || domain.endsWith(".")) return "";
  return domain;
}

export function iduraEnvironment(raw = process.env.IDURA_DOMAIN) {
  const domain = iduraBrokerDomain(raw);
  if (!domain) return "unconfigured";
  if (/(^|\.)test\./.test(domain) || /\.test\.(idura\.broker|criipto\.id|criipto\.io)$/.test(domain)) return "test";
  return "production";
}

export function iduraConfigured(env = process.env) {
  return Boolean(iduraBrokerDomain(env.IDURA_DOMAIN) && String(env.IDURA_CLIENT_ID || "").trim() && String(env.IDURA_CLIENT_SECRET || "").trim());
}

/**
 * IDURA_ACR_VALUES, when set, is sent as-is.
 * Otherwise same-device and another-device QR are chosen when the caller asks,
 * and the default is urn:grn:authn:se:bankid. Idura's headless response for that
 * value includes both qrData (another device) and autoStartToken (this device),
 * which is what the existing BankID screen shows together.
 */
export function iduraAcrValues({ device = "", raw } = {}) {
  const override = String(raw === undefined ? process.env.IDURA_ACR_VALUES || "" : raw).trim();
  if (override) return override;
  if (device === "same" || device === "same-device") return ACR_SAME_DEVICE;
  if (device === "qr" || device === "another-device") return ACR_ANOTHER_DEVICE_QR;
  return ACR_BANKID;
}

/**
 * BankID is hidden until BANKID_ENABLED=true is set on velio-api (Stripe Identity is the live method until Idura is approved).
 * Flip the variable and redeploy; no code change.
 */
export function bankidEnabled(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env.BANKID_ENABLED || "").trim());
}

export function iduraReadiness(env = process.env) {
  if (!iduraConfigured(env)) return { ready: false, environment: "unconfigured", missing: "idura" };
  return { ready: true, environment: iduraEnvironment(env.IDURA_DOMAIN), missing: "" };
}
