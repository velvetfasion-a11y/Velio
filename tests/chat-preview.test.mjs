/**
 * Conversation list (Meddelanden) previews say exactly what the last update was.
 * Run: node --experimental-strip-types --test tests/chat-preview.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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

const { chatListPreview } = await import("../src/lib/velio/chat-preview.ts");
const { previewMessageText, encodeCardMessage, messageFromFirestore } = await import("../src/lib/velio/chat-codec.ts");

const msg = (extra) => ({ id: "m1", from: "them", time: "13:48", ...extra });
const text = (m, name) => chatListPreview(m, name)?.text;

test("on the way / arrived", () => {
  assert.equal(text(msg({ card: { kind: "on_the_way", place: "Storgatan 1", etaMin: 5, approximate: false, status: "enroute" } })), "Jag är på väg · ca 5 min");
  assert.equal(text(msg({ card: { kind: "on_the_way", place: "", etaMin: 5, etaMax: 10, approximate: true, status: "enroute" } })), "Jag är på väg · ungefär 5–10 min");
  assert.equal(text(msg({ card: { kind: "on_the_way", place: "Storgatan 1", etaMin: 0, approximate: false, status: "arrived" } })), "Jag är framme");
});

test("booking change and time confirmation include date and time", () => {
  assert.equal(text(msg({ card: { kind: "booking_change", date: "12 dec", time: "09:00", place: "Storgatan 1", service: "Städ", status: "pending" } })), "Ändrad bokning · 12 dec, 09:00");
  assert.equal(text(msg({ card: { kind: "booking_change", date: "12 dec", time: "09:00", place: "", service: "Städ", status: "accepted" } })), "Ny tid godkänd · 12 dec, 09:00");
  assert.equal(text(msg({ card: { kind: "time_confirmation", date: "12 dec", time: "09:00", place: "Storgatan 1", service: "Städ", status: "confirmed" } })), "Tid bekräftad · 12 dec, 09:00");
  assert.equal(text(msg({ card: { kind: "time_confirmation", date: "12 dec", time: "09:00", place: "", service: "Städ", status: "waiting" } })), "Föreslagen tid · 12 dec, 09:00");
});

test("prices and payments", () => {
  assert.equal(text(msg({ card: { kind: "final_price", service: "Städ", amount: 375, when: "", place: "", status: "waiting" } })), "Slutpris 375 kr");
  assert.equal(text(msg({ card: { kind: "final_price", service: "Städ", amount: 1320, when: "", place: "", status: "paid" } })), "Betalning klar · 1 320 kr");
  assert.equal(text(msg({ card: { kind: "paid", amount: 1320 } })), "Betalning klar · 1 320 kr");
  assert.equal(text(msg({ card: { kind: "quote", amount: 375, service: "Städ", hours: "", when: "", place: "" } })), "Slutpris 375 kr");
  assert.equal(text(msg({ text: "Tillägg 200 kr: extra fönster. Godkänn eller neka i bokningen." })), "Tillägg 200 kr");
});

test("plain, edited, image and encoded messages", () => {
  assert.equal(text(msg({ text: "Kan vi ändra bokning till 14:00", from: "me" })), "Kan vi ändra bokning till 14:00");
  assert.equal(text(msg({ text: "Ny text efter ändring", edited: true, history: ["Gammal"] })), "Ny text efter ändring");
  assert.equal(text(msg({ text: "data:image/jpeg;base64,AAAA" })), "Bild");
  assert.equal(text(msg({ text: encodeCardMessage({ kind: "final_price", service: "Städ", amount: 375, when: "", place: "", status: "waiting" }) })), "Slutpris 375 kr");
  assert.equal(text(msg({ text: "Slutpris: 375 kr" })), "Slutpris 375 kr");
  assert.equal(text(msg({ card: { kind: "cancelled" }, from: "system" })), "Uppdraget är avbokat");
  assert.equal(chatListPreview(msg({ text: "hej", from: "me" })).mine, true);
});

test("unsent messages", () => {
  assert.equal(text(msg({ from: "me", unsent: true }), "Velvet"), "Du har ångrat ett meddelande");
  assert.equal(text(msg({ unsent: true }), "Velvet Fashion"), "Velvet har ångrat ett meddelande");
  assert.equal(chatListPreview(msg({ from: "me", unsent: true })).mine, false);
});

test("generic stored preview never shows 'Uppdatering i chatten'", () => {
  assert.notEqual(text(msg({ text: "Uppdatering i chatten", card: { kind: "on_the_way", place: "", etaMin: 3, approximate: false, status: "enroute" } })), "Uppdatering i chatten");
  assert.equal(text(msg({ text: "Uppdatering i chatten" })), undefined);
});

test("privacy: no exact address in previews", () => {
  const booking = "Hej! Jag skulle vilja boka dig för Städ.\nFönster också\nNär: imorgon\nVar: Storgatan 1, 123 45 Ort";
  assert.equal(text(msg({ text: booking })), "Hej! Jag skulle vilja boka dig för Städ. Fönster också När: imorgon");
  assert.ok(!previewMessageText(booking).includes("Storgatan"));
  for (const card of [
    { kind: "request", service: "Städ", when: "imorgon", place: "Storgatan 1", price: 375 },
    { kind: "time_confirmation", date: "12 dec", time: "09:00", place: "Storgatan 1", service: "Städ", status: "waiting" },
    { kind: "booking_change", date: "12 dec", time: "09:00", place: "Storgatan 1", service: "Städ", status: "pending" },
    { kind: "on_the_way", place: "Storgatan 1", etaMin: 5, approximate: false, status: "enroute" },
  ]) {
    assert.ok(!text(msg({ card })).includes("Storgatan"), card.kind);
    assert.ok(!previewMessageText(encodeCardMessage(card)).includes("Storgatan"), card.kind);
  }
});

test("stored conversation summary uses the specific text", () => {
  assert.equal(previewMessageText(encodeCardMessage({ kind: "booking_change", date: "12 dec", time: "09:00", place: "", service: "Städ", status: "pending" })), "Ändrad bokning · 12 dec, 09:00");
  assert.equal(previewMessageText(encodeCardMessage({ kind: "on_the_way", place: "", etaMin: 5, approximate: false, status: "arrived" })), "Jag är framme");
  assert.equal(previewMessageText("Vanligt meddelande"), "Vanligt meddelande");
});

test("Firestore card docs render specifically (existing threads)", () => {
  const m = messageFromFirestore("x", { type: "final_price", amount: 375, status: "waiting", senderId: "a" }, false, "13:00");
  assert.equal(text(m), "Slutpris 375 kr");
  const w = messageFromFirestore("y", { type: "on_the_way", etaMin: 5, status: "enroute", senderId: "a" }, true, "13:00");
  assert.equal(text(w), "Jag är på väg · ca 5 min");
  const u = messageFromFirestore("z", { text: "", unsent: true, senderId: "a" }, false, "13:00");
  assert.equal(text(u, "Ake R."), "Ake har ångrat ett meddelande");
});
