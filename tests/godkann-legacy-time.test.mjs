/**
 * Godkänn on a legacy plain-text "Tack, jag har skickat min tidsbekräftelse" note.
 * That note is rendered as a waiting time card, but the Firestore document is a text message,
 * so patching status is permission-denied. The card must be marked legacy so Godkänn is not offered.
 * Run: node --experimental-strip-types --test tests/godkann-legacy-time.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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

const { displayMessage, messageFromFirestore } = await import("../src/lib/velio/chat-codec.ts");

const legacyText = "Tack, jag har skickat min tidsbekräftelse. Ser fram emot att hjälpa dig!";

test("legacy time-confirmation text is a read-only card", () => {
  const shown = displayMessage({ id: "m1", from: "them", time: "07:19", text: legacyText });
  assert.equal(shown.card?.kind, "time_confirmation");
  assert.equal(shown.card?.status, "waiting");
  assert.equal(shown.card?.legacy, true);
});

test("a real structured time confirmation stays approvable", () => {
  const shown = messageFromFirestore(
    "m2",
    {
      senderId: "helper",
      type: "time_confirmation",
      date: "28 dec",
      time: "09:00",
      place: "Stockholm",
      service: "Städning",
      status: "waiting",
    },
    false,
    "09:00",
  );
  assert.equal(shown.card?.kind, "time_confirmation");
  assert.equal(shown.card?.legacy, undefined);
});

test("Godkänn is hidden on legacy time cards and denied writes name the operation", () => {
  const cards = readFileSync(new URL("../src/components/velio/chat-cards.tsx", import.meta.url), "utf8");
  assert.match(cards, /!card\.legacy && onAccept && onPropose/);
  const flows = readFileSync(new URL("../src/components/velio/flows.tsx", import.meta.url), "utf8");
  assert.match(flows, /shown\.card\.legacy/);
  const cloud = readFileSync(new URL("../src/lib/firebase/cloud.ts", import.meta.url), "utf8");
  assert.match(cloud, /patchStructuredMessage/);
  assert.match(cloud, /chats\/\*\/messages\/\*/);
  assert.match(cloud, /reportPermissionDenied/);
});
