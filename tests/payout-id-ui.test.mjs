import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatPersonnummerInput, validatePayoutPersonnummer, validatePersonnummer } from "../src/lib/velio/personnummer.ts";

// VE-36: in-app payout registration - personnummer field, ID document step, three helper statuses.

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("payout personnummer: ÅÅÅÅMMDD-XXXX, Luhn, samordningsnummer", () => {
  assert.equal(formatPersonnummerInput("191212121212"), "19121212-1212");
  assert.equal(formatPersonnummerInput("1912 1212"), "19121212");
  assert.deepEqual(validatePayoutPersonnummer("19121212-1212"), { ok: true, digits: "191212121212" });
  assert.equal(validatePayoutPersonnummer("19121212-1213").ok, false);
  assert.equal(validatePayoutPersonnummer("121212-1212").ok, false, "12 digits required");
  assert.equal(validatePayoutPersonnummer("19901332-0000").ok, false);
  // Samordningsnummer: day + 60. 19900571-xxxx with a valid check digit.
  const nine = "900571123";
  const check = [...Array(10).keys()].find((c) => validatePayoutPersonnummer("19" + nine.slice(0, 6) + "-" + nine.slice(6) + c).ok);
  assert.notEqual(check, undefined);
  // The older validator used elsewhere is unchanged.
  assert.equal(validatePersonnummer("19121212-1212").ok, true);
});

test("payout form asks for personnummer instead of birth date and never stores it", () => {
  const form = read("src/components/velio/payout-onboarding-form.tsx");
  assert.match(form, /label="Personnummer"/);
  assert.match(form, /placeholder="ÅÅÅÅMMDD-XXXX"/);
  assert.doesNotMatch(form, /label="Födelsedatum"/);
  assert.doesNotMatch(form, /localStorage|setDoc\(|updateDoc\(/);
  assert.match(form, /Velio sparar det inte/);
});

test("ID step: pass, ID-kort, körkort; front and back; camera or photo library; images not stored", () => {
  const form = read("src/components/velio/payout-onboarding-form.tsx");
  for (const label of ["ID-kort", "Körkort", "Pass", "Framsida", "Baksida", "Skicka legitimation"]) assert.ok(form.includes(label), label);
  assert.match(form, /accept="image\/\*,application\/pdf"/);
  assert.doesNotMatch(form, /capture=/, "no capture attribute, so iPhone offers both camera and photo library");
  assert.match(form, /Velio sparar dem inte/);
  assert.match(form, /submitHiddenDocument/);
});

test("helpers see Verifieras, Klar för utbetalning or Behöver komplettering", () => {
  const form = read("src/components/velio/payout-onboarding-form.tsx");
  for (const label of ["Verifieras", "Klar för utbetalning", "Behöver komplettering"]) assert.ok(form.includes(label), label);
  const card = read("src/components/velio/get-paid.tsx");
  assert.match(card, /PayoutStatusBadge/);
  assert.match(card, /Komplettera/);
  assert.match(card, /mode=\{onlyDocument \? "document" : "onboard"\}/);
});
