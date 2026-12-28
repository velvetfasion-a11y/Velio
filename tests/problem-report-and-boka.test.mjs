import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (rel) => readFileSync(new URL("../" + rel, import.meta.url), "utf8");

test("Rapportera problem is a contact action: Mejla oss to contact@velio.nu, no payout pause wording", () => {
  const flows = read("src/components/velio/flows.tsx");
  assert.match(flows, /Rapportera problem/);
  assert.match(flows, /setHelp\("contact"\)/);
  assert.match(flows, /<ProblemContact/);

  const profile = read("src/components/velio/profile.tsx");
  assert.match(profile, /Rapportera problem/);
  assert.match(profile, /<ProblemContact/);

  const contact = read("src/components/velio/problem-contact.tsx");
  assert.match(contact, /Mejla oss/);
  assert.match(contact, /Problem med uppdrag/);
  assert.match(contact, /reportJobProblem/);
  assert.match(read("src/lib/velio/legal-entity.ts"), /SUPPORT_EMAIL = "contact@velio\.nu"/);

  for (const rel of ["src/components/velio/flows.tsx", "src/components/velio/profile.tsx", "src/components/velio/problem-contact.tsx", "stripe-api/lib/problem-report.js"]) {
    const text = read(rel);
    assert.doesNotMatch(text, /utbetalningen är pausad|utbetalning pausad|Utbetalningen pausas|hello@rense/i, rel);
  }
  const payouts = read("stripe-api/lib/payouts.js");
  const blockedFn = payouts.slice(payouts.indexOf("export function payoutBlockedReason"), payouts.indexOf("export function isAutoReleaseDue"));
  assert.doesNotMatch(blockedFn, /problemReported|problemReportStatus|"problem_reported"/);

  const cloud = read("src/lib/firebase/cloud.ts");
  assert.match(cloud, /problemReported:\s*true/);
});

test("direct Boka creates a real Firestore job with directWorkerId and resolves offers in checkout", () => {
  const store = read("src/lib/velio/store.ts");
  assert.match(store, /createCloudJob\([\s\S]*directWorkerId:\s*provider\.id/);

  const cloud = read("src/lib/firebase/cloud.ts");
  assert.match(cloud, /directWorkerId\?: string/);
  assert.match(cloud, /problemReported:\s*true/);

  const bizHome = read("src/components/velio/business-home.tsx");
  assert.match(bizHome, /job\.directWorkerId && job\.directWorkerId !== accountId/);

  const flows = read("src/components/velio/flows.tsx");
  assert.match(flows, /state\.bookings\.find\(\(item\) => item\.id === rawKey\)\?\.jobId/);
});
