import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { register } from "node:module";
import { fakeDb } from "./fakes.mjs";

register(new URL("../tests/moderation-owner-loader.mjs", import.meta.url));
const { default: support } = await import("../api/support/[...path].js");

const BLOCKED = "Vill köpa kokain kontant";
const REVIEW = "Söker nakenmodell för konstkurs";
let db;

beforeEach(() => {
  db = fakeDb({
    jobs: {
      mine: { ownerId: "alice", status: "pending_review" },
      other: { ownerId: "bob", workerId: "alice", status: "pending_review" },
      misleading: { ownerId: "bob", customerId: "alice", status: "pending_review" },
      ownerless: { status: "pending_review" },
    },
    moderationReports: {
      report: { uid: "alice", jobId: null, status: "pending" },
      foreign: { uid: "bob", jobId: null, status: "pending" },
    },
  });
  globalThis.__moderationTestDb = db;
});

async function call(route, body, uid = "alice") {
  let status = 200;
  let data;
  const res = {
    setHeader() {},
    status(code) { status = code; return this; },
    json(value) { data = value; return this; },
    end() { return this; },
  };
  await support({
    method: "POST",
    url: "/api/support/" + route,
    query: { path: [route] },
    headers: uid ? { authorization: uid } : {},
    body,
  }, res);
  return { status, data };
}

async function snapshot() {
  const out = {};
  for (const name of ["moderationReports", "alerts", "jobs"]) {
    const result = await db.collection(name).get();
    out[name] = result.docs.map((d) => [d.id, d.data()]);
  }
  return out;
}

const deniedIds = [
  "other", "misleading", "ownerless", "missing",
  "mine/private/address", ".", "..", "__name__",
  0, 42, true, ["mine"], { id: "mine" },
  "mine" + "x".repeat(128),
];

test("moderate and moderate-attach reject jobs the caller does not own without writing", async () => {
  const before = await snapshot();
  for (const jobId of deniedIds) {
    for (const text of [BLOCKED, REVIEW, "Städa sovrummet"]) {
      const result = await call("moderate", { type: "job", text, jobId, uid: "bob", ownerId: "bob" });
      assert.equal(result.status, 403, JSON.stringify({ jobId, result }));
    }
    if (jobId !== 0) {
      const result = await call("moderate-attach", { reportId: "report", jobId });
      assert.equal(result.status, 403, JSON.stringify({ jobId, result }));
    }
    assert.deepEqual(await snapshot(), before);
  }
});

test("owner can create a moderation report for their own job", async () => {
  for (const [text, decision] of [[BLOCKED, "block"], [REVIEW, "review"]]) {
    const result = await call("moderate", { type: "job", text, jobId: "mine" });
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal(result.data.decision, decision);
    const report = db.raw("moderationReports", result.data.reportId);
    assert.equal(report.uid, "alice");
    assert.equal(report.jobId, "mine");
  }
  const normal = await call("moderate", { type: "job", text: "Städa sovrummet", jobId: "mine" });
  assert.equal(normal.status, 200);
  assert.equal(normal.data.decision, "allow");
});

test("owner can attach their own job to their own report", async () => {
  const result = await call("moderate-attach", { reportId: "report", jobId: "mine" });
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(db.raw("moderationReports", "report").jobId, "mine");

  const before = await snapshot();
  const foreign = await call("moderate-attach", { reportId: "foreign", jobId: "mine" });
  assert.equal(foreign.status, 404);
  assert.deepEqual(await snapshot(), before);
});

test("moderation without a job ID still works before a job is created", async () => {
  for (const extra of [{}, { jobId: null }, { jobId: "" }]) {
    const result = await call("moderate", { type: "job", text: REVIEW, ...extra });
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal(db.raw("moderationReports", result.data.reportId).jobId, null);
  }
});

test("signed-out moderation requests return 401 without writing", async () => {
  const before = await snapshot();
  assert.equal((await call("moderate", { text: REVIEW, jobId: "mine" }, null)).status, 401);
  assert.equal((await call("moderate-attach", { reportId: "report", jobId: "mine" }, null)).status, 401);
  assert.deepEqual(await snapshot(), before);
});

test("a database error while checking the job creates no report or link", async () => {
  const before = await snapshot();
  globalThis.__moderationTestDb = {
    collection(name) {
      if (name === "jobs") throw new Error("database unavailable");
      return db.collection(name);
    },
  };
  assert.equal((await call("moderate", { text: REVIEW, jobId: "mine" })).status, 500);
  assert.equal((await call("moderate-attach", { reportId: "report", jobId: "mine" })).status, 500);
  assert.deepEqual(await snapshot(), before);
});
