/**
 * Edit / unsend own chat messages, like iMessage (Apple: edit within 15 min, max 5 edits; unsend within 2 min).
 * Run like the other tests: node --test tests/chat-edit-unsend.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// Node cannot resolve the app's extensionless "./chat-codec" import, so resolve it (test only).
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z]+$/.test(specifier) && context.parentURL) {
      const candidate = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(specifier + ".ts", context);
    }
    return nextResolve(specifier, context);
  },
});

const {
  EDIT_WINDOW_MS,
  MAX_EDITS,
  UNSEND_WINDOW_MS,
  canEditMessage,
  canUnsendMessage,
  isPlainTextMessage,
  unsentNotice,
} = await import("../src/lib/velio/chat-actions.ts");
const { messageFromFirestore } = await import("../src/lib/velio/chat-codec.ts");

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const T0 = 1_800_000_000_000;
const msg = (extra = {}) => ({ id: "m1", from: "me", text: "Hej", sentAt: T0, ...extra });

test("limits match Apple Messages: 15 min edit, 5 edits, 2 min unsend", () => {
  assert.equal(EDIT_WINDOW_MS, 15 * 60 * 1000);
  assert.equal(UNSEND_WINDOW_MS, 2 * 60 * 1000);
  assert.equal(MAX_EDITS, 5);
});

test("edit allowed up to 15 minutes after sending, not after", () => {
  assert.equal(canEditMessage(msg(), T0 + 1000), true);
  assert.equal(canEditMessage(msg(), T0 + 15 * 60 * 1000), true);
  assert.equal(canEditMessage(msg(), T0 + 15 * 60 * 1000 + 1), false);
});

test("unsend allowed up to 2 minutes after sending, not after", () => {
  assert.equal(canUnsendMessage(msg(), T0 + 60 * 1000), true);
  assert.equal(canUnsendMessage(msg(), T0 + 2 * 60 * 1000), true);
  assert.equal(canUnsendMessage(msg(), T0 + 2 * 60 * 1000 + 1), false);
  // after 2 min but before 15 min: edit still possible, unsend not
  assert.equal(canEditMessage(msg(), T0 + 5 * 60 * 1000), true);
});

test("at most 5 edits", () => {
  assert.equal(canEditMessage(msg({ editCount: 4 }), T0 + 1000), true);
  assert.equal(canEditMessage(msg({ editCount: 5 }), T0 + 1000), false);
});

test("only own messages, only with a known server send time", () => {
  assert.equal(canEditMessage(msg({ from: "them" }), T0 + 1000), false);
  assert.equal(canUnsendMessage(msg({ from: "them" }), T0 + 1000), false);
  assert.equal(canEditMessage(msg({ sentAt: undefined }), T0 + 1000), false);
  assert.equal(canUnsendMessage(msg({ sentAt: undefined }), T0 + 1000), false);
});

test("cards and notices are not editable or unsendable", () => {
  const cards = [
    msg({ card: { kind: "booking_change", date: "", time: "", place: "", service: "", status: "pending" } }),
    msg({ text: 'VELIO_CARD:{"text":"x","card":{"kind":"request"}}' }),
    msg({ text: "Slutpris: 500 kr" }),
    msg({ text: "Uppdraget är avbokat. Anledning: sjuk" }),
    msg({ text: "Missat samtal" }),
    msg({ unsent: true, text: undefined }),
    msg({ text: "   " }),
  ];
  for (const card of cards) {
    assert.equal(isPlainTextMessage(card), false, JSON.stringify(card));
    assert.equal(canEditMessage(card, T0 + 1000), false);
    assert.equal(canUnsendMessage(card, T0 + 1000), false);
  }
  assert.equal(isPlainTextMessage(msg({ text: "Kan vi ändra bokning till 14:00" })), true);
});

test("unsent notice wording", () => {
  assert.equal(unsentNotice(true, "Anna Svensson"), "Du har ångrat ett meddelande");
  assert.equal(unsentNotice(false, "Anna S."), "Anna har ångrat ett meddelande");
  assert.equal(unsentNotice(false, ""), "Meddelandet har ångrats");
});

test("Firestore mapping: server time, edited + history, unsent drops text", () => {
  const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
  const plain = messageFromFirestore("a", { senderId: "u", text: "Hej", createdAt: ts(T0) }, true, "10:00");
  assert.equal(plain.sentAt, T0);
  const edited = messageFromFirestore("b", { senderId: "u", text: "Hej!", createdAt: ts(T0), editCount: 2, history: ["He", "Hej"] }, false, "10:00");
  assert.equal(edited.edited, true);
  assert.equal(edited.editCount, 2);
  assert.deepEqual(edited.history, ["He", "Hej"]);
  assert.equal(edited.from, "them");
  const unsent = messageFromFirestore("c", { senderId: "u", createdAt: ts(T0), unsent: true }, false, "10:00");
  assert.equal(unsent.unsent, true);
  assert.equal(unsent.text, undefined);
});

test("rules enforce sender, windows, edit count and fields on the server", () => {
  const rules = read("firestore.rules");
  assert.match(rules, /canEditOwnText\(\) \|\| canUnsendOwnText\(\)/);
  assert.match(rules, /withinSinceSent\(15\)/);
  assert.match(rules, /withinSinceSent\(2\)/);
  assert.match(rules, /request\.time <= resource\.data\.createdAt \+ duration\.value\(minutes, 'm'\)/);
  assert.match(rules, /count < 5/);
  assert.match(rules, /resource\.data\.senderId == request\.auth\.uid/);
  assert.match(rules, /!\('text' in after\)/);
});

test("UI labels", () => {
  const ui = read("src/components/velio/chat-message-actions.tsx");
  for (const label of ["Redigera", "Ångra skicka", "Kopiera", "Radera", "Redigerat", "Avbryt", "Spara"]) assert.ok(ui.includes(label), label);
  assert.match(ui, /onContextMenu/);
  const home = read("src/components/velio/home.tsx");
  // The list preview now says who unsent it ("Du har ångrat ett meddelande" / "{Förnamn} har ångrat ett meddelande").
  assert.match(home, /chatListPreview\(last, name\)/);
  assert.match(read("src/lib/velio/chat-preview.ts"), /unsentNotice/);
});
