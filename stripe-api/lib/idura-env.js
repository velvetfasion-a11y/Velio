/**
 * Which Idura broker velio-api talks to. Pure and secret-free so /status can expose it.
 * Idura test tenants live on *.test.idura.broker (older: *.test.criipto.id / *.test.criipto.io).
 * A test broker only accepts BankID apps configured for BankID's test server (CUST).
 */
export function iduraBrokerDomain(raw = process.env.IDURA_DOMAIN) {
  return String(raw || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
}

export function iduraEnvironment(raw = process.env.IDURA_DOMAIN) {
  const domain = iduraBrokerDomain(raw);
  if (!domain) return "unconfigured";
  if (/(^|\.)test\./.test(domain) || /\.test\.(idura\.broker|criipto\.id|criipto\.io)$/.test(domain)) return "test";
  return "production";
}
