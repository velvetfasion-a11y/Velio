import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync, createPublicKey, verify } from "node:crypto";
import {
  apnsConfig,
  messageEvent,
  messageNote,
  notifyForUser,
  notifyJobPaid,
  notifyJobStatus,
  providerToken,
  pushToUsers,
  registerDevice,
  unregisterDevice,
} from "../lib/push.js";
import { fakeDb } from "./fakes.mjs";

const T1 = "a".repeat(64);
const T2 = "b".repeat(64);
const T3 = "c".repeat(64);

function recorder(status = 200, reason = "") {
  const calls = [];
  const send = async (devices, payload) => {
    calls.push({ devices, payload });
    return devices.map((d) => ({ token: d.token, status: typeof status === "function" ? status(d) : status, reason }));
  };
  return { calls, send };
}

const seed = (extra = {}) => ({
  // Pushes carry the public name (shortName), never the full legal name kept in users/{uid}.
  users: { cust: { displayName: "Anna Svensson", verifiedName: "Anna Svensson" }, w1: { displayName: "Bo Byggare" } },
  publicIdentity: { cust: { shortName: "Anna S.", publicName: "Anna S." }, w1: { shortName: "Bo B.", publicName: "Bo B." } },
  pushTokens: { [T1]: { uid: "w1", env: "production" }, [T2]: { uid: "cust", env: "production" } },
  chats: { c1: { participantIds: ["cust", "w1"] } },
  "chats/c1/messages": {
    m1: { senderId: "cust", text: "Hej! Jag skulle vilja boka dig för Städning.\nTvätta fönstren på baksidan\nNär: imorgon\nVar: Gatan 1", jobId: "j1", createdAt: Date.now() },
    t1: { senderId: "w1", type: "time_confirmation", date: "16 dec", time: "10:00", status: "confirmed", jobId: "j1", createdAt: Date.now() },
    old: { senderId: "cust", text: "gammalt", createdAt: Date.now() - 60 * 60 * 1000 },
  },
  jobs: { j1: { ownerId: "cust", workerId: "w1", title: "Fönsterputs", status: "worker_completed" } },
  ...extra,
});

test("registerDevice stores the token for the signed-in user only; bad tokens are refused", async () => {
  const db = fakeDb();
  await registerDevice(db, "u1", { token: T3.toUpperCase() });
  assert.equal(db.raw("pushTokens", T3).uid, "u1");
  assert.equal(db.raw("pushTokens", T3).env, "production");
  await assert.rejects(registerDevice(db, "u1", { token: "nope" }), (e) => e.status === 400);
  // Another account signing in on the same phone takes the token over.
  await registerDevice(db, "u2", { token: T3, env: "sandbox" });
  assert.equal(db.raw("pushTokens", T3).uid, "u2");
  assert.equal(db.raw("pushTokens", T3).env, "sandbox");
});

test("unregisterDevice removes only the caller's own token", async () => {
  const db = fakeDb({ pushTokens: { [T1]: { uid: "w1" } } });
  await unregisterDevice(db, "someone", { token: T1 });
  assert.ok(db.raw("pushTokens", T1));
  await unregisterDevice(db, "w1", { token: T1 });
  assert.equal(db.raw("pushTokens", T1), undefined);
});

test("a new booking message pushes the worker once, never the sender", async () => {
  const db = fakeDb(seed());
  const rec = recorder();
  const result = await notifyForUser(db, "cust", { kind: "message", chatId: "c1", messageId: "m1" }, { send: rec.send });
  assert.equal(result.sent, 1);
  assert.deepEqual(rec.calls[0].devices.map((d) => d.token), [T1]);
  assert.equal(rec.calls[0].payload.aps.alert.title, "Ny bokningsförfrågan");
  assert.equal(rec.calls[0].payload.aps.alert.body, "Anna S.: Tvätta fönstren på baksidan");
  assert.deepEqual(rec.calls[0].payload.velio, { kind: "chat", peer: "cust", chatId: "c1", jobId: "j1" });
  const again = await notifyForUser(db, "cust", { kind: "message", chatId: "c1", messageId: "m1" }, { send: rec.send });
  assert.equal(again.duplicate, true);
  assert.equal(rec.calls.length, 1);
});

test("only the author can announce a new message, and only participants can call at all", async () => {
  const db = fakeDb(seed());
  const rec = recorder();
  await assert.rejects(notifyForUser(db, "w1", { kind: "message", chatId: "c1", messageId: "m1" }, { send: rec.send }), (e) => e.status === 403);
  await assert.rejects(notifyForUser(db, "x", { kind: "message", chatId: "c1", messageId: "m1" }, { send: rec.send }), (e) => e.status === 403);
  const stale = await notifyForUser(db, "cust", { kind: "message", chatId: "c1", messageId: "old" }, { send: rec.send });
  assert.equal(stale.sent, 0);
  assert.equal(rec.calls.length, 0);
});

test("a confirmed time goes back to the worker who proposed it", async () => {
  const db = fakeDb(seed());
  const rec = recorder();
  await assert.rejects(notifyForUser(db, "w1", { kind: "message", chatId: "c1", messageId: "t1" }, { send: rec.send }), (e) => e.status === 403);
  const result = await notifyForUser(db, "cust", { kind: "message", chatId: "c1", messageId: "t1" }, { send: rec.send });
  assert.equal(result.sent, 1);
  assert.deepEqual(rec.calls[0].devices.map((d) => d.token), [T1]);
  assert.equal(rec.calls[0].payload.aps.alert.title, "Tiden är bekräftad");
});

test("tokens Apple reports as dead are deleted", async () => {
  const db = fakeDb(seed());
  const rec = recorder(410, "Unregistered");
  const result = await pushToUsers(db, ["w1"], { title: "t", body: "b", actorUid: "cust" }, { send: rec.send });
  assert.equal(result.sent, 0);
  assert.equal(db.raw("pushTokens", T1), undefined);
  assert.ok(db.raw("pushTokens", T2));
});

test("without APNs credentials nothing is sent or recorded", async () => {
  const db = fakeDb(seed());
  const result = await notifyForUser(db, "cust", { kind: "message", chatId: "c1", messageId: "m1" }, { config: null });
  assert.equal(result.skipped, "not_configured");
  assert.equal(apnsConfig({}), null);
});

test("job status pushes go to the other party", async () => {
  const db = fakeDb(seed());
  const rec = recorder();
  const done = await notifyJobStatus(db, "j1", "w1", { send: rec.send });
  assert.equal(done.sent, 1);
  assert.deepEqual(rec.calls[0].devices.map((d) => d.token), [T2]);
  assert.equal(rec.calls[0].payload.aps.alert.title, "Uppdraget är klart");
  assert.deepEqual(rec.calls[0].payload.velio, { kind: "job", jobId: "j1", peer: "w1" });
  const paid = await notifyJobPaid(db, "j1", { send: rec.send });
  assert.equal(paid.sent, 1);
  assert.deepEqual(rec.calls[1].devices.map((d) => d.token), [T1]);
  await assert.rejects(notifyForUser(db, "x", { kind: "job", jobId: "j1" }, { send: rec.send }), (e) => e.status === 403);
});

test("card events and texts", () => {
  assert.equal(messageEvent({ type: "on_the_way", status: "enroute" }), "new");
  assert.equal(messageEvent({ type: "on_the_way", status: "arrived" }), "arrived");
  assert.equal(messageEvent({ type: "final_price", status: "paid" }), "");
  assert.equal(messageNote({ type: "on_the_way", etaMin: 12 }, "new", "Bo").body, "Bo är på väg, ca 12 min.");
  assert.equal(messageNote({ text: "Hallå" }, "new", "Bo").title, "Bo");
});

test("provider token is an ES256 JWT signed with the APNs key", () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const cfg = apnsConfig({ APNS_KEY_ID: "KEY1234567", APNS_TEAM_ID: "TEAM123456", APNS_KEY_P8: Buffer.from(pem).toString("base64") });
  assert.ok(cfg);
  const jwt = providerToken(cfg, 1_700_000_000_000);
  const [h, p, s] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "ES256", kid: "KEY1234567" });
  assert.equal(JSON.parse(Buffer.from(p, "base64url")).iss, "TEAM123456");
  const ok = verify("sha256", Buffer.from(h + "." + p), { key: createPublicKey(privateKey), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
  assert.equal(ok, true);
});
