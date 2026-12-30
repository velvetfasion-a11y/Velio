import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolveNotification } from "../src/lib/velio/notification-route.ts";

const require = createRequire(import.meta.url);
const ts = require("typescript");
function load(path, deps) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", js)((name) => {
    if (name in deps) return deps[name];
    throw new Error("Unexpected import " + name);
  }, mod, mod.exports);
  return mod.exports;
}
const availability = await import("../src/lib/velio/job-availability.ts");
const { notificationJobAccess } = load("../src/lib/velio/notification-access.ts", { "./job-availability": availability });

test("mission notifications and previously delivered notifications open the mission", () => {
  assert.deepEqual(resolveNotification({ kind: "job", jobId: "j1", route: "mission-owner" }), { type: "mission", jobId: "j1", view: "owner" });
  assert.deepEqual(resolveNotification({ kind: "job", jobId: "j1", route: "mission-helper" }), { type: "mission", jobId: "j1", view: "helper" });
  assert.deepEqual(resolveNotification({ kind: "job", jobId: "j1" }), { type: "mission", jobId: "j1", view: "auto" });
  assert.deepEqual(resolveNotification({ id: "mission-stale-j1-1", kind: "info", jobId: "j1" }), { type: "mission", jobId: "j1", view: "owner" });
  assert.deepEqual(resolveNotification({ id: "job-reminder-j1-1", kind: "info", jobId: "j1" }), { type: "mission", jobId: "j1", view: "helper" });
  assert.deepEqual(resolveNotification({ kind: "helper-count" }), { type: "helper-home" });
  assert.deepEqual(resolveNotification({ route: "helper-home" }), { type: "helper-home" });
});

test("chat, offer and existing conversation notifications keep opening chats", () => {
  assert.deepEqual(resolveNotification({ kind: "chat", peer: "u1", chatId: "c1", jobId: "j1" }), { type: "chat", peer: "u1" });
  assert.deepEqual(resolveNotification({ kind: "job", jobId: "j1", peer: "u1" }), { type: "chat", peer: "u1" });
  assert.equal(resolveNotification({}), null);
  assert.equal(resolveNotification({ id: "x", kind: "info" }), null);
  assert.deepEqual(resolveNotification({ kind: "job", jobId: "../private/x" }), { type: "notifications" });
});

test("notification destinations respect mission privacy", () => {
  const open = { ownerId: "owner", status: "open" };
  assert.equal(notificationJobAccess(open, "owner"), "owner");
  assert.equal(notificationJobAccess({ ...open, status: "archived" }, "owner", "owner"), "owner");
  assert.equal(notificationJobAccess(open, "helper", "helper"), "helper");
  assert.equal(notificationJobAccess(open, "helper", "owner"), "unavailable");
  assert.equal(notificationJobAccess({ ...open, directWorkerId: "other" }, "helper"), "unavailable");
  assert.equal(notificationJobAccess(open, "helper", "helper", ["owner"]), "unavailable");
  for (const status of ["assigned", "worker_completed", "completed", "cancelled", "archived"]) {
    const job = { ownerId: "owner", workerId: "helper", status };
    assert.equal(notificationJobAccess(job, "other"), "unavailable");
    assert.equal(notificationJobAccess(job, "owner"), "owner");
    assert.equal(notificationJobAccess(job, "helper"), "assigned");
  }
});
