import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { companyLine, supportText, COMPANY_NAME, ORG_NR, ADDRESS, SUPPORT_EMAIL, TERMS_VERSION } from "../src/lib/velio/legal-entity.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("the company line names Rensé Advisory and shows only the parts that are filled in", () => {
  assert.equal(COMPANY_NAME, "Rensé Advisory");
  // Not confirmed yet: no made-up number or address, nothing ugly in the text.
  assert.equal(ORG_NR, "");
  assert.equal(ADDRESS, "Brommagatan 8, 872 30 Kramfors");
  assert.equal(companyLine(), "Rensé Advisory (enskild firma), Brommagatan 8, 872 30 Kramfors");
  assert.doesNotMatch(companyLine(), /org\.nr|undefined/);
});

test("support contact: velio.nu address plus the in-app route", () => {
  assert.equal(SUPPORT_EMAIL, "contact@velio.nu");
  assert.match(supportText(), /Hjälp & support i appen/);
  assert.match(supportText(), /contact@velio\.nu/);
});

test("no page or screen still shows the old hello@rense.se address", () => {
  for (const file of ["app/terms/page.tsx", "app/privacy/page.tsx", "src/components/public/chrome.tsx", "src/components/marketing/home.tsx", "src/components/velio/profile.tsx", "src/components/velio/flows.tsx", "src/components/velio/legal-sheet.tsx"]) {
    assert.doesNotMatch(read(file), /hello@rense\.se/, file);
  }
});

test("the sign-in screen asks for consent with both texts linked, and the account records it", () => {
  const login = read("src/components/velio/login.tsx");
  assert.match(login, /Genom att fortsätta godkänner du våra/);
  assert.match(login, /openLegal\("terms"\)/);
  assert.match(login, /openLegal\("privacy"\)/);
  assert.equal(TERMS_VERSION, "2026-12-17");
  const cloud = read("src/lib/firebase/cloud.ts");
  assert.match(cloud, /termsVersion: TERMS_VERSION/);
  assert.match(cloud, /termsAcceptedAt: serverTimestamp\(\)/);
});

test("terms and privacy cover payments, ID check, push, processors, transfers, IMY, age and contact", () => {
  const terms = read("app/terms/page.tsx");
  const privacy = read("app/privacy/page.tsx");
  assert.match(terms, /stripe\.com\/se\/legal\/connect-account/);
  assert.match(terms, /minst 16 år/);
  assert.match(terms, /SUPPORT_EMAIL/);
  assert.match(privacy, /Stripe Identity/);
  assert.match(privacy, /personuppgiftsbiträde/);
  assert.match(privacy, /Push-aviseringar/);
  assert.match(privacy, /Firebase/);
  assert.match(privacy, /Vercel/);
  assert.match(privacy, /standardavtalsklausuler \(SCC\)/);
  assert.match(privacy, /Data Privacy Framework/);
  assert.match(privacy, /Integritetsskyddsmyndigheten \(IMY\)/);
  assert.match(privacy, /minst 16 år/);
  assert.match(privacy, /companyLine\(\)/);
  assert.match(privacy, /LEGAL_UPDATED/);
});

test("blocking: velio-api-free, enforced in the rules, and offered in all three chat menus", () => {
  const rules = read("firestore.rules");
  assert.match(rules, /match \/blocks\/\{blockId\}/);
  assert.match(rules, /!blockedBetween\(request\.auth\.uid, chatPeerOf\(chatId\)\)/);
  assert.match(rules, /!blockedBetween\(request\.auth\.uid, request\.resource\.data\.jobOwnerId\)/);
  const flows = read("src/components/velio/flows.tsx");
  assert.equal(flows.split("<BlockSheet ").length - 1, 3);
  assert.match(flows, /reportUser\(\{ targetUid: provider\.id/);
});
