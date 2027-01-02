import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { INSTANT_FEE_BASE, INSTANT_FEE_LABEL, instantPayoutFee } from "../src/lib/velio/wallet.ts";

const root = path.resolve(import.meta.dirname, "..");

test("customer visibility depends only on the helper's public/private choice, never on online", () => {
  const dataSrc = fs.readFileSync(path.join(root, "src/lib/velio/data.ts"), "utf8");
  const match = dataSrc.match(/export function isDiscoverable\([^)]*\)\s*\{([\s\S]*?)\}/);
  assert.ok(match, "isDiscoverable exported in data.ts");
  const isDiscoverable = new Function("provider", match[1]);
  assert.equal(isDiscoverable({ profileVisibility: "public", online: true }), true);
  assert.equal(isDiscoverable({ profileVisibility: "public", online: false }), true);
  assert.equal(isDiscoverable({ profileVisibility: "public" }), true);
  assert.equal(isDiscoverable({}), true);
  assert.equal(isDiscoverable({ online: false }), true);
  assert.equal(isDiscoverable({ profileVisibility: "private", online: true }), false);
  assert.equal(isDiscoverable({ profileVisibility: "private" }), false);

  const cloudSrc = fs.readFileSync(path.join(root, "src/lib/firebase/cloud.ts"), "utf8");
  assert.ok(!cloudSrc.includes("d.online !== true"), "Firestore listeners no longer skip offline/unset workers");
  assert.ok(!cloudSrc.includes("online: false"), "new business profiles are not created offline");

  const bizHome = fs.readFileSync(path.join(root, "src/components/velio/business-home.tsx"), "utf8");
  assert.ok(!bizHome.includes("setWorkerOnline"), "online/offline toggle removed from worker home");
  assert.ok(!/>Online<|>Offline</.test(bizHome) && !bizHome.includes("Gå online"), "no Online/Offline labels on worker home");

  const profile = fs.readFileSync(path.join(root, "src/components/velio/profile.tsx"), "utf8");
  const settings = profile.slice(profile.indexOf('<ScreenHeader title="Inställningar" />'));
  assert.ok(settings.includes("<ProfileVisibilityChoice"), "Offentlig/Privat choice is in Inställningar");

  const rulesSrc = fs.readFileSync(path.join(root, "firestore.rules"), "utf8");
  assert.ok(rulesSrc.includes("'online'") && rulesSrc.includes("data.online is bool"), "firestore.rules still allows boolean online on businesses");
});

test("Direkt payout fee is 15 kr + 1,5 % rounded up to whole kr", () => {
  assert.equal(INSTANT_FEE_BASE, 15);
  assert.equal(INSTANT_FEE_LABEL, "15 kr + 1,5 %");
  assert.equal(instantPayoutFee(500), 23); // 15 + 7.5 = 22.5 -> 23
  assert.equal(instantPayoutFee(1000), 30); // 15 + 15 = 30
  assert.equal(instantPayoutFee(100), 17); // 15 + 1.5 = 16.5 -> 17
});

test("worker home, profile header/identity card, private-first setup, and Jobbtider match requirements", () => {
  const bizHome = fs.readFileSync(path.join(root, "src/components/velio/business-home.tsx"), "utf8");
  assert.ok(!bizHome.includes("Här hittar du uppdrag. I kundläget bokar du hjälp."), "old helper sentence removed");
  assert.ok(bizHome.includes("leftSlot={headerAreaChip}"), "work area moved to top-left header");
  assert.ok(bizHome.includes("Array.from({ length: 24 }"), "Jobbtider includes all 24 start hours");
  assert.ok(bizHome.includes("Array.from({ length: 25 }"), "Jobbtider includes all end hours through 24:00");

  const idCard = fs.readFileSync(path.join(root, "src/components/velio/identity-card.tsx"), "utf8");
  assert.ok(!idCard.includes("Hela namnet visas när bokningen är betald"), "full-name-after-payment note removed");

  const flows = fs.readFileSync(path.join(root, "src/components/velio/flows.tsx"), "utf8");
  assert.ok(flows.includes("<AppHeader onBack={closeSheet} />"), "ProviderSheet uses clean top AppHeader");
  assert.ok(!flows.includes("Öppna min businessprofil"), "private-first profile button text");

  const setup = fs.readFileSync(path.join(root, "src/components/velio/business-setup.tsx"), "utf8");
  assert.ok(setup.includes('let seller: Seller = "private"'), "onboarding defaults to private");
  assert.ok(setup.indexOf('title="Privatperson"') < setup.indexOf('title="Företag"'), "Privatperson shown before Företag");

  const terms = fs.readFileSync(path.join(root, "app/terms/page.tsx"), "utf8");
  assert.ok(!/\b5 kr \+ 1,5 %/.test(terms), "terms updated from 5 kr to 15 kr");
  assert.ok(terms.includes("15 kr + 1,5 %"), "terms states 15 kr + 1,5 %");
});
