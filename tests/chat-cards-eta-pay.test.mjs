/**
 * På väg ETA is large and bold, chat pay buttons say Betala <förnamn>,
 * and Föreslagen tid shows the proposed date and time.
 * Run: node --experimental-strip-types --test tests/chat-cards-eta-pay.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const candidate = new URL("../src/" + specifier.slice(2) + ".ts", import.meta.url);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z]+$/.test(specifier) && context.parentURL) {
      const candidate = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(specifier + ".ts", context);
    }
    return nextResolve(specifier, context);
  },
});

const { proposedWhenLabel } = await import("../src/lib/velio/chat-codec.ts");
const { presentCard, legacyCard, displayMessage } = await import("../src/lib/velio/chat-codec.ts");

const cards = readFileSync(new URL("../src/components/velio/chat-cards.tsx", import.meta.url), "utf8");
const flows = readFileSync(new URL("../src/components/velio/flows.tsx", import.meta.url), "utf8");
const sheet = readFileSync(new URL("../src/components/velio/payment-sheet.tsx", import.meta.url), "utf8");

test("På väg shows the ETA as large bold black text", () => {
  assert.match(cards, /text-\[1\.25rem\] leading-tight font-bold tracking-tight text-\[#111111\]">\{phrase\}/);
  assert.doesNotMatch(cards, /subtitle=\{arrived \? "Hjälparen är framme" : phrase\}/);
});

test("customer pay buttons say Betala followed by the helper's first name", () => {
  assert.match(cards, /\["Betala", firstNameOf/);
  assert.doesNotMatch(cards, />\s*Betala\s*</);
  assert.match(sheet, /workerFirst \? "Betala " \+ workerFirst/);
  assert.doesNotMatch(sheet + cards, /BETALA ARBETAREN/);
  assert.doesNotMatch(sheet, /#6B4226/);
  assert.doesNotMatch(sheet, /Pengarna går till|payNowSentence/);
  assert.match(sheet, /Så funkar betalningen/);
  assert.doesNotMatch(sheet, /Betala \{sek/);
});

test("Föreslagen tid shows date and time in the same large bold style", () => {
  assert.match(cards, /proposedWhenLabel\(card, fallbackWhen\)/);
  assert.match(cards, /text-\[1\.25rem\] leading-tight font-bold tracking-tight text-\[#111111\]">\{when\}/);
  assert.match(flows, /fallbackWhen=\{postedJob\?\.when \|\| booking\?\.whenLabel \|\| parsedBooking\.when\}/);
  assert.match(flows, /fallbackWhen=\{linkedJob\?\.when \|\| booked\.when\}/);
  assert.match(flows, /date: dateLabel,\s*time: slotTime,/);
});

test("proposed time falls back to the linked job when the card has none", () => {
  assert.equal(proposedWhenLabel({ date: "28 dec", time: "14:00" }), "28 dec, 14:00");
  assert.equal(proposedWhenLabel({ date: "", time: "" }, "Idag, 14:00"), "Idag, 14:00");
  assert.equal(proposedWhenLabel({ date: "", time: "", when: "Imorgon, 09:30" }), "Imorgon, 09:30");
  assert.equal(proposedWhenLabel({ date: "", time: "" }, "Tid bestäms i chatten"), "");
});

test("older time cards that stored when, or a legacy confirmation text, keep the time", () => {
  const presented = presentCard({ kind: "time_confirmation", date: "", time: "", place: "", service: "Uppdrag", status: "waiting", when: "28 dec, 14:00" });
  assert.equal(presented.kind, "time_confirmation");
  if (presented.kind === "time_confirmation") {
    assert.equal(presented.date, "28 dec");
    assert.equal(presented.time, "14:00");
  }
  const legacy = legacyCard("Tack, jag har skickat min tidsbekräftelse. 28 dec 14:00");
  assert.equal(legacy?.kind, "time_confirmation");
  if (legacy?.kind === "time_confirmation") {
    assert.equal(legacy.time, "14:00");
    assert.match(legacy.date, /28 dec/);
  }
  const shown = displayMessage({ id: "1", from: "them", text: "Tack, jag har skickat min tidsbekräftelse. Ser fram emot att hjälpa dig!" });
  assert.equal(shown.card?.kind, "time_confirmation");
});
