import { createHmac } from "node:crypto";
import QRCode from "qrcode";

/**
 * TIC Identity (The Intelligence Company AB) direct BankID REST API.
 * Not OIDC. Docs: https://id.tic.io/docs/api/authentication
 *
 *   POST   /api/v1/auth/bankid/start
 *   POST   /api/v1/auth/{sessionId}/poll
 *   DELETE /api/v1/auth/{sessionId}
 *
 * The API key stays on the server (X-Api-Key). Test and production share
 * https://id.tic.io/api/v1; TIC_ENV says which BankID the key talks to.
 */

const DEFAULT_BASE = "https://id.tic.io/api/v1";

export function ticApiKey() {
  return String(process.env.TIC_API_KEY || "").trim();
}

export function ticConfigured() {
  return Boolean(ticApiKey());
}

export function ticBaseUrl(raw = process.env.TIC_API_BASE) {
  const value = String(raw || DEFAULT_BASE).trim().replace(/\/+$/, "");
  return value || DEFAULT_BASE;
}

/** "test" | "production" | "unconfigured". The key itself does not tell us which BankID it is. */
export function ticEnvironment(raw = process.env.TIC_ENV) {
  const value = String(raw || "").trim().toLowerCase();
  if (value === "test" || value === "production") return value;
  return "unconfigured";
}

/** Optional. Sent as BankID returnUrl only when it is an https URL the dashboard has allowlisted. */
export function ticReturnUrl(raw = process.env.TIC_RETURN_URL) {
  const value = String(raw || "").trim();
  if (!value || value.length > 512 || !/^https:\/\//i.test(value)) return "";
  return value;
}

export function bankIdLaunchUrl(autoStartToken) {
  return `https://app.bankid.com/?autostarttoken=${encodeURIComponent(autoStartToken)}&redirect=null`;
}

/** Animated BankID QR payload. Time is whole seconds since this order started. */
export function bankIdQrPayload(qrStartToken, qrStartSecret, secondsElapsed) {
  const seconds = Math.max(0, Math.floor(Number(secondsElapsed) || 0));
  const qrAuthCode = createHmac("sha256", String(qrStartSecret)).update(String(seconds)).digest("hex");
  return `bankid.${qrStartToken}.${seconds}.${qrAuthCode}`;
}

export async function qrImage(qrData) {
  if (!qrData) return "";
  return QRCode.toDataURL(String(qrData), { margin: 1, width: 280, errorCorrectionLevel: "M" });
}

const hintSv = {
  outstandingTransaction: "Starta BankID-appen.",
  noClient: "Starta BankID-appen.",
  started: "BankID startar.",
  userSign: "Skriv in din säkerhetskod i BankID-appen.",
  userMrtd: "Legitimera dig i BankID-appen.",
  userCancel: "Åtgärden avbröts.",
  cancelled: "Åtgärden avbröts.",
  expiredTransaction: "BankID-appen svarade inte. Försök igen.",
  startFailed: "QR-koden kunde inte läsas. Försök igen.",
  certificateErr: "BankID är spärrat eller för gammalt.",
};

export function hintText(code, message) {
  const text = String(message || "").trim();
  if (text) return text.slice(0, 240);
  return hintSv[code] || "Väntar på BankID.";
}

export function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const first = Array.isArray(forwarded) ? forwarded[0] : String(forwarded || "").split(",")[0];
  const ip = first.trim() || req.socket?.remoteAddress || "";
  if (!ip || ip === "::1" || ip === "127.0.0.1") {
    if (process.env.VERCEL_ENV === "production") {
      const error = new Error("Kunde inte läsa din IP-adress. BankID kräver den.");
      error.status = 400;
      throw error;
    }
    return "127.0.0.1";
  }
  return ip.replace(/^::ffff:/, "");
}

function ticErrorMessage(data, fallback) {
  if (!data || typeof data !== "object") return fallback;
  if (typeof data.error === "string") return data.message || data.error;
  if (data.error && typeof data.error.message === "string") return data.error.message;
  if (typeof data.message === "string" && data.message) return data.message;
  return fallback;
}

async function ticRequest(path, { method = "GET", body } = {}, deps = {}) {
  const key = ticApiKey();
  if (!key) {
    const error = new Error("BankID är inte kopplat (TIC_API_KEY saknas).");
    error.status = 503;
    error.code = "tic_not_configured";
    throw error;
  }
  const fetchImpl = deps.fetch || fetch;
  const response = await fetchImpl(`${ticBaseUrl()}${path}`, {
    method,
    headers: {
      "X-Api-Key": key,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

export async function ticStart({ endUserIp, userAgent }, deps = {}) {
  const payload = { endUserIp };
  if (userAgent) payload.userAgent = String(userAgent).slice(0, 512);
  const returnUrl = ticReturnUrl();
  if (returnUrl) payload.returnUrl = returnUrl;
  const started = await ticRequest("/auth/bankid/start", { method: "POST", body: payload }, deps);
  if (!started.ok || !started.data?.sessionId) {
    const error = new Error(ticErrorMessage(started.data, "BankID kunde inte startas"));
    error.status = started.status >= 500 ? 502 : 400;
    throw error;
  }
  return started.data;
}

export async function ticPoll(sessionId, deps = {}) {
  return ticRequest(`/auth/${encodeURIComponent(sessionId)}/poll`, { method: "POST" }, deps);
}

export async function ticCancel(sessionId, deps = {}) {
  return ticRequest(`/auth/${encodeURIComponent(sessionId)}`, { method: "DELETE" }, deps);
}

/**
 * Turns a TIC poll into a result the rest of velio-api can store.
 * A completed poll's user object stays here. Callers must not send it to the browser.
 * BankID recommends refusing risk "high"; we do.
 */
export function describePoll(httpStatus, data) {
  const body = data && typeof data === "object" ? data : {};
  if (httpStatus === 404) return { status: "expired", message: "BankID-sessionen har gått ut. Starta igen." };
  if (httpStatus === 410 || body.status === "failed" || body.status === "cancelled") {
    return { status: "failed", hintCode: body.hintCode || "", message: hintText(body.hintCode, body.message) };
  }
  if (httpStatus >= 400) {
    const error = new Error(ticErrorMessage(body, "BankID kunde inte kontrolleras"));
    error.status = httpStatus >= 500 ? 502 : 400;
    throw error;
  }
  if (body.status === "complete") {
    if (body.risk === "high") {
      const error = new Error("BankID bedömde inloggningen som osäker. Försök igen.");
      error.status = 409;
      error.code = "bankid_high_risk";
      throw error;
    }
    const user = body.user || {};
    const pn = String(user.personalNumber || "").replace(/\D/g, "");
    if (pn.length !== 10 && pn.length !== 12) {
      const error = new Error("BankID gav inget personnummer. Försök igen.");
      error.status = 502;
      throw error;
    }
    return {
      status: "complete",
      claims: {
        name: String(user.name || [user.givenName, user.surname].filter(Boolean).join(" ")).slice(0, 80),
        given_name: user.givenName || "",
        family_name: user.surname || "",
        ssn: pn,
      },
    };
  }
  return {
    status: "pending",
    hintCode: body.hintCode || "outstandingTransaction",
    message: hintText(body.hintCode, body.message),
    autoStartToken: body.autoStartToken || "",
    qrStartToken: body.qrStartToken || "",
    qrStartSecret: body.qrStartSecret || "",
  };
}

/** Fields the browser needs to open BankID or draw the QR. No personnummer, no API key. */
export async function clientOrderFields(order, now = Date.now()) {
  const startedAt = Number(order?.orderStartedAt) || now;
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const qrData = order?.qrStartToken && order?.qrStartSecret ? bankIdQrPayload(order.qrStartToken, order.qrStartSecret, seconds) : "";
  return {
    autoStartToken: order?.autoStartToken || "",
    autoStartUrl: order?.autoStartToken ? bankIdLaunchUrl(order.autoStartToken) : "",
    qrStartToken: order?.qrStartToken || "",
    qrStartSecret: order?.qrStartSecret || "",
    qrAgeMs: Math.max(0, now - startedAt),
    qrData,
    qrImage: await qrImage(qrData),
    hint: order?.hint || hintText(order?.hintCode),
  };
}

/** Keep the QR clock when TIC is still on the same order. Reset it when the order is replaced. */
export function nextOrderClock(previous, polled, now = Date.now()) {
  const same = previous?.qrStartToken && previous.qrStartToken === polled.qrStartToken && previous.qrStartSecret === polled.qrStartSecret;
  return {
    autoStartToken: polled.autoStartToken || previous?.autoStartToken || "",
    qrStartToken: polled.qrStartToken || previous?.qrStartToken || "",
    qrStartSecret: polled.qrStartSecret || previous?.qrStartSecret || "",
    orderStartedAt: same ? Number(previous.orderStartedAt) || now : now,
    hintCode: polled.hintCode || previous?.hintCode || "",
    hint: polled.message || previous?.hint || "",
  };
}
