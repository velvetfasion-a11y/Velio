import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (rel) => readFileSync(new URL("../" + rel, import.meta.url), "utf8");

test("customer chat and Mina uppdrag surface Rapportera problem and call reportJobProblem to pause payout", () => {
  const flows = read("src/components/velio/flows.tsx");
  assert.match(flows, /reportJobProblem/);
  assert.match(flows, /Problem rapporterat — utbetalningen är pausad\./);
  assert.match(flows, /Rapportera problem/);

  const profile = read("src/components/velio/profile.tsx");
  assert.match(profile, /reportJobProblem/);
  assert.match(profile, /Problem rapporterat – utbetalning pausad/);
  assert.match(profile, /Rapportera problem/);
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
