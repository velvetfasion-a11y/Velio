import Stripe from "stripe";

/**
 * Stripe mode: STRIPE_MODE ("live" or "test"). When unset, the mode follows the
 * STRIPE_SECRET_KEY prefix.
 * Live uses STRIPE_SECRET_KEY_LIVE (falls back to STRIPE_SECRET_KEY) and the *_LIVE
 * webhook signing secrets. Test uses STRIPE_SECRET_KEY and the plain webhook secrets.
 * A key from the wrong mode is refused, so test and live money never mix.
 */
const LIVE_PREFIXES = ["sk_live_", "rk_live_"];
const TEST_PREFIXES = ["sk_test_", "rk_test_"];

function env(name) {
  return String(process.env[name] || "").trim();
}

export function stripeIsLive() {
  const mode = env("STRIPE_MODE").toLowerCase();
  if (mode === "live") return true;
  if (mode === "test") return false;
  return LIVE_PREFIXES.some((prefix) => env("STRIPE_SECRET_KEY").startsWith(prefix));
}

export const isLiveMode = stripeIsLive;

function secretKey() {
  if (stripeIsLive()) {
    const key = env("STRIPE_SECRET_KEY_LIVE") || env("STRIPE_SECRET_KEY");
    if (!LIVE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      throw new Error("Live mode needs a live Stripe secret key (STRIPE_SECRET_KEY_LIVE)");
    }
    return key;
  }
  const key = env("STRIPE_SECRET_KEY");
  if (!TEST_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    throw new Error("Test mode needs a test Stripe secret key (STRIPE_SECRET_KEY)");
  }
  return key;
}

export function stripeClient() {
  return new Stripe(secretKey(), { apiVersion: "2024-12-18.acacia" });
}

/** Webhook signing secrets for the active mode (platform endpoint first, then Connect). */
export function webhookSecrets() {
  const live = stripeIsLive();
  const pick = (name) => (live ? env(`${name}_LIVE`) || env(name) : env(name));
  return [pick("STRIPE_WEBHOOK_SECRET"), pick("STRIPE_CONNECT_WEBHOOK_SECRET")].filter(Boolean);
}

const V2_VERSION = "2026-11-18.preview";

/** Accounts v2 (new Connect platforms can no longer create v1 accounts). */
export async function stripeV2(method, path, body) {
  const key = secretKey();
  const response = await fetch(`https://api.stripe.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Stripe-Version": V2_VERSION,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data?.error?.message || "Stripe request failed");
    error.status = response.status >= 500 ? 502 : 400;
    error.stripe = true;
    error.code = data?.error?.code;
    error.statusCode = response.status;
    throw error;
  }
  return data;
}
