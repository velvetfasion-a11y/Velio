import { connect } from "node:http2";
import { createPrivateKey, sign } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { publicNameOf } from "./public-identity.js";
import { breakdownFromSek } from "./money.js";

/**
 * Real iOS push notifications for VELIO, sent straight to Apple (APNs, token auth with a .p8 key).
 *
 * Device tokens live in pushTokens/{apnsToken} = { uid, platform, env, updatedAt }. Clients never read or
 * write that collection (Firestore default deny); the app registers through POST /api/support/push/register.
 * Events are de-duplicated in pushEvents/{key} (also server only) so a retried call never pushes twice.
 *
 * Needs APNS_KEY_ID, APNS_TEAM_ID and APNS_KEY_P8 (PEM or base64 of it). Without them every send is a no-op.
 */

const TOKEN_RE = /^[0-9a-f]{64,200}$/i;
const DEAD_TOKEN_REASONS = new Set(["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic", "ExpiredToken"]);
const MESSAGE_MAX_AGE_MS = 15 * 60 * 1000;

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export function apnsConfig(env = process.env) {
  const keyId = String(env.APNS_KEY_ID || "").trim();
  const teamId = String(env.APNS_TEAM_ID || "").trim();
  let key = String(env.APNS_KEY_P8 || "").trim();
  if (key && !key.includes("BEGIN")) key = Buffer.from(key, "base64").toString("utf8");
  key = key.replace(/\\n/g, "\n");
  if (!keyId || !teamId || !key.includes("PRIVATE KEY")) return null;
  return { keyId, teamId, key, topic: String(env.APNS_TOPIC || "nu.velio.app").trim() };
}

let cachedJwt = null;
export function providerToken(cfg, nowMs = Date.now()) {
  // Apple accepts a provider token for up to 60 minutes and rejects refreshing it more than every 20.
  if (cachedJwt && cachedJwt.keyId === cfg.keyId && nowMs - cachedJwt.at < 40 * 60 * 1000) return cachedJwt.token;
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = b64({ alg: "ES256", kid: cfg.keyId });
  const body = b64({ iss: cfg.teamId, iat: Math.floor(nowMs / 1000) });
  const signature = sign("sha256", Buffer.from(head + "." + body), { key: createPrivateKey(cfg.key), dsaEncoding: "ieee-p1363" });
  const token = head + "." + body + "." + signature.toString("base64url");
  cachedJwt = { keyId: cfg.keyId, at: nowMs, token };
  return token;
}

function apnsHost(env) {
  return env === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
}

/** Sends one notification per device over HTTP/2. Returns [{ token, status, reason }]. */
export async function sendApns(cfg, devices, payload) {
  const results = [];
  const byHost = new Map();
  for (const device of devices) {
    const host = apnsHost(device.env);
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(device);
  }
  const body = JSON.stringify(payload);
  for (const [host, list] of byHost) {
    const session = connect(host);
    session.on("error", () => undefined);
    try {
      for (const device of list) {
        results.push(
          await new Promise((resolve) => {
            const timer = setTimeout(() => resolve({ token: device.token, status: 0, reason: "timeout" }), 10000);
            const req = session.request({
              ":method": "POST",
              ":path": "/3/device/" + device.token,
              authorization: "bearer " + providerToken(cfg),
              "apns-topic": cfg.topic,
              "apns-push-type": "alert",
              "apns-priority": "10",
              "apns-expiration": String(Math.floor(Date.now() / 1000) + 24 * 3600),
              "content-type": "application/json",
            });
            let status = 0;
            let raw = "";
            req.on("response", (headers) => {
              status = Number(headers[":status"]) || 0;
            });
            req.setEncoding("utf8");
            req.on("data", (chunk) => {
              raw += chunk;
            });
            req.on("end", () => {
              clearTimeout(timer);
              let reason = "";
              try {
                reason = raw ? String(JSON.parse(raw).reason || "") : "";
              } catch {
                reason = "";
              }
              resolve({ token: device.token, status, reason });
            });
            req.on("error", (error) => {
              clearTimeout(timer);
              resolve({ token: device.token, status: 0, reason: String(error?.code || "error") });
            });
            req.end(body);
          }),
        );
      }
    } finally {
      session.close();
    }
  }
  return results;
}

export function cleanToken(value) {
  const token = String(value || "").trim().toLowerCase();
  return TOKEN_RE.test(token) ? token : "";
}

export async function registerDevice(db, uid, body = {}) {
  const token = cleanToken(body.token);
  if (!token) fail(400, "Ogiltig enhet");
  const env = body.env === "sandbox" ? "sandbox" : "production";
  await db.collection("pushTokens").doc(token).set({
    uid,
    platform: "ios",
    env,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { ok: true };
}

export async function unregisterDevice(db, uid, body = {}) {
  const token = cleanToken(body.token);
  if (!token) return { ok: true };
  const ref = db.collection("pushTokens").doc(token);
  const snap = await ref.get();
  if (snap.exists && snap.data().uid === uid) await ref.delete();
  return { ok: true };
}

function pushEnabled(deps) {
  return Boolean(deps.send) || Boolean(deps.config !== undefined ? deps.config : apnsConfig());
}

/** Claims an event key once. Returns false when it was already pushed. */
async function claim(db, key) {
  const ref = db.collection("pushEvents").doc(key.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 400));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) return false;
    tx.set(ref, { at: FieldValue.serverTimestamp() });
    return true;
  });
}

function trim(text, max) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > max ? value.slice(0, max - 1).trimEnd() + "…" : value;
}

/** The name other people see: shortName ("Anna S."), or the company name. Never the full legal name. */
export async function displayName(db, uid) {
  return trim(await publicNameOf(db, uid, "VELIO"), 40);
}

/** Sends to every device of the given users (never the actor). Removes tokens Apple says are dead. */
export async function pushToUsers(db, uids, note, deps = {}) {
  const cfg = deps.config !== undefined ? deps.config : apnsConfig();
  const targets = [...new Set(uids.filter(Boolean))].filter((uid) => uid !== note.actorUid);
  if (!targets.length) return { sent: 0 };
  if (!cfg && !deps.send) return { sent: 0, skipped: "not_configured" };
  const devices = [];
  for (const uid of targets) {
    const snap = await db.collection("pushTokens").where("uid", "==", uid).limit(10).get();
    for (const doc of snap.docs) devices.push({ token: doc.id, env: doc.data().env, ref: doc.ref });
  }
  if (!devices.length) return { sent: 0 };
  const payload = {
    aps: {
      alert: { title: trim(note.title, 80), body: trim(note.body, 220) },
      sound: "default",
      ...(note.thread ? { "thread-id": String(note.thread).slice(0, 64) } : {}),
    },
    velio: note.data || {},
  };
  const send = deps.send || ((list) => sendApns(cfg, list, payload));
  const results = await send(devices.map(({ token, env }) => ({ token, env })), payload);
  let sent = 0;
  for (const result of results) {
    if (result.status === 200) sent++;
    else if (result.status === 410 || DEAD_TOKEN_REASONS.has(result.reason)) {
      const device = devices.find((item) => item.token === result.token);
      if (device) await device.ref.delete().catch(() => undefined);
    } else {
      console.warn("VELIO push: APNs refused a notification", result.status, result.reason);
    }
  }
  return { sent };
}

function millis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return 0;
}

const BOOKING_PREFIX = "Hej! Jag skulle vilja boka";

/** Which change of a chat card this call is about. "new" means the message was just sent. */
export function messageEvent(message) {
  const type = message.type || "text";
  const status = message.status || "";
  if (type === "time_confirmation") return status === "confirmed" ? "confirmed" : status === "waiting" ? "new" : "";
  if (type === "booking_change") return status === "accepted" || status === "declined" ? status : status === "pending" ? "new" : "";
  if (type === "on_the_way") return status === "arrived" ? "arrived" : status === "enroute" ? "new" : "";
  if (type === "final_price") return status === "waiting" ? "new" : "";
  return "new";
}

export function messageNote(message, event, name) {
  const type = message.type || "text";
  if (type === "time_confirmation") {
    const when = [message.date, message.time ? "kl " + message.time : ""].filter(Boolean).join(" ");
    if (event === "confirmed") return { title: "Tiden är bekräftad", body: name + " bekräftade " + (when || "tiden") + "." };
    return { title: "Bokningen är accepterad", body: name + " föreslår " + (when || "en tid") + ". Tryck för att bekräfta." };
  }
  if (type === "booking_change") {
    if (event === "accepted") return { title: "Ändringen är godkänd", body: name + " godkände ändringen av bokningen." };
    if (event === "declined") return { title: "Ändringen avböjdes", body: name + " avböjde ändringen av bokningen." };
    return { title: "Ändring av bokning", body: name + " föreslår en ändring av bokningen." };
  }
  if (type === "on_the_way") {
    if (event === "arrived") return { title: "Utföraren är framme", body: name + " är framme." };
    const eta = Number(message.etaMin);
    return { title: "På väg", body: name + " är på väg" + (eta > 0 ? ", ca " + Math.round(eta) + " min" : "") + "." };
  }
  if (type === "final_price") {
    const amount = Number(message.amount);
    return { title: "Pris för bokningen", body: name + " skickade priset" + (amount > 0 ? " " + new Intl.NumberFormat("sv-SE").format(amount) + " kr" : "") + ". Tryck för att betala." };
  }
  const text = String(message.text || "");
  if (text.startsWith(BOOKING_PREFIX)) {
    const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    const detail = lines.slice(1).find((line) => !/^(När|Var):/.test(line)) || lines[0] || "";
    return { title: "Ny bokningsförfrågan", body: name + ": " + detail };
  }
  return { title: name, body: text || "Nytt meddelande" };
}

async function notifyMessage(db, uid, chatId, messageId, deps) {
  if (!pushEnabled(deps)) return { sent: 0, skipped: "not_configured" };
  if (!chatId || !messageId || chatId.length > 128 || messageId.length > 128) fail(400, "Ogiltigt meddelande");
  const chatSnap = await db.collection("chats").doc(chatId).get();
  const participants = chatSnap.exists && Array.isArray(chatSnap.data().participantIds) ? chatSnap.data().participantIds : [];
  if (!participants.includes(uid)) fail(403, "Du kan inte skicka här");
  const msgSnap = await db.collection("chats").doc(chatId).collection("messages").doc(messageId).get();
  if (!msgSnap.exists) fail(404, "Meddelandet finns inte");
  const message = msgSnap.data();
  const event = messageEvent(message);
  if (!event) return { sent: 0 };
  const sender = String(message.senderId || "");
  let recipients;
  if (event === "new" || event === "arrived") {
    if (sender !== uid) fail(403, "Du kan inte skicka här");
    const created = millis(message.createdAt);
    if (event === "new" && created && (deps.now || Date.now()) - created > MESSAGE_MAX_AGE_MS) return { sent: 0 };
    recipients = participants.filter((item) => item !== uid);
  } else {
    // A reply to a card (time confirmed, change accepted or declined) goes to whoever sent the card.
    if (sender === uid || !participants.includes(sender)) fail(403, "Du kan inte skicka här");
    recipients = [sender];
  }
  if (!(await claim(db, "m_" + chatId + "_" + messageId + "_" + event))) return { sent: 0, duplicate: true };
  const name = await displayName(db, uid);
  const note = messageNote(message, event, name);
  const jobId = typeof message.jobId === "string" ? message.jobId : typeof chatSnap.data().jobId === "string" ? chatSnap.data().jobId : "";
  return pushToUsers(db, recipients, { ...note, actorUid: uid, thread: chatId, data: { kind: "chat", peer: uid, chatId, ...(jobId ? { jobId } : {}) } }, deps);
}

function jobTitle(job) {
  return trim(job.title || job.category || job.service || "uppdraget", 60);
}

/** Push for a job status change. actorUid is who made the change (never notified). */
export async function notifyJobStatus(db, jobId, actorUid, deps = {}) {
  if (!pushEnabled(deps)) return { sent: 0, skipped: "not_configured" };
  const snap = await db.collection("jobs").doc(jobId).get();
  if (!snap.exists) return { sent: 0 };
  const job = snap.data();
  const owner = job.ownerId;
  const worker = job.workerId || job.assignedWorkerId || "";
  const status = String(job.status || "");
  const title = jobTitle(job);
  let note = null;
  let notes = {};
  let to = [];
  if (status === "assigned" && worker) {
    to = [worker];
    note = { title: "Du har fått uppdraget", body: "Kunden valde dig för " + title + "." };
  } else if (status === "worker_completed") {
    to = [owner];
    note = { title: "Uppdraget är klart", body: (await displayName(db, worker)) + " har markerat " + title + " som klart. Bekräfta i appen." };
  } else if (status === "completed" && worker) {
    // Both sides are asked for a rating (lib/ratings.js). The one who approved is the actor and gets the prompt in the app instead.
    to = [worker, owner];
    note = { title: "Uppdraget är avslutat", body: "Kunden har bekräftat " + title + ". Utbetalningen är på väg. Betygsätt kunden i appen." };
    notes = {
      [owner]: { title: "Hur gick det?", body: "Betygsätt " + (await displayName(db, worker)) + " för " + title + "." },
    };
  } else if (status === "cancelled") {
    to = [owner, worker];
    note = { title: "Bokningen är avbokad", body: title.charAt(0).toUpperCase() + title.slice(1) + " har avbokats." };
  }
  if (!note) return { sent: 0 };
  if (!(await claim(db, "j_" + jobId + "_" + status))) return { sent: 0, duplicate: true };
  const recipients = to.filter((item) => item && item !== actorUid);
  const peerFor = (uid) => (uid === owner ? worker : owner);
  let sent = 0;
  for (const uid of recipients) {
    const result = await pushToUsers(db, [uid], { ...(notes[uid] || note), actorUid, thread: jobId, data: { kind: "job", jobId, peer: peerFor(uid) || "" } }, deps);
    sent += result.sent || 0;
  }
  return { sent };
}

/** The customer has paid: tell the worker the booking is confirmed. Called from the Stripe webhook. */
export async function notifyJobPaid(db, jobId, deps = {}) {
  if (!pushEnabled(deps)) return { sent: 0, skipped: "not_configured" };
  const snap = await db.collection("jobs").doc(jobId).get();
  if (!snap.exists) return { sent: 0 };
  const job = snap.data();
  const worker = job.workerId || job.assignedWorkerId || "";
  if (!worker) return { sent: 0 };
  if (!(await claim(db, "j_" + jobId + "_paid"))) return { sent: 0, duplicate: true };
  const name = await displayName(db, job.ownerId);
  return pushToUsers(db, [worker], {
    title: "Bokningen är betald",
    body: name + " har betalat för " + jobTitle(job) + ".",
    actorUid: job.ownerId,
    thread: jobId,
    data: { kind: "job", jobId, peer: job.ownerId || "" },
  }, deps);
}

/** "Anna S. kan göra jobbet för 900 kr. Totalt 990 kr." */
export function offerPushBody(name, amount) {
  const kr = (value) => new Intl.NumberFormat("sv-SE").format(value) + " kr";
  if (!(Number(amount) > 0)) return name + " skickade en offert.";
  const total = breakdownFromSek(Number(amount)).totalOre / 100;
  return name + " kan göra jobbet för " + kr(Number(amount)) + ". Totalt " + kr(total) + ".";
}

async function notifyOffer(db, uid, offerId, deps) {
  if (!pushEnabled(deps)) return { sent: 0, skipped: "not_configured" };
  if (!offerId || offerId.length > 128) fail(400, "Ogiltig offert");
  const snap = await db.collection("offers").doc(offerId).get();
  if (!snap.exists) fail(404, "Offerten finns inte");
  const offer = snap.data();
  if (offer.ownerId !== uid && offer.jobOwnerId !== uid) fail(403, "Du kan inte skicka här");
  const status = String(offer.status || "");
  let to = "";
  let note = null;
  const name = await displayName(db, uid);
  if (status === "pending" && offer.ownerId === uid) {
    to = offer.jobOwnerId;
    const amount = Number(offer.amount);
    note = { title: "Ny offert", body: offerPushBody(name, amount) };
  } else if (status === "accepted" && offer.jobOwnerId === uid) {
    to = offer.ownerId;
    note = { title: "Din offert är accepterad", body: name + " accepterade din offert." };
  }
  if (!note) return { sent: 0 };
  if (!(await claim(db, "o_" + offerId + "_" + status))) return { sent: 0, duplicate: true };
  return pushToUsers(db, [to], { ...note, actorUid: uid, thread: offer.jobId || offerId, data: { kind: "chat", peer: uid, ...(offer.jobId ? { jobId: offer.jobId } : {}) } }, deps);
}

/** POST /api/support/push/notify from the app right after it wrote a message, offer or job change. */
export async function notifyForUser(db, uid, body = {}, deps = {}) {
  const kind = String(body.kind || "");
  if (kind === "message") return notifyMessage(db, uid, String(body.chatId || ""), String(body.messageId || ""), deps);
  if (kind === "offer") return notifyOffer(db, uid, String(body.offerId || ""), deps);
  if (kind === "job") {
    const jobId = String(body.jobId || "");
    if (!jobId || jobId.length > 128) fail(400, "Ogiltigt uppdrag");
    const snap = await db.collection("jobs").doc(jobId).get();
    if (!snap.exists) fail(404, "Uppdraget finns inte");
    const job = snap.data();
    if (job.ownerId !== uid && (job.workerId || job.assignedWorkerId) !== uid) fail(403, "Du kan inte skicka här");
    return notifyJobStatus(db, jobId, uid, deps);
  }
  fail(400, "Okänd händelse");
}

/** Never lets a push problem break the request that triggered it. */
export async function safePush(task) {
  try {
    return await task();
  } catch (error) {
    console.warn("VELIO push: skipped", error?.message || error);
    return { sent: 0 };
  }
}
