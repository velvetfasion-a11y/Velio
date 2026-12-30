import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PAYOUT_REMINDER_MESSAGE,
  helperPayoutPendingSentence,
  isHelperPayoutPendingMessage,
  isOwnHelper,
} from "../src/lib/velio/payout-cta-copy.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("payout guard message is recognised (backend text and older Stripe wording)", () => {
  assert.equal(isHelperPayoutPendingMessage("Hjälparen håller på att slutföra sin utbetalningsinfo. Du kan betala så fort det är klart."), true);
  assert.equal(isHelperPayoutPendingMessage("Utföraren har inte slutfört sin Stripe-registrering"), true);
  assert.equal(isHelperPayoutPendingMessage("Ditt kort nekades"), false);
  assert.equal(isHelperPayoutPendingMessage(""), false);
});

test("plain Swedish explanation names the helper", () => {
  assert.equal(
    helperPayoutPendingSentence("Velvet"),
    "Velvet behöver först lägga till sin utbetalningsinfo i VELIO Business innan betalningen kan göras.",
  );
  assert.equal(
    helperPayoutPendingSentence("hjälparen"),
    "Hjälparen behöver först lägga till sin utbetalningsinfo i VELIO Business innan betalningen kan göras.",
  );
});

test("own helper detection: account id, biz- prefix, own listing id", () => {
  assert.equal(isOwnHelper("u1", "u1"), true);
  assert.equal(isOwnHelper("biz-u1", "u1"), true);
  assert.equal(isOwnHelper("listing-9", "u1", "listing-9"), true);
  assert.equal(isOwnHelper("velvet", "u1"), false);
  assert.equal(isOwnHelper("", "u1"), false);
  assert.equal(isOwnHelper("u1", null), false);
});

test("reminder is a polite pre-filled message, never auto-sent", () => {
  assert.match(PAYOUT_REMINDER_MESSAGE, /VELIO Business → Få betalt/);
  const lib = read("src/lib/velio/payout-cta.ts");
  assert.doesNotMatch(lib, /sendChat/);
  assert.match(lib, /state.openThread\(workerId\)/);
  assert.match(lib, /setAccountMode\("business"\)/);
  assert.match(lib, /go\("business"\)/);
});

test("Att betala replaces the red dead end with the actionable notice", () => {
  const sheet = read("src/components/velio/payment-sheet.tsx");
  assert.match(sheet, /payoutBlocked \? \(\s*<PayoutSetupNotice/);
  const notice = read("src/components/velio/payout-setup-notice.tsx");
  assert.match(notice, /Lägg till utbetalningsinfo →/);
  assert.match(notice, /Påminn hjälparen i chatten/);
  assert.match(notice, /bg-\[#111111\]/);
});

test("other payout-pending surfaces use the same notice", () => {
  for (const file of ["src/components/velio/chat-cards.tsx", "src/components/velio/flows.tsx", "src/components/velio/profile.tsx"]) {
    const src = read(file);
    assert.match(src, /<PayoutSetupNotice/, file);
    assert.doesNotMatch(src, /\{HELPER_PAYOUT_PENDING_TEXT\}/, file);
  }
  const cards = read("src/components/velio/chat-cards.tsx");
  assert.doesNotMatch(cards, />\s*Hjälparen håller på att slutföra sin utbetalningsinfo\s*</);
});

test("chat composers pick up the pre-filled reminder", () => {
  const flows = read("src/components/velio/flows.tsx");
  assert.match(flows, /useQueuedChatDraft\(providerId, setDraft\)/);
  assert.match(flows, /useQueuedChatDraft\(threadKey, setDraft\)/);
});

test("helper reminder in Få betalt is a one-tap link to payout setup", () => {
  const paid = read("src/components/velio/get-paid.tsx");
  assert.match(paid, /id=\{GET_PAID_ANCHOR_ID\}/);
  assert.match(paid, /needsHosted \? openHosted\(\) : start\(\)/);
  assert.match(paid, /Lägg till utbetalningsinfo →/);
});

test("Så funkar betalningen uses Julia's exact sentence", () => {
  const exact = "Beloppet syns i ditt saldo när kunden betalar. Av säkerhetsskäl kan det tas ut efter 30 minuter.";
  assert.ok(read("src/lib/stripe/config.ts").includes(`export const AUTO_RELEASE_NOTE = "${exact}";`));
  assert.ok(read("src/components/velio/profile.tsx").includes(`a: "${exact}",`));
  assert.doesNotMatch(read("src/components/velio/profile.tsx"), /Svarar du inte betalas de ut 48 timmar/);
});
