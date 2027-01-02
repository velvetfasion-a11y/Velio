import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { firstMissing, isSwedishMobile } from "../src/lib/velio/profile-complete.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("profile completeness: first missing item in card order", () => {
  const checks = [
    { key: "name", label: "Namn", ok: true },
    { key: "avatar", label: "Profilbild", ok: true },
    { key: "phone", label: "Telefon", ok: false },
    { key: "email", label: "E-post", ok: true },
    { key: "identity", label: "Identitet", ok: false },
  ];
  assert.equal(firstMissing(checks), "phone");
  assert.equal(firstMissing(checks.map((c) => ({ ...c, ok: true }))), null);
});

test("Swedish mobile validation accepts common formats and rejects the rest", () => {
  for (const ok of ["0701234567", "070 123 45 67", "070-123 45 67", "+46 70 123 45 67", "+46701234567", "0046 70 123 45 67", "0731234567", "079 123 45 67"]) {
    assert.equal(isSwedishMobile(ok), true, ok);
  }
  for (const bad of ["", "08123456", "070123456", "07012345678", "0711234567", "abc", "+1 555 123 4567", "1234567890"]) {
    assert.equal(isSwedishMobile(bad), false, bad);
  }
});

test("profile card: missing rows are tappable and lead to the right field", () => {
  const profile = read("src/components/velio/profile.tsx");
  assert.match(profile, /Lägg till/);
  assert.match(profile, /Profilen är klar/);
  assert.match(profile, /go\("verify-id"\)/);
  assert.match(profile, /data-profile-photo-input/);
  assert.match(profile, /setProfileIntent\(\{ field: key, returnToProfile: true \}\)/);
  assert.match(profile, /autoFocus=\{settingsFocus === "phone"\}/);
  assert.match(profile, /isSwedishMobile\(phone\)/);
  assert.match(read("src/components/velio/ui.tsx"), /data-profile-photo-input/);
});
