import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";
import { fakeDb } from "./fakes.mjs";

register(new URL("../tests/moderation-owner-loader.mjs", import.meta.url));
const { default: support } = await import("../api/support/[...path].js");
const {
  strictModerationCheck, publishModeratedJob, moderateProfilePhotos, moderateChatImage, reviewModeratedReport,
} = await import("../lib/moderation-publish.js");
const { applyBookingChangeForUser } = await import("../lib/booking-change.js");

const IMG = "data:image/png;base64,iVBORw0KGgo=";
const IMG2 = "data:image/jpeg;base64,AAAA";
const env = { OPENAI_API_KEY: "test-only" };
function provider(sexual = 0, flagged = false) {
  return async (_url, init) => {
    const input = JSON.parse(init.body).input;
    return {
      ok: true,
      json: async () => ({ results: input.map(() => ({ flagged, category_scores: { sexual, "sexual/minors": 0, illicit: 0 } })) }),
    };
  };
}
const withProvider = (opts = {}) => strictModerationCheck({ ...opts, env, fetchImpl: provider() });
const withoutProvider = (opts = {}) => strictModerationCheck({ ...opts, env: {}, fetchImpl: async () => { throw new Error("must not call"); } });

function setup(extra = {}) {
  return fakeDb({
    jobs: {
      mine: { ownerId: "alice", status: "pending_review", title: "Städning", description: "Städa sovrummet", category: "Städning", ...extra },
      other: { ownerId: "bob", status: "pending_review", title: "Flytt", category: "Flytt" },
    },
    chats: {
      chat: { participantIds: ["alice", "bob"] },
      private: { participantIds: ["bob", "carol"] },
    },
  });
}
async function reports(db) {
  return (await db.collection("moderationReports").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
}

test("allowed stored job becomes open and uses stored content", async () => {
  const db = setup({ photos: [IMG] });
  let checked;
  const result = await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: async (content) => {
    checked = content;
    return withProvider(content);
  } });
  assert.equal(result.jobStatus, "open");
  assert.equal(db.raw("jobs", "mine").status, "open");
  assert.match(checked.text, /Städa sovrummet/);
  assert.deepEqual(checked.images, [IMG]);
  assert.equal((await reports(db)).length, 0);
});

test("blocked job becomes rejected", async () => {
  const db = setup({ description: "Vill köpa kokain kontant" });
  const result = await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: withoutProvider });
  assert.equal(result.decision, "block");
  assert.equal(db.raw("jobs", "mine").status, "rejected");
  const again = await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: withProvider });
  assert.equal(again.decision, "block");
  assert.equal(db.raw("jobs", "mine").status, "rejected");
});

test("missing provider queues both image and text jobs without duplicates", async () => {
  for (const extra of [{}, { photos: [IMG] }]) {
    const db = setup(extra);
    await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: withoutProvider });
    await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: withoutProvider });
    assert.equal(db.raw("jobs", "mine").status, "pending_review");
    const queued = await reports(db);
    assert.equal(queued.length, 1);
    assert.equal(queued[0].status, "pending");
  }
});

test("provider errors, invalid responses and unsupported images fail closed", async () => {
  const cases = [
    async () => { throw new Error("offline"); },
    async () => ({ ok: false, status: 500 }),
    async () => ({ ok: true, json: async () => ({ results: [] }) }),
    async () => ({ ok: true, json: async () => ({ results: [{ flagged: false }] }) }),
  ];
  for (const fetchImpl of cases) {
    const db = setup({ photos: [IMG] });
    await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: (c) => strictModerationCheck({ ...c, env, fetchImpl }) });
    assert.equal(db.raw("jobs", "mine").status, "pending_review");
    assert.equal((await reports(db))[0].reason, "provider_error");
  }
  for (const photos of [["https://example.com/image.png"], ["data:text/plain;base64,AAAA"]]) {
    const db = setup({ photos });
    await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: withProvider });
    assert.equal(db.raw("jobs", "mine").status, "pending_review");
  }
  const db = setup({ photos: [IMG] });
  await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: async () => ({ decision: "allow", provider: "heuristic" }) });
  assert.equal(db.raw("jobs", "mine").status, "pending_review");
});

test("provider classification rejects explicit content and flags uncertain content", async () => {
  const blocked = await strictModerationCheck({ text: "Hej", images: [IMG], env, fetchImpl: provider(0.99) });
  assert.equal(blocked.decision, "block");
  const flagged = await strictModerationCheck({ text: "Hej", images: [IMG], env, fetchImpl: provider(0, true) });
  assert.notEqual(flagged.decision, "allow");
});

test("a concurrent edit prevents publishing the previously checked content", async () => {
  const db = setup();
  await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: async (c) => {
    await db.collection("jobs").doc("mine").set({ description: "Helt nytt innehåll" }, { merge: true });
    return withProvider(c);
  } });
  assert.equal(db.raw("jobs", "mine").status, "pending_review");
});

test("admin approval publishes only the reviewed version", async () => {
  const db = setup();
  const first = await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: withoutProvider });
  await db.collection("jobs").doc("mine").set({ title: "Ny titel" }, { merge: true });
  await assert.rejects(reviewModeratedReport(db, { id: first.reportId, adminUid: "admin", action: "approve" }), { status: 409 });
  const second = await publishModeratedJob(db, { jobId: "mine", uid: "alice", check: withoutProvider });
  await reviewModeratedReport(db, { id: second.reportId, adminUid: "admin", action: "approve" });
  assert.equal(db.raw("jobs", "mine").status, "open");

  await db.collection("moderationReports").doc("legacy").set({ uid: "alice", jobId: "other", status: "pending" });
  await assert.rejects(reviewModeratedReport(db, { id: "legacy", adminUid: "admin", action: "approve" }), { status: 403 });
  assert.equal(db.raw("jobs", "other").status, "pending_review");

  await db.collection("moderationReports").doc("old").set({ uid: "bob", jobId: "other", status: "pending" });
  const legacy = await reviewModeratedReport(db, { id: "old", adminUid: "admin", action: "approve" });
  assert.equal(legacy.supersededLegacy, true);
  assert.equal(db.raw("jobs", "other").status, "pending_review");
});

test("avatars and work photos are public only after moderation", async () => {
  const db = setup();
  const queued = await moderateProfilePhotos(db, { uid: "alice", avatar: IMG, check: withoutProvider });
  assert.equal(queued.decision, "review");
  assert.equal(db.raw("photos", "alice"), undefined);
  await reviewModeratedReport(db, { id: queued.reportId, adminUid: "admin", action: "approve" });
  assert.equal(db.raw("photos", "alice").avatar, IMG);

  const blocked = await moderateProfilePhotos(db, {
    uid: "alice", work: [IMG2],
    check: (c) => strictModerationCheck({ ...c, env, fetchImpl: provider(0.99) }),
  });
  assert.equal(blocked.decision, "block");
  assert.equal(db.raw("photos", "alice").work, undefined);

  const allowed = await moderateProfilePhotos(db, { uid: "alice", work: [IMG2], check: withProvider });
  assert.equal(allowed.decision, "allow");
  assert.deepEqual(db.raw("photos", "alice").work, [IMG2]);
  const removed = await moderateProfilePhotos(db, { uid: "alice", work: [], check: withoutProvider });
  assert.equal(removed.decision, "allow");
});

test("chat images require membership and moderation", async () => {
  const db = setup();
  await assert.rejects(moderateChatImage(db, { uid: "alice", chatId: "private", image: IMG, check: withProvider }), { status: 403 });
  const queued = await moderateChatImage(db, { uid: "alice", chatId: "chat", image: IMG, check: withoutProvider });
  assert.equal(queued.decision, "review");
  assert.equal((await db.collection("chats/chat/messages").get()).docs.length, 0);
  await reviewModeratedReport(db, { id: queued.reportId, adminUid: "admin", action: "approve" });
  assert.equal((await db.collection("chats/chat/messages").get()).docs.length, 1);
  const sent = await moderateChatImage(db, { uid: "alice", chatId: "chat", image: IMG2, check: withProvider });
  assert.equal(db.raw("chats/chat/messages", sent.messageId).text, IMG2);
});

test("publishing endpoint rejects another user's job", async () => {
  const db = setup();
  globalThis.__moderationTestDb = db;
  const saved = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  async function call(body) {
    let status = 200, data;
    const res = { setHeader() {}, status(c) { status = c; return this; }, json(v) { data = v; return this; }, end() { return this; } };
    await support({ method: "POST", url: "/api/support/moderate", query: { path: ["moderate"] }, headers: { authorization: "alice" }, body }, res);
    return { status, data };
  }
  try {
    assert.equal((await call({ jobId: "other", publish: true })).status, 403);
    assert.equal(db.raw("jobs", "other").status, "pending_review");
    const own = await call({ jobId: "mine", publish: true, decision: "allow" });
    assert.equal(own.status, 200, JSON.stringify(own));
    assert.equal(own.data.jobStatus, "pending_review");
    assert.equal(db.raw("jobs", "mine").status, "pending_review");
  } finally {
    if (saved !== undefined) process.env.OPENAI_API_KEY = saved;
  }
});

test("unmoderated booking description is not applied", async () => {
  const db = setup();
  await db.collection("jobs").doc("mine").set({ status: "assigned", workerId: "bob" }, { merge: true });
  const ref = db.collection("chats/chat/messages").doc("change");
  await ref.set({ type: "booking_change", status: "pending", senderId: "alice", jobId: "mine", description: "Ny beskrivning", date: "måndag", time: "12:00" });
  const saved = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    await assert.rejects(applyBookingChangeForUser(db, "bob", "mine", "change"), { status: 409 });
    assert.equal(db.raw("jobs", "mine").description, "Städa sovrummet");
    assert.equal(db.raw("chats/chat/messages", "change").status, "pending");
    await ref.set({ description: "" }, { merge: true });
    await applyBookingChangeForUser(db, "bob", "mine", "change");
    assert.equal(db.raw("jobs", "mine").schedule.when, "måndag, 12:00");
    assert.equal(db.raw("jobs", "mine").status, "assigned");
  } finally {
    if (saved !== undefined) process.env.OPENAI_API_KEY = saved;
  }
});
