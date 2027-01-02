import assert from "node:assert/strict";
import test from "node:test";
import { fakeDb } from "./fakes.mjs";
import { renotifyOpenJobs, dueReminder } from "../lib/renotify-jobs.js";

const H = 3600000;
const T = Date.parse("2026-12-30T12:00:00Z");

function setup(jobPatch = {}) {
  const helper = (extra = {}) => ({
    published: true, profileVisibility: "public", services: ["Trädgård & utemiljö"],
    lat: 62, lng: 17, radiusKm: 10, lastActiveAt: T - H, ...extra,
  });
  return fakeDb({
    jobs: { j1: { ownerId: "owner", status: "open", title: "Plantering av träd", category: "Trädgård & utemiljö",
      schedule: { serviceId: "trad" }, fuzzLat: 62, fuzzLng: 17, areaLabel: "Strömsbruk", createdAt: T, ...jobPatch } },
    businesses: {
      owner: helper(),
      good: helper({ services: ["stad", "handla", "mon", "it", "oms", "trad"] }),
      wrong: helper({ services: ["IT & teknik"] }),
      far: helper({ lat: 63 }),
      private: helper({ profileVisibility: "private" }),
      unpublished: helper({ published: false }),
      old: helper({ lastActiveAt: T - 31 * 24 * H }),
      blocked1: helper(),
      blocked2: helper(),
    },
    blocks: {
      b1: { blockerId: "owner", blockedId: "blocked1" },
      b2: { blockerId: "blocked2", blockedId: "owner" },
    },
  });
}

test("reminders go only to matching helpers, once at 24 hours and once at 72 hours", async () => {
  const db = setup();
  // Model Firestore's serializable transactions.
  let queue = Promise.resolve();
  const run = db.runTransaction;
  db.runTransaction = (fn) => {
    const result = queue.then(() => run(fn));
    queue = result.catch(() => undefined);
    return result;
  };
  const sent = [];
  const push = async (db, ids, note) => { sent.push({ ids, note }); return { sent: ids.length }; };
  await renotifyOpenJobs(db, { now: T + 23 * H, push });
  assert.equal(sent.length, 0);
  await Promise.all([
    renotifyOpenJobs(db, { now: T + 24 * H, push }),
    renotifyOpenJobs(db, { now: T + 24 * H, push }),
  ]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].ids, ["good"]);
  assert.equal(sent[0].note.body, "Uppdrag nära dig: Plantering av träd");
  assert.equal(db.raw("jobs", "j1").renotifyCount, 1);
  assert.ok(db.raw("jobs", "j1").renotifiedAt);
  assert.equal(db.raw("users/good/notifications", "job-reminder-j1-1").title, "Uppdrag nära dig: Plantering av träd");
  await renotifyOpenJobs(db, { now: T + 48 * H, push });
  assert.equal(sent.length, 1);
  await renotifyOpenJobs(db, { now: T + 72 * H, push });
  assert.equal(sent.length, 2);
  assert.equal(db.raw("jobs", "j1").renotifyCount, 2);
  await renotifyOpenJobs(db, { now: T + 200 * H, push });
  assert.equal(sent.length, 2);
  for (const item of sent) assert.deepEqual(item.note.data, { kind: "job", jobId: "j1", route: "mission-helper" });
  for (const stage of [1, 2]) {
    const note = db.raw("users/good/notifications", "job-reminder-j1-" + stage);
    assert.equal(note.jobId, "j1");
    assert.equal(note.route, "mission-helper");
  }
});

test("taken, cancelled, direct and private missions do not send reminders", async () => {
  for (const patch of [
    { status: "assigned", workerId: "good" },
    { status: "completed" },
    { status: "cancelled" },
    { workerId: "good" },
    { paymentStatus: "succeeded" },
    { schedule: { serviceId: "trad", directWorkerId: "good" } },
    { visibility: "private" },
  ]) {
    const db = setup(patch);
    let count = 0;
    await renotifyOpenJobs(db, { now: T + 30 * H, push: async () => { count++; return { sent: 1 }; } });
    assert.equal(count, 0, JSON.stringify(patch));
  }
});

test("an accepted offer stops reminders and an overdue mission sends only one", async () => {
  const db = setup();
  await db.collection("offers").doc("o1").set({ jobId: "j1", status: "accepted" });
  let count = 0;
  const push = async () => { count++; return { sent: 1 }; };
  await renotifyOpenJobs(db, { now: T + 30 * H, push });
  assert.equal(count, 0);
  const late = setup();
  assert.equal(dueReminder(late.raw("jobs", "j1"), T + 100 * H), 2);
  await renotifyOpenJobs(late, { now: T + 100 * H, push });
  await renotifyOpenJobs(late, { now: T + 101 * H, push });
  assert.equal(count, 1);
});
