import { FieldValue } from "firebase-admin/firestore";
import { sendErrorAlert } from "./error-alert.js";

/**
 * Client error reports (VE-20). The app posts here whenever the friendly "Hoppsan, något gick fel" popup
 * is shown or an uncaught error happens, so "Vi har fått en notis om felet" is true.
 * Stored in Firestore `clientErrors` (server-only, closed to clients by the default-deny rule) and written
 * to the Vercel function log. No personal data beyond the signed-in uid.
 */

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 20;
const buckets = new Map();

function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || String(req.headers["x-real-ip"] || "") || "unknown";
}

export function rateLimited(key, now = Date.now()) {
  const bucket = buckets.get(key);
  if (!bucket || now - bucket.start > WINDOW_MS) {
    buckets.set(key, { start: now, count: 1 });
    if (buckets.size > 5000) buckets.clear();
    return false;
  }
  bucket.count += 1;
  return bucket.count > MAX_PER_WINDOW;
}

const PLATFORMS = new Set(["ios", "android", "web"]);
const CHANNELS = new Set(["testflight", "app-store", "web", "ios-native", "android-native"]);

function pick(value, allowed, fallback) {
  return typeof value === "string" && allowed.has(value) ? value : fallback;
}

function text(value, max) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[e-post]")
    .replace(/\b\d{6,8}[-+]?\d{4}\b/g, "[nummer]")
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[nummer]")
    .replace(/([?&](?:token|code|key|secret|password|oobCode|apiKey)=)[^&\s]+/gi, "$1[dold]")
    .slice(0, max);
}

export function parseReport(body) {
  let data = body;
  if (typeof body === "string") {
    try {
      data = JSON.parse(body);
    } catch {
      data = {};
    }
  }
  if (!data || typeof data !== "object") data = {};
  return {
    message: text(data.message, 500),
    name: text(data.name, 80),
    code: text(data.code, 80),
    stack: text(data.stack, 3000),
    source: text(data.source, 60),
    digest: text(data.digest, 80),
    route: text(data.route, 200),
    userAgent: text(data.userAgent, 300),
    app: data.app === "ios" ? "ios" : "web",
    online: data.online !== false,
    // VE-21: what the user was doing, device platform and distribution channel.
    action: text(data.action, 80),
    platform: pick(data.platform, PLATFORMS, data.app === "ios" ? "ios" : "web"),
    channel: pick(data.channel, CHANNELS, data.app === "ios" ? "ios-native" : "web"),
    appVersion: text(data.appVersion, 40),
    build: text(data.build, 60),
  };
}

async function optionalUid(req, deps) {
  const header = String(req.headers.authorization || "").trim();
  if (!/^bearer\s+/i.test(header)) return "";
  try {
    const user = await deps.userFromRequest(req);
    return String(user?.uid || "").slice(0, 128);
  } catch {
    return "";
  }
}

export async function handleClientError(req, res, deps) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const report = parseReport(req.body);
  if (!report.message && !report.name) return res.status(400).json({ error: "empty" });
  if (rateLimited(clientIp(req))) return res.status(429).json({ ok: false });
  const uid = await optionalUid(req, deps);
  const entry = { ...report, uid, createdAt: FieldValue.serverTimestamp() };
  console.error("client-error", JSON.stringify({ ...report, uid, stack: report.stack.slice(0, 600) }));
  let id = "";
  let db = null;
  let stored = false;
  try {
    db = deps.adminDb();
    const ref = await db.collection("clientErrors").add(entry);
    id = String(ref?.id || "");
    stored = true;
  } catch (error) {
    console.error("client-error store failed", String(error?.message || error));
  }
  // VE-21: alert the assistant about every stored report. Awaited with a short timeout so the POST
  // finishes before the function is frozen; failures never change the response.
  if (stored) {
    try {
      await (deps.sendErrorAlert || sendErrorAlert)({ db, id, report, uid });
    } catch (error) {
      console.error("client-error alert failed", String(error?.message || error));
    }
  }
  return res.status(202).json({ ok: true });
}
