import { createHmac, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import https from "node:https";
import QRCode from "qrcode";

/**
 * BankID Relying Party API v6.0, mutual TLS, no broker.
 * Docs: https://developers.bankid.com/getting-started/environments
 * OpenAPI: https://developers.bankid.com/assets/openapi/openapi-auth-sign-6.1.11.yaml
 *
 *   POST /auth     { endUserIp, returnUrl?, returnRisk: true, web? }
 *   POST /collect  { orderRef }
 *   POST /cancel   { orderRef }
 *
 * Production: https://appapi2.bankid.com/rp/v6.0
 * Test:       https://appapi2.test.bankid.com/rp/v6.0
 *
 * The RP certificate and its passphrase come only from the environment.
 * Nothing here is a real certificate or a password.
 *
 * `returnRisk` is a field on the auth body in RP API v6. `requirement` is how
 * the order is performed (personal number, step-up). Risk is not a requirement.
 */

const BASE_URL = {
  production: "https://appapi2.bankid.com/rp/v6.0",
  test: "https://appapi2.test.bankid.com/rp/v6.0",
};

const prodCaPem = readFileSync(new URL("./bankid-ca/prod-ssl-root.pem", import.meta.url), "utf8");
const testCaPem = readFileSync(new URL("./bankid-ca/test-ssl-root.pem", import.meta.url), "utf8");

for (const [label, pem] of [
  ["production", prodCaPem],
  ["test", testCaPem],
]) {
  const cert = new X509Certificate(pem);
  if (cert.issuer !== cert.subject || !/BankID SSL Root CA/i.test(cert.subject)) {
    throw new Error(`Bundled BankID ${label} CA is not the published SSL root`);
  }
}

export function bundledCaPem(environment) {
  if (environment === "production") return prodCaPem;
  if (environment === "test") return testCaPem;
  return "";
}

/** "test" | "production" | "unconfigured". Unset or anything else leaves BankID off. */
export function bankidEnvironment(raw = process.env.BANKID_ENV) {
  const value = String(raw || "").trim().toLowerCase();
  if (value === "test" || value === "production") return value;
  return "unconfigured";
}

export function bankidBaseUrl(environment = bankidEnvironment()) {
  return BASE_URL[environment] || "";
}

/** Optional same-device return URL. Only https, and only when it fits BankID's 512-character limit. */
export function bankidReturnUrl(raw = process.env.BANKID_RETURN_URL) {
  const value = String(raw || "").trim();
  if (!value || value.length > 512 || !/^https:\/\//i.test(value)) return "";
  return value;
}

export function bankidPassphrase(raw = process.env.BANKID_CERT_PASSPHRASE) {
  if (raw == null) return "";
  return String(raw);
}

/** PKCS#12 bytes. Whitespace is ignored so a wrapped env value still decodes. Null when absent or not base64. */
export function bankidPfxBuffer(raw = process.env.BANKID_CERT_P12_BASE64) {
  const compact = String(raw || "").replace(/\s+/g, "");
  if (compact.length < 88) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return null;
  const pfx = Buffer.from(compact, "base64");
  if (pfx.length < 64) return null;
  const roundTrip = pfx.toString("base64").replace(/=+$/, "");
  if (roundTrip !== compact.replace(/=+$/, "")) return null;
  return pfx;
}

export function bankidCertReady() {
  return Boolean(bankidPfxBuffer()) && bankidPassphrase().length > 0;
}

/** True only when BANKID_ENV is test or production and both certificate values are set. */
export function bankidConfigured() {
  return bankidEnvironment() !== "unconfigured" && bankidCertReady();
}

/**
 * Why BankID cannot start, ignoring the personnummer key.
 * "bankid" = BANKID_ENV is off. "bankid_cert" = env is set but the .p12 or passphrase is missing.
 */
export function bankidReadiness() {
  const environment = bankidEnvironment();
  if (environment === "unconfigured") return { ready: false, environment, missing: "bankid" };
  if (!bankidCertReady()) return { ready: false, environment, missing: "bankid_cert" };
  return { ready: true, environment, missing: "" };
}

function normalizePem(raw) {
  if (raw == null || String(raw).trim() === "") return "";
  let value = String(raw).trim();
  if (!value.includes("\n") && value.includes("\\n")) value = value.replace(/\\n/g, "\n");
  return value.endsWith("\n") ? value : `${value}\n`;
}

/** BANKID_CA_CERT_PEM when set, otherwise the bundled root for this environment. */
export function bankidCaPem(environment = bankidEnvironment()) {
  const override = normalizePem(process.env.BANKID_CA_CERT_PEM);
  if (override) {
    if (!override.includes("-----BEGIN CERTIFICATE-----") || !override.includes("-----END CERTIFICATE-----")) {
      const error = new Error("BANKID_CA_CERT_PEM är inte ett PEM-certifikat.");
      error.status = 503;
      error.code = "bankid_ca_invalid";
      throw error;
    }
    return override;
  }
  const bundled = bundledCaPem(environment);
  if (!bundled) {
    const error = new Error("BankID är inte kopplat (BANKID_ENV saknas).");
    error.status = 503;
    error.code = "bankid_not_configured";
    throw error;
  }
  return bundled;
}

export function bankidTlsOptions(environment = bankidEnvironment()) {
  const pfx = bankidPfxBuffer();
  const passphrase = bankidPassphrase();
  if (!pfx || !passphrase) {
    const error = new Error("BankID är inte kopplat (BANKID_ENV eller certifikat saknas).");
    error.status = 503;
    error.code = "bankid_not_configured";
    throw error;
  }
  return {
    pfx,
    passphrase,
    ca: bankidCaPem(environment),
    minVersion: "TLSv1.2",
    maxVersion: "TLSv1.3",
    rejectUnauthorized: true,
  };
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
  userCallConfirm: "Bekräfta i BankID-appen att du är i samtalet.",
  processing: "BankID behandlar din identifiering.",
  userStepUp: "Välj hur du vill bekräfta din identitet i BankID-appen.",
  userFace: "Bekräfta din identitet med ansiktsigenkänning i BankID-appen.",
  userCancel: "Åtgärden avbröts.",
  cancelled: "Åtgärden avbröts.",
  expiredTransaction: "BankID-appen svarade inte. Försök igen.",
  startFailed: "QR-koden kunde inte läsas. Försök igen.",
  certificateErr: "BankID är spärrat eller för gammalt.",
  userDeclinedCall: "Åtgärden avbröts.",
  notSupportedByUserApp: "Uppdatera BankID-appen och försök igen.",
  mrtdVerificationFailed: "Legitimeringen misslyckades. Försök igen.",
  facialRecognitionFailed: "Ansiktsigenkänningen misslyckades. Försök igen.",
  nfcNotSupportedByDevice: "Din enhet stödjer inte det här. Försök med en annan enhet.",
  multipleBankIdsOnDevice: "BankID-appen har flera BankID. Välj ett och försök igen.",
  stepUpFailed: "Den extra kontrollen misslyckades. Försök igen.",
};

export function hintText(code, message, fallback = "Väntar på BankID.") {
  const text = String(message || "").trim();
  if (text) return text.slice(0, 240);
  return hintSv[code] || fallback;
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

function notConfigured() {
  const error = new Error("BankID är inte kopplat (BANKID_ENV eller certifikat saknas).");
  error.status = 503;
  error.code = "bankid_not_configured";
  return error;
}

const errorSv = {
  alreadyInProgress: "En BankID-identifiering pågår redan. Avsluta den i appen och försök igen.",
  invalidParameters: "BankID kunde inte startas. Försök igen.",
  unauthorized: "BankID-certifikatet godtogs inte.",
  notFound: "BankID kunde inte nås.",
  methodNotAllowed: "BankID kunde inte nås.",
  requestTimeout: "BankID svarade inte i tid. Försök igen.",
  unsupportedMediaType: "BankID kunde inte startas.",
  internalError: "BankID svarade inte. Försök igen.",
  maintenance: "BankID är tillfälligt otillgängligt. Försök igen.",
};

export function bankidHttpError(httpStatus, data, fallback) {
  const errorCode = data && typeof data.errorCode === "string" ? data.errorCode : "";
  const error = new Error(errorSv[errorCode] || fallback);
  error.status = httpStatus >= 500 || httpStatus === 408 ? 502 : httpStatus === 401 || httpStatus === 403 ? 503 : 400;
  error.code = errorCode ? `bankid_${errorCode}` : "bankid_error";
  error.errorCode = errorCode;
  return error;
}

function parseBody(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return {};
  let data;
  try {
    data = JSON.parse(trimmed);
  } catch {
    const error = new Error("BankID svarade med ett oväntat format.");
    error.status = 502;
    error.code = "bankid_bad_response";
    throw error;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    const error = new Error("BankID svarade med ett oväntat format.");
    error.status = 502;
    error.code = "bankid_bad_response";
    throw error;
  }
  return data;
}

function bankidRequest(path, body, deps = {}) {
  if (!bankidConfigured()) return Promise.reject(notConfigured());
  const environment = bankidEnvironment();
  const httpsImpl = deps.https || https;
  const url = new URL(String(path).replace(/^\/+/, ""), `${bankidBaseUrl(environment)}/`);
  const payload = JSON.stringify(body);
  let agent;
  try {
    agent = new httpsImpl.Agent(bankidTlsOptions(environment));
  } catch (error) {
    if (error.code === "bankid_ca_invalid" || error.code === "bankid_not_configured") return Promise.reject(error);
    const wrapped = new Error("BankID-certifikatet kunde inte läsas.");
    wrapped.status = 503;
    wrapped.code = "bankid_cert_invalid";
    return Promise.reject(wrapped);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      agent.destroy?.();
      fn(value);
    };
    const failNet = () => finish(reject, Object.assign(new Error("Kunde inte nå BankID. Försök igen."), { status: 502, code: "bankid_network" }));
    try {
      const req = httpsImpl.request(
        url,
        {
          method: "POST",
          agent,
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "Content-Length": Buffer.byteLength(payload),
          },
          timeout: 10_000,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("error", failNet);
          res.on("end", () => {
            try {
              const text = Buffer.concat(chunks).toString("utf8");
              finish(resolve, { status: res.statusCode || 0, data: parseBody(text) });
            } catch (error) {
              finish(reject, error);
            }
          });
        },
      );
      req.on("error", failNet);
      req.on("timeout", () => {
        req.destroy?.();
        finish(reject, Object.assign(new Error("BankID svarade inte i tid. Försök igen."), { status: 504, code: "bankid_timeout" }));
      });
      req.write(payload);
      req.end();
    } catch (error) {
      finish(reject, error.code ? error : Object.assign(new Error("Kunde inte nå BankID. Försök igen."), { status: 502, code: "bankid_network" }));
    }
  });
}

export async function bankidAuth({ endUserIp, userAgent } = {}, deps = {}) {
  const payload = { endUserIp: String(endUserIp || ""), returnRisk: true };
  const returnUrl = bankidReturnUrl();
  if (returnUrl) payload.returnUrl = returnUrl;
  const agentHeader = String(userAgent || "").trim().slice(0, 512);
  if (agentHeader) payload.web = { userAgent: agentHeader };
  const response = await bankidRequest("/auth", payload, deps);
  const data = response.data || {};
  if (response.status !== 200 || !data.orderRef || !data.autoStartToken || !data.qrStartToken || !data.qrStartSecret) {
    throw bankidHttpError(response.status, data, "BankID kunde inte startas");
  }
  return {
    orderRef: String(data.orderRef),
    autoStartToken: String(data.autoStartToken),
    qrStartToken: String(data.qrStartToken),
    qrStartSecret: String(data.qrStartSecret),
  };
}

export async function bankidCollect(orderRef, deps = {}) {
  const ref = String(orderRef || "");
  if (!ref || ref.length > 128) {
    const error = new Error("BankID-ordern saknas. Starta igen.");
    error.status = 400;
    error.code = "bankid_order_missing";
    throw error;
  }
  return bankidRequest("/collect", { orderRef: ref }, deps);
}

export async function bankidCancel(orderRef, deps = {}) {
  const ref = String(orderRef || "");
  if (!ref || ref.length > 128) return { status: 0, data: {} };
  return bankidRequest("/cancel", { orderRef: ref }, deps);
}

function unknownOrder(body) {
  if (!body || body.errorCode !== "invalidParameters") return false;
  const details = String(body.details || body.description || "");
  return /no such order|too old|already/i.test(details);
}

/**
 * Turns a BankID collect response into something the rest of the API can store.
 * completionData stays here. Callers must not send the user object to the browser.
 * BankID recommends refusing risk "high"; we do. "moderate" is allowed.
 */
export function describeCollect(httpStatus, data) {
  const body = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  if (httpStatus === 400 && unknownOrder(body)) {
    return { status: "expired", message: "BankID-sessionen har gått ut. Starta igen." };
  }
  if (httpStatus >= 400 || body.errorCode) {
    throw bankidHttpError(httpStatus, body, "BankID kunde inte kontrolleras");
  }
  if (body.status === "failed") {
    if (body.hintCode === "expiredTransaction") {
      return { status: "expired", hintCode: body.hintCode, message: hintText(body.hintCode, "", "BankID-sessionen har gått ut. Starta igen.") };
    }
    return { status: "failed", hintCode: body.hintCode || "", message: hintText(body.hintCode, "", "BankID avbröts.") };
  }
  if (body.status === "complete") {
    const completion = body.completionData && typeof body.completionData === "object" ? body.completionData : {};
    const risk = completion.risk || body.risk || "";
    if (risk === "high") {
      const error = new Error("BankID bedömde inloggningen som osäker. Försök igen.");
      error.status = 409;
      error.code = "bankid_high_risk";
      throw error;
    }
    const user = completion.user || body.user || {};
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
    message: hintText(body.hintCode),
  };
}

/** Fields the browser needs to open BankID or draw the QR. No personnummer, no certificate. */
export async function clientOrderFields(order, now = Date.now()) {
  const startedAt = Number.isFinite(Number(order?.orderStartedAt)) ? Number(order.orderStartedAt) : now;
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

/**
 * BankID collect does not repeat the QR secrets. Keep the clock from /auth.
 * Reset it only when a new order actually replaces the tokens.
 */
export function nextOrderClock(previous, polled, now = Date.now()) {
  const replaced = Boolean(polled?.qrStartToken) && (polled.qrStartToken !== previous?.qrStartToken || (polled.qrStartSecret || "") !== (previous?.qrStartSecret || ""));
  return {
    autoStartToken: polled?.autoStartToken || previous?.autoStartToken || "",
    qrStartToken: polled?.qrStartToken || previous?.qrStartToken || "",
    qrStartSecret: polled?.qrStartSecret || previous?.qrStartSecret || "",
    orderStartedAt: replaced ? now : Number.isFinite(Number(previous?.orderStartedAt)) ? Number(previous.orderStartedAt) : now,
    hintCode: polled?.hintCode || previous?.hintCode || "",
    hint: polled?.message || previous?.hint || "",
  };
}
