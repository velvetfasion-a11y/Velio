import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { handleClientError } from "../lib/client-error.js";
import {
  buildAlertPayload,
  claimAlertSlot,
  dedupeKey,
  resetMemoryState,
  sendErrorAlert,
  signatureHeader,
} from "../lib/error-alert.js";

const ENV = { ERROR_ALERT_WEBHOOK_URL: "https://hooks.example.test/velio", ERROR_ALERT_WEBHOOK_SECRET: "test-secret" };

function fakeRes() {
  return {
    statusCode: 0,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function recorder(status = 200) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return { status, ok: status < 300 };
  };
  fn.calls = calls;
  return fn;
}

/** In-memory Firestore stand-in with transactions. */
function txDb() {
  const docs = new Map();
  return {
    docs,
    collection: (name) => ({
      doc: (id) => ({ key: name + "/" + id }),
      add: async () => ({ id: "doc1" }),
    }),
    async runTransaction(fn) {
      return fn({
        get: async (ref) => ({ exists: docs.has(ref.key), data: () => docs.get(ref.key) }),
        set: (ref, data) => docs.set(ref.key, { ...(docs.get(ref.key) || {}), ...data }),
      });
    },
  };
}

test("VE-21 signature: Stripe-style t=<unix>,v1=<hex hmac of t.rawBody>", () => {
  const body = JSON.stringify({ type: "velio.client_error", message: "x" });
  const t = 1797430000;
  const expected = createHmac("sha256", "test-secret").update(t + "." + body).digest("hex");
  const header = signatureHeader("test-secret", body, t);
  assert.equal(header, "t=" + t + ",v1=" + expected);
  assert.match(header, /^t=\d+,v1=[0-9a-f]{64}$/);
});

test("VE-21 alert: posts signed JSON with all context fields", async () => {
  resetMemoryState();
  const fetchImpl = recorder(202);
  const report = {
    message: "VE-21 test",
    stack: "Error: VE-21 test\n at x",
    code: "E1",
    route: "/app/",
    action: "login | tap: Logga in",
    source: "login",
    platform: "ios",
    channel: "ios-native",
    userAgent: "UA",
    app: "ios",
  };
  const result = await sendErrorAlert({ db: null, id: "abc123", report, uid: "", now: 1_800_000_000_000, env: ENV, fetchImpl });
  assert.equal(result.status, "sent");
  assert.equal(result.webhookStatus, 202);
  assert.equal(fetchImpl.calls.length, 1);
  const { url, init } = fetchImpl.calls[0];
  assert.equal(url, ENV.ERROR_ALERT_WEBHOOK_URL);
  assert.equal(init.method, "POST");
  assert.equal(init.headers["Content-Type"], "application/json");
  assert.equal(init.headers["X-Velio-Signature"], signatureHeader(ENV.ERROR_ALERT_WEBHOOK_SECRET, init.body, 1_800_000_000));
  const payload = JSON.parse(init.body);
  assert.equal(payload.type, "velio.client_error");
  assert.equal(payload.id, "abc123");
  assert.equal(payload.action, "login | tap: Logga in");
  assert.equal(payload.platform, "ios");
  assert.equal(payload.channel, "ios-native");
  assert.equal(payload.uid, null);
  assert.equal(payload.timestamp, new Date(1_800_000_000_000).toISOString());
  assert.equal(payload.stack, report.stack);
  assert.equal(payload.count, 1);
});

test("VE-21 alert: missing env vars skip the alert", async () => {
  resetMemoryState();
  const fetchImpl = recorder();
  const report = { message: "x", route: "/" };
  assert.equal((await sendErrorAlert({ db: null, id: "1", report, env: {}, fetchImpl })).status, "skipped-missing-env");
  assert.equal((await sendErrorAlert({ db: null, id: "1", report, env: { ERROR_ALERT_WEBHOOK_URL: ENV.ERROR_ALERT_WEBHOOK_URL }, fetchImpl })).status, "skipped-missing-env");
  assert.equal((await sendErrorAlert({ db: null, id: "1", report, env: { ERROR_ALERT_WEBHOOK_SECRET: "s" }, fetchImpl })).status, "skipped-missing-env");
  assert.equal(fetchImpl.calls.length, 0);
});

test("VE-21 dedupe: one alert per message+route per 10 minutes; later alert reports suppressed count", async () => {
  resetMemoryState();
  const db = txDb();
  const fetchImpl = recorder();
  const report = { message: "same", route: "/app/" };
  const t0 = 1_800_000_000_000;
  assert.equal((await sendErrorAlert({ db, id: "a", report, now: t0, env: ENV, fetchImpl })).status, "sent");
  assert.equal((await sendErrorAlert({ db, id: "b", report, now: t0 + 60_000, env: ENV, fetchImpl })).status, "suppressed-duplicate");
  assert.equal((await sendErrorAlert({ db, id: "c", report, now: t0 + 9 * 60_000, env: ENV, fetchImpl })).status, "suppressed-duplicate");
  // Different route = different signature.
  assert.equal((await sendErrorAlert({ db, id: "d", report: { message: "same", route: "/other/" }, now: t0 + 60_000, env: ENV, fetchImpl })).status, "sent");
  assert.equal((await sendErrorAlert({ db, id: "e", report, now: t0 + 10 * 60_000 + 1, env: ENV, fetchImpl })).status, "sent");
  assert.equal(fetchImpl.calls.length, 3);
  const last = JSON.parse(fetchImpl.calls[2].init.body);
  assert.equal(last.dedupe.suppressedSinceLastAlert, 2);
  assert.equal(last.count, 4);
  assert.equal(last.dedupe.key, dedupeKey("same", "/app/"));
});

test("VE-21 dedupe: global cap of 30 alerts per hour", async () => {
  resetMemoryState();
  const db = txDb();
  const t0 = 1_800_000_000_000;
  let sent = 0;
  for (let i = 0; i < 35; i += 1) {
    const r = await claimAlertSlot(db, dedupeKey("m" + i, "/"), t0 + i * 1000);
    if (r.send) sent += 1;
    else assert.equal(r.reason, "global-cap");
  }
  assert.equal(sent, 30);
  const later = await claimAlertSlot(db, dedupeKey("later", "/"), t0 + 61 * 60_000);
  assert.equal(later.send, true);
});

test("VE-21 alert: webhook failure or timeout never throws", async () => {
  resetMemoryState();
  const failing = async () => {
    throw new Error("network down");
  };
  const r1 = await sendErrorAlert({ db: null, id: "x", report: { message: "f1" }, env: ENV, fetchImpl: failing });
  assert.equal(r1.status, "failed");
  const hanging = (url, init) =>
    new Promise((_, reject) => {
      init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    });
  const r2 = await sendErrorAlert({ db: null, id: "y", report: { message: "f2" }, env: ENV, fetchImpl: hanging, timeoutMs: 50 });
  assert.equal(r2.status, "failed");
  assert.equal(r2.reason, "timeout");
  const brokenDb = { collection: () => { throw new Error("db down"); }, runTransaction: async () => { throw new Error("db down"); } };
  const fetchImpl = recorder();
  const r3 = await sendErrorAlert({ db: brokenDb, id: "z", report: { message: "f3" }, env: ENV, fetchImpl });
  assert.equal(r3.status, "sent");
});

test("VE-21 client-error endpoint: stores new context fields, alerts once stored, 202 even if alert throws", async () => {
  const saved = [];
  const alerts = [];
  const db = { collection: (name) => ({ add: async (doc) => { saved.push({ name, doc }); return { id: "err42" }; } }) };
  const deps = {
    adminDb: () => db,
    userFromRequest: async () => ({ uid: "" }),
    sendErrorAlert: async (args) => {
      alerts.push(args);
      throw new Error("alert exploded");
    },
  };
  const res = fakeRes();
  await handleClientError(
    {
      method: "POST",
      headers: { "x-forwarded-for": "10.21.0.1" },
      body: JSON.stringify({
        message: "VE-21 test",
        source: "test",
        action: "test | tap: X for me@example.com",
        platform: "ios",
        channel: "testflight",
        build: "abc",
        route: "/app/",
      }),
    },
    res,
    deps,
  );
  assert.equal(res.statusCode, 202);
  assert.equal(saved[0].doc.platform, "ios");
  assert.equal(saved[0].doc.channel, "testflight");
  assert.match(saved[0].doc.action, /\[e-post\]/);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].id, "err42");

  // Unknown platform/channel values fall back safely; rate-limited reports are not alerted.
  const res2 = fakeRes();
  await handleClientError({ method: "POST", headers: { "x-forwarded-for": "10.21.0.2" }, body: { message: "m", platform: "toaster", channel: "x", app: "ios" } }, res2, { ...deps, sendErrorAlert: async (a) => alerts.push(a) });
  assert.equal(saved[1].doc.platform, "ios");
  assert.equal(saved[1].doc.channel, "ios-native");

  // Store failure: no alert (only stored reports alert), still 202.
  const before = alerts.length;
  const res3 = fakeRes();
  await handleClientError({ method: "POST", headers: { "x-forwarded-for": "10.21.0.3" }, body: { message: "m" } }, res3, {
    ...deps,
    adminDb: () => ({ collection: () => ({ add: async () => { throw new Error("store down"); } }) }),
    sendErrorAlert: async (a) => alerts.push(a),
  });
  assert.equal(res3.statusCode, 202);
  assert.equal(alerts.length, before);

  const codes = [];
  for (let i = 0; i < 21; i += 1) {
    const r = fakeRes();
    await handleClientError({ method: "POST", headers: { "x-forwarded-for": "10.21.0.9" }, body: { message: "flood" + i } }, r, { ...deps, sendErrorAlert: async (a) => alerts.push(a) });
    codes.push(r.statusCode);
  }
  assert.equal(codes[20], 429);
  assert.equal(alerts.length, before + 20);
});

test("VE-21 payload builder: legacy reports without platform fall back to app flag", () => {
  const p = buildAlertPayload({ id: "", report: { message: "m", app: "ios", source: "toast" }, uid: "u1" });
  assert.equal(p.platform, "ios");
  assert.equal(p.channel, "ios-native");
  assert.equal(p.action, "toast");
  assert.equal(p.uid, "u1");
  assert.equal(p.id, null);
});
