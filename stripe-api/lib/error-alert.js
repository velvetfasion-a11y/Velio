import { createHash, createHmac } from "node:crypto";

/**
 * Error alerts (VE-21). Every stored client error report ("Hoppsan, något gick fel" popup / uncaught error)
 * sends a signed POST to the Grok Bot webhook so the error can be analysed and fixed right away.
 *
 * Env: ERROR_ALERT_WEBHOOK_URL, ERROR_ALERT_WEBHOOK_SECRET. If either is missing, no alert is sent.
 * Signature (Stripe-style): header "X-Velio-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of `<t>.<rawBody>`>".
 * Dedupe: at most one alert per identical message+route per 10 minutes, and at most 30 alerts per hour in total.
 * State is kept in Firestore "clientErrorAlerts" (server-only, default-deny) so it holds across function instances,
 * with an in-memory fallback if Firestore is unavailable. Alerting never throws into the caller.
 */

export const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
export const GLOBAL_WINDOW_MS = 60 * 60 * 1000;
export const GLOBAL_CAP_PER_HOUR = 30;
export const ALERT_TIMEOUT_MS = 3000;
const STATE_COLLECTION = "clientErrorAlerts";

export function alertConfig(env = process.env) {
  const url = String(env.ERROR_ALERT_WEBHOOK_URL || "").trim();
  const secret = String(env.ERROR_ALERT_WEBHOOK_SECRET || "").trim();
  if (!url || !secret || !/^https:\/\//i.test(url)) return null;
  return { url, secret };
}

export function signBody(secret, rawBody, t) {
  return createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
}

export function signatureHeader(secret, rawBody, t) {
  return `t=${t},v1=${signBody(secret, rawBody, t)}`;
}

export function dedupeKey(message, route) {
  return createHash("sha256").update(`${String(message || "").trim()}|${String(route || "").trim()}`).digest("hex").slice(0, 40);
}

function millis(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value.toMillis === "function") return value.toMillis();
  return 0;
}

// ---------------------------------------------------------------- in-memory fallback

const memory = { sigs: new Map(), hour: { start: 0, sent: 0, suppressedByCap: 0 } };

function decide(sigState, hourState, now) {
  const lastSent = millis(sigState?.lastSentAt);
  const seen = Number(sigState?.seen || 0) + 1;
  const suppressed = Number(sigState?.suppressedSinceLast || 0);
  const hour =
    hourState && now - millis(hourState.start) < GLOBAL_WINDOW_MS
      ? { start: millis(hourState.start), sent: Number(hourState.sent || 0), suppressedByCap: Number(hourState.suppressedByCap || 0) }
      : { start: now, sent: 0, suppressedByCap: 0 };
  const base = { seen, suppressedSinceLast: suppressed, lastSentAt: lastSent };
  if (lastSent && now - lastSent < DEDUPE_WINDOW_MS) {
    return { ...base, send: false, reason: "duplicate", sig: { seen, suppressedSinceLast: suppressed + 1, lastSentAt: lastSent }, hour };
  }
  if (hour.sent >= GLOBAL_CAP_PER_HOUR) {
    hour.suppressedByCap += 1;
    return { ...base, send: false, reason: "global-cap", sig: { seen, suppressedSinceLast: suppressed + 1, lastSentAt: lastSent }, hour };
  }
  hour.sent += 1;
  return { ...base, send: true, reason: "send", sig: { seen, suppressedSinceLast: 0, lastSentAt: now }, hour };
}

function claimInMemory(key, now) {
  const result = decide(memory.sigs.get(key), memory.hour, now);
  memory.sigs.set(key, result.sig);
  memory.hour = result.hour;
  if (memory.sigs.size > 5000) memory.sigs.clear();
  return result;
}

export function resetMemoryState() {
  memory.sigs.clear();
  memory.hour = { start: 0, sent: 0, suppressedByCap: 0 };
}

/** Decides whether this error may alert now, atomically updating the shared dedupe state. */
export async function claimAlertSlot(db, key, now = Date.now()) {
  if (!db || typeof db.runTransaction !== "function") return { ...claimInMemory(key, now), store: "memory" };
  try {
    const sigRef = db.collection(STATE_COLLECTION).doc(`sig_${key}`);
    const hourRef = db.collection(STATE_COLLECTION).doc("global");
    const result = await db.runTransaction(async (tx) => {
      const [sigSnap, hourSnap] = await Promise.all([tx.get(sigRef), tx.get(hourRef)]);
      const decision = decide(sigSnap.exists ? sigSnap.data() : null, hourSnap.exists ? hourSnap.data() : null, now);
      tx.set(sigRef, { ...decision.sig, updatedAt: now }, { merge: true });
      tx.set(hourRef, { ...decision.hour, updatedAt: now }, { merge: true });
      return decision;
    });
    return { ...result, store: "firestore" };
  } catch (error) {
    console.error("client-error alert dedupe store failed", String(error?.message || error).slice(0, 200));
    return { ...claimInMemory(key, now), store: "memory" };
  }
}

export function buildAlertPayload({ id, report, uid, now = Date.now(), claim }) {
  return {
    type: "velio.client_error",
    id: id || null,
    message: report.message || report.name || "",
    name: report.name || "",
    stack: report.stack || "",
    code: report.code || "",
    route: report.route || "",
    action: report.action || report.source || "",
    source: report.source || "",
    timestamp: new Date(now).toISOString(),
    platform: report.platform || (report.app === "ios" ? "ios" : "web"),
    channel: report.channel || (report.app === "ios" ? "ios-native" : "web"),
    appVersion: report.appVersion || "",
    build: report.build || "",
    userAgent: report.userAgent || "",
    uid: uid || null,
    online: report.online !== false,
    digest: report.digest || "",
    count: claim?.seen ?? 1,
    dedupe: {
      key: dedupeKey(report.message || report.name, report.route),
      windowMinutes: DEDUPE_WINDOW_MS / 60000,
      suppressedSinceLastAlert: claim?.suppressedSinceLast ?? 0,
      previousAlertAt: claim?.lastSentAt ? new Date(claim.lastSentAt).toISOString() : null,
      alertsThisHour: claim?.hour?.sent ?? null,
      hourlyCap: GLOBAL_CAP_PER_HOUR,
    },
  };
}

/**
 * Sends the alert if allowed. Resolves (never rejects) within about ALERT_TIMEOUT_MS.
 * Returns a short status for logging.
 */
export async function sendErrorAlert({
  db,
  id,
  report,
  uid,
  now = Date.now(),
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = ALERT_TIMEOUT_MS,
}) {
  try {
    const config = alertConfig(env);
    if (!config) return { status: "skipped-missing-env" };
    const key = dedupeKey(report.message || report.name, report.route);
    const claim = await claimAlertSlot(db, key, now);
    if (!claim.send) {
      console.log("client-error alert", JSON.stringify({ id: id || null, result: `suppressed-${claim.reason}`, key }));
      return { status: `suppressed-${claim.reason}` };
    }
    const rawBody = JSON.stringify(buildAlertPayload({ id, report, uid, now, claim }));
    const t = Math.floor(now / 1000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let httpStatus = 0;
    try {
      const response = await fetchImpl(config.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Velio-Signature": signatureHeader(config.secret, rawBody, t),
          "User-Agent": "velio-api-error-alert/1",
        },
        body: rawBody,
        signal: controller.signal,
      });
      httpStatus = response?.status || 0;
    } finally {
      clearTimeout(timer);
    }
    console.log("client-error alert", JSON.stringify({ id: id || null, result: "sent", webhookStatus: httpStatus, key }));
    return { status: "sent", webhookStatus: httpStatus };
  } catch (error) {
    const reason = error?.name === "AbortError" ? "timeout" : String(error?.message || error).slice(0, 200);
    console.error("client-error alert", JSON.stringify({ id: id || null, result: "failed", reason }));
    return { status: "failed", reason };
  }
}
