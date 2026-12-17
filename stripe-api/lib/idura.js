import { createPublicKey, createVerify } from "node:crypto";
import QRCode from "qrcode";
import { iduraAcrValues, iduraBrokerDomain, iduraConfigured, iduraEnvironment, iduraReadiness } from "./idura-env.js";

export { iduraAcrValues, iduraBrokerDomain, iduraConfigured, iduraEnvironment, iduraReadiness };

/**
 * Idura Verify headless Swedish BankID.
 * Docs: https://docs.idura.app/verify/e-ids/swedish-bankid/
 *
 *   POST https://{IDURA_DOMAIN}/headless/authorize
 *   POST https://{IDURA_DOMAIN}/oauth2/token   grant_type=urn:grn:params:grant-type:headless
 *
 * The client id and secret stay on the server. The id_token is verified here
 * and never returned. Personnummer stays in the claims object for the identity
 * store and is never copied into a browser payload.
 */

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

const failedHints = new Set(["userCancel", "cancelled", "startFailed", "certificateErr", "userDeclinedCall"]);

export function hintText(code, message, fallback = "Väntar på BankID.") {
  const text = String(message || "").trim();
  if (text) return text.slice(0, 240);
  return hintSv[code] || fallback;
}

export function bankIdLaunchUrl(autoStartToken) {
  return `https://app.bankid.com/?autostarttoken=${encodeURIComponent(autoStartToken)}&redirect=null`;
}

export async function qrImage(qrData) {
  if (!qrData) return "";
  return QRCode.toDataURL(String(qrData), { margin: 1, width: 280, errorCorrectionLevel: "M" });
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

function issuer() {
  return `https://${iduraBrokerDomain()}`;
}

function notConfigured() {
  const error = new Error("BankID är inte kopplat (IDURA_DOMAIN, IDURA_CLIENT_ID eller IDURA_CLIENT_SECRET saknas).");
  error.status = 503;
  error.code = "idura_not_configured";
  return error;
}

function acrData(data) {
  const raw = data?.acr_data;
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

function asObject(data) {
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}

// Idura's broker returns a printable headless_req_id (often 42 chars, including "_" and ".").
export const HEADLESS_REQ_ID_RE = /^[\x21-\x7e]{8,256}$/;

function cleanIduraLog(value) {
  return String(value || "")
    .replace(/\d{6,}/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export function logIduraFailure(stage, httpStatus, data, log = console.error) {
  const body = asObject(data);
  log(
    `[idura] ${stage} failed http=${httpStatus} error=${cleanIduraLog(body.error)} description=${cleanIduraLog(body.error_description)}`,
  );
}

export function logIduraShape(body, log = console.error) {
  const fields = Object.keys(asObject(body));
  log(`[idura] unexpected 200 shape fields=${fields.join(",")}`);
}

async function iduraPost(path, fields, deps = {}) {
  if (!iduraConfigured()) return Promise.reject(notConfigured());
  const id = String(process.env.IDURA_CLIENT_ID || "").trim();
  const secret = String(process.env.IDURA_CLIENT_SECRET || "").trim();
  const basic = Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64");
  const fetchImpl = deps.fetch || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs || 10_000);
  try {
    const response = await fetchImpl(`${issuer()}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({ ...fields, client_id: id, client_secret: secret }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data: asObject(data) };
  } catch (error) {
    if (error?.code === "idura_not_configured") throw error;
    const wrapped = new Error("Kunde inte nå Idura. Försök igen.");
    wrapped.status = 502;
    wrapped.code = "idura_network";
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
}

export function describeHeadlessStart(httpStatus, data) {
  const body = asObject(data);
  const acr = acrData(body);
  const reqId = String(body.headless_req_id || "");
  if (httpStatus === 200 && HEADLESS_REQ_ID_RE.test(reqId) && (acr.qrData || acr.autoStartToken)) {
    const expiresIn = Number(body.expires_in);
    return {
      reqId,
      expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? Math.min(expiresIn, 300) : 120,
      qrData: String(acr.qrData || ""),
      autoStartToken: String(acr.autoStartToken || ""),
      hintCode: String(acr.hintCode || "outstandingTransaction"),
    };
  }
  logIduraFailure("headless/authorize", httpStatus, body);
  if (httpStatus === 200) logIduraShape(body);
  const error = new Error(body.error === "invalid_client" ? "Idura godtog inte inloggningen. Försök igen." : "BankID kunde inte startas. Försök igen.");
  error.status = httpStatus >= 500 ? 502 : 400;
  error.code = body.error ? `idura_${body.error}` : "idura_start_failed";
  throw error;
}

/** Pending, failed, expired, or complete-with-id_token. The id_token is not a browser field. */
export function describeHeadlessPoll(httpStatus, data) {
  const body = asObject(data);
  if (httpStatus === 200 && body.id_token) return { status: "complete", idToken: String(body.id_token) };
  const error = String(body.error || "");
  const acr = acrData(body);
  if (error === "authorization_pending" || error === "slow_down") {
    const hintCode = String(acr.hintCode || "outstandingTransaction");
    if (hintCode === "expiredTransaction") {
      return { status: "expired", message: hintText(hintCode, "", "BankID-sessionen har gått ut. Starta igen.") };
    }
    if (failedHints.has(hintCode)) return { status: "failed", hintCode, message: hintText(hintCode, "", "BankID avbröts.") };
    return {
      status: "pending",
      qrData: String(acr.qrData || ""),
      hintCode,
      autoStartToken: String(acr.autoStartToken || ""),
    };
  }
  if (error === "expired_token" || /expired|timeout/i.test(String(body.error_description || ""))) {
    return { status: "expired", message: "BankID-sessionen har gått ut. Starta igen." };
  }
  if (error === "access_denied" || error === "cancelled" || error === "canceled") {
    return { status: "failed", message: hintText(acr.hintCode, "", "BankID avbröts.") };
  }
  logIduraFailure("oauth2/token (headless poll)", httpStatus, body);
  if (httpStatus === 0 || httpStatus >= 500) {
    const wrapped = new Error("Idura svarade inte. Försök igen.");
    wrapped.status = 502;
    wrapped.code = "idura_unavailable";
    throw wrapped;
  }
  const wrapped = new Error("BankID kunde inte kontrolleras.");
  wrapped.status = 400;
  wrapped.code = error ? `idura_${error}` : "idura_error";
  throw wrapped;
}

export async function startHeadless(endUserIp, deps = {}) {
  const started = await iduraPost(
    "/headless/authorize",
    {
      scope: "openid",
      acr_values: iduraAcrValues({ device: deps.device }),
      end_user_ip: String(endUserIp || "127.0.0.1"),
    },
    deps,
  );
  return describeHeadlessStart(started.status, started.data);
}

let jwksCache = { issuer: "", keys: [], exp: 0 };

export function resetJwksCache() {
  jwksCache = { issuer: "", keys: [], exp: 0 };
}

async function jwks(expectedIssuer, deps = {}) {
  if (jwksCache.issuer === expectedIssuer && jwksCache.keys.length && Date.now() < jwksCache.exp) return jwksCache.keys;
  const fetchImpl = deps.fetch || globalThis.fetch;
  const configRes = await fetchImpl(`${expectedIssuer}/.well-known/openid-configuration`);
  if (!configRes?.ok) throw new Error("BankID-nyckeln saknas");
  const config = asObject(await configRes.json());
  let jwksUrl;
  try {
    jwksUrl = new URL(String(config.jwks_uri || ""));
  } catch {
    throw new Error("BankID-nyckeln saknas");
  }
  const iss = new URL(expectedIssuer);
  if (jwksUrl.protocol !== "https:" || jwksUrl.host !== iss.host) throw new Error("BankID-nyckeln kom från fel utfärdare");
  const setRes = await fetchImpl(jwksUrl);
  if (!setRes?.ok) throw new Error("BankID-nyckeln saknas");
  const set = asObject(await setRes.json());
  const keys = Array.isArray(set.keys) ? set.keys : [];
  if (keys.length) jwksCache = { issuer: expectedIssuer, keys, exp: Date.now() + 10 * 60 * 1000 };
  return keys;
}

function b64urlJson(part) {
  const padded = part.replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
}

/** Header and claims checks that do not need the network. Signature is verified separately. */
export function assertIdTokenShape(header, payload, { issuer: expectedIss, audience, now = Date.now() } = {}) {
  if (header?.alg !== "RS256") throw new Error("BankID-svaret har fel signaturmetod");
  if (!header?.kid || typeof header.kid !== "string") throw new Error("BankID-nyckeln saknas");
  if (!payload || payload.iss !== expectedIss) throw new Error("BankID-svaret kom från fel utfärdare");
  const exp = Number(payload.exp);
  if (!Number.isFinite(exp) || exp * 1000 < now - 60_000) throw new Error("BankID-svaret har gått ut");
  const nbf = Number(payload.nbf);
  if (payload.nbf != null && payload.nbf !== "" && (!Number.isFinite(nbf) || nbf * 1000 > now + 60_000)) {
    throw new Error("BankID-svaret är inte giltigt ännu");
  }
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audience || !audiences.includes(audience)) throw new Error("BankID-svaret gäller inte VELIO");
  const method = String(payload.acr || payload.authenticationtype || "");
  const scheme = String(payload.identityscheme || "");
  if (!method.includes("se:bankid") && scheme !== "sebankid") throw new Error("BankID-svaret är inte en BankID-inloggning");
  if (method && !method.includes("se:bankid")) throw new Error("BankID-svaret är inte en BankID-inloggning");
  return payload;
}

/** Server-only claims. Includes ssn for the identity store. Do not send this object to the browser. */
export function identityClaims(payload) {
  return {
    name: String(payload.name || [payload.given_name, payload.family_name].filter(Boolean).join(" ")).slice(0, 80),
    given_name: String(payload.given_name || payload.givenname || "").slice(0, 80),
    family_name: String(payload.family_name || payload.surname || "").slice(0, 80),
    ssn: String(payload.ssn || payload.socialno || ""),
    sub: String(payload.sub || ""),
    risk: String(payload.risk || ""),
  };
}

async function verifiedClaims(idToken, deps = {}) {
  const expectedIss = issuer();
  const [headerPart, payloadPart, signaturePart] = String(idToken).split(".");
  if (!headerPart || !payloadPart || !signaturePart) throw new Error("Ogiltigt BankID-svar");
  const header = b64urlJson(headerPart);
  const payload = b64urlJson(payloadPart);
  assertIdTokenShape(header, payload, { issuer: expectedIss, audience: String(process.env.IDURA_CLIENT_ID || "").trim() });
  const jwk = (await jwks(expectedIss, deps)).find((key) => key.kid === header.kid && (key.use === "sig" || !key.use) && key.alg !== "none");
  if (!jwk) throw new Error("BankID-nyckeln saknas");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  const verify = createVerify("RSA-SHA256");
  verify.update(`${headerPart}.${payloadPart}`);
  verify.end();
  const signature = Buffer.from(signaturePart.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (!verify.verify(key, signature)) throw new Error("BankID-svaret kunde inte kontrolleras");
  return identityClaims(payload);
}

export async function pollHeadless(reqId, deps = {}) {
  const id = String(reqId || "");
  if (!HEADLESS_REQ_ID_RE.test(id)) {
    const error = new Error("BankID-sessionen saknas. Starta igen.");
    error.status = 400;
    error.code = "idura_session_missing";
    throw error;
  }
  const polled = await iduraPost(
    "/oauth2/token",
    { grant_type: "urn:grn:params:grant-type:headless", headless_req_id: id },
    deps,
  );
  const described = describeHeadlessPoll(polled.status, polled.data);
  if (described.status !== "complete") return described;
  let claims;
  try {
    claims = await verifiedClaims(described.idToken, deps);
  } catch (error) {
    const wrapped = new Error(error.message || "BankID-svaret kunde inte kontrolleras");
    wrapped.status = 502;
    wrapped.code = "idura_token_invalid";
    throw wrapped;
  }
  if (claims.risk === "high") {
    const error = new Error("BankID bedömde inloggningen som osäker. Försök igen.");
    error.status = 409;
    error.code = "bankid_high_risk";
    throw error;
  }
  return { status: "complete", claims };
}

/** Fields the browser needs to open BankID or draw the QR. No personnummer, no id_token, no client secret. */
export async function clientOrderFields(order) {
  const token = String(order?.autoStartToken || "");
  return {
    autoStartToken: token,
    autoStartUrl: token ? bankIdLaunchUrl(token) : "",
    qrImage: await qrImage(order?.qrData),
    hint: hintText(order?.hintCode, order?.hint),
  };
}

/**
 * Browser JSON for collect/cancel. Copies only the fields the app renders.
 * A personnummer on `outcome` is ignored.
 */
export function clientStatusBody(extra, outcome) {
  const base = { configured: true, provider: "idura", ...extra };
  if (outcome?.kind === "pending") {
    const fields = outcome.fields && typeof outcome.fields === "object" ? outcome.fields : {};
    return {
      ...base,
      status: "pending",
      autoStartToken: fields.autoStartToken || "",
      autoStartUrl: fields.autoStartUrl || "",
      qrImage: fields.qrImage || "",
      hint: fields.hint || "Väntar på BankID.",
    };
  }
  if (outcome?.kind === "expired") {
    return { ...base, status: "expired", message: outcome.message || "BankID-sessionen har gått ut. Starta igen." };
  }
  if (outcome?.kind === "verified") {
    const body = { ...base, status: "verified", name: String(outcome.name || "").slice(0, 80), ageBand: String(outcome.ageBand || "") };
    if (outcome.customToken) {
      body.created = outcome.created === true;
      body.customToken = String(outcome.customToken);
    }
    return body;
  }
  return { ...base, status: "failed", message: outcome?.message || "BankID avbröts." };
}
