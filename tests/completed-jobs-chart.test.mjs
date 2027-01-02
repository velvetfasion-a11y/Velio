import test from "node:test";
import assert from "node:assert/strict";
import {
  bucketTotal,
  completedWorkTimes,
  isoWeekNumber,
  jobsWord,
  monthBuckets,
  startOfWeek,
  weekBuckets,
} from "../src/lib/velio/completed-jobs.ts";

// Sunday 27 Dec 2026, local time. ISO week 52.
const now = new Date(2026, 11, 27, 15, 0);
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();

test("ISO week numbers", () => {
  assert.equal(isoWeekNumber(new Date(2026, 11, 27)), 52);
  assert.equal(isoWeekNumber(new Date(2026, 11, 21)), 52);
  assert.equal(isoWeekNumber(new Date(2027, 0, 3)), 53);
  assert.equal(isoWeekNumber(new Date(2027, 0, 4)), 1);
  assert.equal(isoWeekNumber(new Date(2026, 0, 1)), 1);
  assert.equal(startOfWeek(now).getDate(), 21);
});

test("only this worker's finished jobs count, once each", () => {
  const jobs = [
    { id: "a", workerId: "me", status: "completed", completedAt: at(2026, 12, 23) },
    { id: "a", workerId: "me", status: "completed", completedAt: at(2026, 12, 23) },
    { id: "b", workerId: "me", status: "worker_completed", workerCompletedAt: at(2026, 12, 24) },
    { id: "c", workerId: "other", status: "completed", completedAt: at(2026, 12, 24) },
    { id: "d", ownerId: "me", status: "completed", completedAt: at(2026, 12, 24) },
    { id: "e", workerId: "me", status: "assigned" },
    { id: "f", workerId: "me", status: "cancelled", completedAt: at(2026, 12, 24) },
    { id: "g", workerId: "me", status: "completed" },
  ];
  assert.deepEqual(completedWorkTimes(jobs, "me").sort(), [at(2026, 12, 23), at(2026, 12, 24)]);
  assert.deepEqual(completedWorkTimes(jobs, null), []);
});

test("week buckets Monday to Sunday", () => {
  const times = [at(2026, 12, 21), at(2026, 12, 23, 9), at(2026, 12, 23, 18), at(2026, 12, 27, 23), at(2026, 12, 20, 23), at(2026, 12, 28, 0)];
  const buckets = weekBuckets(times, now);
  assert.deepEqual(buckets.map((b) => b.label), ["Mån", "Tis", "Ons", "Tor", "Fre", "Lör", "Sön"]);
  assert.deepEqual(buckets.map((b) => b.count), [1, 0, 2, 0, 0, 0, 1]);
  assert.equal(buckets[6].current, true);
  assert.equal(buckets[6].name, "Söndag");
  assert.equal(bucketTotal(buckets), 4);
});

test("month buckets: last four weeks, current labelled Nu", () => {
  const times = [at(2026, 12, 2), at(2026, 12, 8), at(2026, 12, 15), at(2026, 12, 23), at(2026, 11, 29)];
  const buckets = monthBuckets(times, now);
  assert.deepEqual(buckets.map((b) => b.label), ["V.49", "V.50", "V.51", "Nu"]);
  assert.deepEqual(buckets.map((b) => b.count), [1, 1, 1, 1]);
  assert.equal(buckets[3].name, "Denna vecka");
  assert.equal(bucketTotal(buckets), 4);
});

test("empty data gives zero buckets, never invented jobs", () => {
  assert.equal(bucketTotal(weekBuckets([], now)), 0);
  assert.equal(bucketTotal(monthBuckets([], now)), 0);
  assert.equal(weekBuckets([], now).length, 7);
  assert.equal(jobsWord(1), "1 utfört uppdrag");
  assert.equal(jobsWord(0), "0 utförda uppdrag");
});
