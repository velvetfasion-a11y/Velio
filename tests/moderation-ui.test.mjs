import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

test("Moderation notice text and UI components meet UX rules", () => {
  const modTs = fs.readFileSync(path.join(root, "src/lib/velio/moderation.ts"), "utf8");
  const modUi = fs.readFileSync(path.join(root, "src/components/velio/moderation-ui.tsx"), "utf8");
  const adminMod = fs.readFileSync(path.join(root, "src/components/admin/moderation.tsx"), "utf8");
  const rules = fs.readFileSync(path.join(root, "firestore.rules"), "utf8");

  assert.match(modTs, /Vi accepterar inte sexuellt explicit eller olagligt innehåll\./);
  assert.match(modUi, /bg-\[#1F3D2B\]/, "Primary button uses signature green #1F3D2B");
  assert.match(modUi, /Vi granskar din bild/, "Non-accusing review message for uncertain photo");
  assert.match(modUi, /Vi granskar ditt uppdrag/, "Non-accusing review message for uncertain job");
  assert.match(modUi, /leading-\[1\.35\]/, "Line height >= 1.25 to prevent descender clipping");

  assert.match(adminMod, /blur-xl/, "Admin moderation thumbnails are blurred by default");
  assert.match(adminMod, /Ej sparad/, "CSAM suspected items never store/display images");
  assert.match(adminMod, /onConfirm\(/, "Admin moderation actions use confirmation popups");
  assert.match(adminMod, /bg-\[#1F3D2B\]/, "Admin Approve uses signature green");

  assert.match(rules, /match \/moderationReports\/\{reportId\}/);
  assert.match(rules, /'pending_review'/);
});
