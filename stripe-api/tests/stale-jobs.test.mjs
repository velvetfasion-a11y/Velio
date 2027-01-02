import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fakeDb } from "./fakes.mjs";
import { checkStaleJobs } from "../lib/stale-jobs.js";
import { renotifyOpenJobs, millis } from "../lib/renotify-jobs.js";
import { MISSION_STALE_DAYS, MISSION_GRACE_DAYS } from "../lib/mission-activity.js";

const D = 86400000;
const H = 3600000;
const T = Date.parse("2026-12-01T12:00:00Z");

function setup(patch = {}, extra = {}) {
  const db = fakeDb({
    jobs: { j1: { ownerId: "owner", status: "open", title: "Plantering av träd", category: "trad",
      schedule: { serviceId: "trad" }, fuzzLat: 62, fuzzLng: 17, createdAt: T, updatedAt: T, ...patch } },
    users: { owner: { displayName: "Test" } },
    businesses: { helper: { published: true, profileVisibility: "public", services: ["trad"],
      lat: 62, lng: 17, radiusKm: 10, lastActiveAt: T + 30 * D } },
    ...extra,
  });
  let queue = Promise.resolve();
  const run = db.runTransaction;
  db.runTransaction = (fn) => {
    const result = queue.then(() => run(fn));
    queue = result.catch(() => undefined);
    return result;
  };
  const sent = [];
  const push = async (db, ids, note) => { sent.push({ ids, ...note }); return { sent: ids.length }; };
  const tick = async (now) => {
    await checkStaleJobs(db, { now, push });
    await renotifyOpenJobs(db, { now, push });
  };
  return { db, sent, push, tick };
}

test("mission activity thresholds match the app", () => {
  assert.equal(MISSION_STALE_DAYS, 14);
  assert.equal(MISSION_GRACE_DAYS, 3);
  const app = readFileSync(new URL("../../src/lib/velio/activity.ts", import.meta.url), "utf8");
  assert.match(app, /MISSION_STALE_DAYS = 14/);
  assert.match(app, /MISSION_GRACE_DAYS = 3/);
});

test("customer gets one friendly notice at 14 days, then the mission is archived after 3 days", async () => {
  const { db, sent, push, tick } = setup();
  await checkStaleJobs(db, { now: T + 14 * D - 1, push });
  assert.equal(sent.length, 0);
  await Promise.all([
    checkStaleJobs(db, { now: T + 14 * D, push }),
    checkStaleJobs(db, { now: T + 14 * D, push }),
  ]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].ids, ["owner"]);
  assert.equal(sent[0].title, "Behöver du fortfarande hjälp?");
  assert.equal(sent[0].body, "Uppdatera ditt uppdrag ”Plantering av träd” så når det fler hjälpare.");
  assert.equal(millis(db.raw("jobs", "j1").noticeSentAt), T + 14 * D);
  const notes = await db.collection("users").doc("owner").collection("notifications").get();
  assert.equal(notes.docs.length, 1);
  assert.equal(notes.docs[0].data().jobId, "j1");
  assert.ok(notes.docs[0].id.startsWith("mission-stale-"));

  await tick(T + 15 * D);
  await tick(T + 17 * D - 1);
  assert.equal(sent.length, 1);
  assert.equal(db.raw("jobs", "j1").status, "open");
  await tick(T + 17 * D);
  assert.equal(db.raw("jobs", "j1").status, "archived");
  assert.equal(db.raw("jobs", "j1").title, "Plantering av träd");
  assert.equal(sent.length, 1);
  await tick(T + 20 * D);
  assert.equal(sent.length, 1);
});

test("edits, refreshes, offers and related messages count as activity", async () => {
  const recent = T + 13 * D;
  const cases = [
    [{ updatedAt: recent }, {}],
    [{ lastActiveAt: recent }, {}],
    [{}, { offers: { o: { jobId: "j1", status: "pending", createdAt: recent } } }],
    [{}, { offers: { o: { jobId: "j1", status: "declined", createdAt: T, updatedAt: recent } } }],
    [{}, { chats: { c: { participantIds: ["owner", "helper"] } }, "chats/c/messages": { m: { jobId: "j1", createdAt: recent } } }],
    [{}, { chats: { c: { participantIds: ["owner", "helper"], jobId: "j1" } }, "chats/c/messages": { m: { createdAt: recent } } }],
  ];
  for (const [job, extra] of cases) {
    const { db, sent, push } = setup(job, extra);
    const result = await checkStaleJobs(db, { now: T + 14 * D, push });
    assert.equal(result.errors, 0);
    assert.equal(sent.length, 0, JSON.stringify({ job, extra }));
    await checkStaleJobs(db, { now: recent + 14 * D, push });
    assert.equal(sent.length, 1);
    assert.equal(db.raw("jobs", "j1").status, "open");
  }
  const unrelated = setup({}, {
    offers: { o: { jobId: "other", createdAt: recent } },
    chats: { c: { participantIds: ["owner", "helper"], jobId: "j1" } },
    "chats/c/messages": { m: { jobId: "other", createdAt: recent } },
  });
  await checkStaleJobs(unrelated.db, { now: T + 14 * D, push: unrelated.push });
  assert.equal(unrelated.sent.length, 1);
});

test("refreshing or new activity during the grace period starts a new cycle", async () => {
  for (const kind of ["refresh", "offer", "message"]) {
    const { db, sent, push } = setup({}, { chats: { c: { participantIds: ["owner", "helper"], jobId: "j1" } } });
    await checkStaleJobs(db, { now: T + 14 * D, push });
    const fresh = T + 16 * D;
    if (kind === "refresh") await db.collection("jobs").doc("j1").set({ updatedAt: fresh, lastActiveAt: fresh, noticeSentAt: null }, { merge: true });
    if (kind === "offer") await db.collection("offers").doc("o").set({ jobId: "j1", status: "pending", createdAt: fresh });
    if (kind === "message") await db.collection("chats").doc("c").collection("messages").doc("m").set({ jobId: "j1", createdAt: fresh });
    await checkStaleJobs(db, { now: T + 17 * D, push });
    assert.equal(db.raw("jobs", "j1").status, "open", kind);
    assert.equal(db.raw("jobs", "j1").noticeSentAt, null);
    await checkStaleJobs(db, { now: fresh + 14 * D, push });
    assert.equal(sent.length, 2, kind);
  }
});

test("taken, cancelled and accepted missions are neither notified nor archived", async () => {
  for (const patch of [
    { status: "assigned", workerId: "helper" },
    { status: "completed" },
    { status: "cancelled" },
    { paymentStatus: "succeeded" },
    { assignedWorkerId: "helper" },
  ]) {
    const { db, sent, push } = setup(patch);
    await checkStaleJobs(db, { now: T + 30 * D, push });
    assert.equal(sent.length, 0);
    assert.notEqual(db.raw("jobs", "j1").status, "archived");
  }
  const { db, sent, push } = setup();
  await checkStaleJobs(db, { now: T + 14 * D, push });
  await db.collection("jobs").doc("j1").set({ status: "assigned", workerId: "helper" }, { merge: true });
  await checkStaleJobs(db, { now: T + 18 * D, push });
  assert.equal(db.raw("jobs", "j1").status, "assigned");
  assert.equal(sent.length, 1);

  const accepted = setup({}, { offers: { o: { jobId: "j1", status: "accepted", createdAt: T } } });
  await checkStaleJobs(accepted.db, { now: T + 20 * D, push: accepted.push });
  assert.equal(accepted.sent.length, 0);
  assert.equal(accepted.db.raw("jobs", "j1").status, "open");
});

test("helper reminders and customer inactivity notices do not overlap; republishing starts fresh", async () => {
  const early = setup();
  await early.tick(T + 24 * H);
  await early.tick(T + 72 * H);
  await early.tick(T + 14 * D);
  assert.deepEqual(early.sent.map((n) => n.ids[0]), ["helper", "helper", "owner"]);

  const late = setup();
  await late.tick(T + 30 * D);
  await late.tick(T + 31 * D);
  assert.deepEqual(late.sent.map((n) => n.ids[0]), ["owner"]);

  await late.tick(T + 33 * D);
  assert.equal(late.db.raw("jobs", "j1").status, "archived");
  const again = T + 34 * D;
  await late.db.collection("jobs").doc("j1").set({
    status: "open", updatedAt: again, lastActiveAt: again, reopenedAt: again, noticeSentAt: null, renotifyCount: 0,
  }, { merge: true });
  await late.tick(again + H);
  assert.equal(late.sent.length, 1);
  await late.tick(again + D);
  assert.equal(late.sent.at(-1).ids[0], "helper");
  await late.tick(again + 14 * D);
  assert.equal(late.sent.at(-1).ids[0], "owner");
});

test("stale notices open the owner's mission and hourly runs send only one per stale period", async () => {
  const { db, sent, push } = setup();
  assert.equal((await checkStaleJobs(db, { now: T + 14 * D, push })).notified, 1);
  for (let hour = 1; hour <= 96; hour++) {
    const now = T + 14 * D + hour * H;
    // A delayed duplicate from the first run must not create another notice either.
    await Promise.all([checkStaleJobs(db, { now, push }), checkStaleJobs(db, { now, push })]);
  }
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].data, { kind: "job", jobId: "j1", route: "mission-owner" });
  const notes = await db.collection("users").doc("owner").collection("notifications").get();
  assert.equal(notes.docs.length, 1);
  assert.equal(notes.docs[0].data().route, "mission-owner");
  assert.equal(db.raw("jobs", "j1").status, "archived");
});
