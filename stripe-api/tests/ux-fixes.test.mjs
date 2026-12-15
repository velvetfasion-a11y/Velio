import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPublicIdentity, firstNameOf, shortNameFromVerified, IDENTITY_REQUIRED_MESSAGE } from "../lib/public-identity.js";
import { offerPushBody } from "../lib/push.js";
import { breakdownFromSek } from "../lib/money.js";
import { rebuildOmText } from "../scripts/om-text.mjs";

test("names from ID documents in capitals are not shown shouting", () => {
  assert.equal(shortNameFromVerified("OSAUWENSE RENSE"), "Osauwense R.");
  assert.equal(firstNameOf("ANNA-KARIN"), "Anna-Karin");
  assert.equal(shortNameFromVerified("anna svensson"), "Anna S.");
  assert.equal(shortNameFromVerified("McKenzie Berg"), "McKenzie B.");
  const id = buildPublicIdentity({ uid: "u1", user: { idVerified: true, idMethod: "stripe_identity", verifiedName: "ÅSA ÖBERG", verifiedNameSource: "document" } });
  assert.equal(id.shortName, "Åsa Ö.");
});

test("the identity gate uses the one name for the check: ID-kontroll", () => {
  assert.match(IDENTITY_REQUIRED_MESSAGE, /ID-kontrollen/);
});

test("offer push states the job price and the exact total the customer pays", () => {
  assert.equal(breakdownFromSek(900).totalOre, 99000);
  const body = offerPushBody("Anna S.", 900);
  assert.match(body, /900 kr/);
  assert.match(body, /990 kr/);
  assert.equal(offerPushBody("Anna S.", 0), "Anna S. skickade en offert.");
});

test("Om text is rebuilt without the person's name", () => {
  const before = "Julia Rensé tar uppdrag som privatperson inom Städning, Trädgård kring Din plats just nu.\n\nPriser\nHemstädning: från 400 kr";
  const after = rebuildOmText(before, { names: ["Julia Rensé", "Julia", "OSAUWENSE R."], serviceArea: "Södermalm · 10 km", kind: "private" });
  assert.equal(after, "Tar uppdrag som privatperson inom Städning, Trädgård kring Södermalm.\n\nPriser\nHemstädning: från 400 kr");
  const company = rebuildOmText("Bygg AB tar uppdrag inom Bygg kring Solna.", { names: ["Kalle Persson"], serviceArea: "Solna", kind: "company", companyName: "Bygg AB" });
  assert.equal(company, "Bygg AB tar uppdrag inom Bygg kring Solna.");
  const personCompany = rebuildOmText("Kalle Persson tar uppdrag inom Bygg kring Solna.", { names: ["Kalle Persson"], serviceArea: "Solna", kind: "private" });
  assert.equal(personCompany, "Tar uppdrag inom Bygg kring Solna.");
  const scrub = rebuildOmText("Hej! Jag heter Kalle Persson och älskar trädgård.", { names: ["Kalle Persson", "Kalle"], serviceArea: "Solna", kind: "private" });
  assert.equal(scrub, "Hej! Jag heter Kalle P. och älskar trädgård.");
  assert.equal(rebuildOmText("Tar uppdrag inom Bygg kring Solna.", { names: ["Kalle"], serviceArea: "Solna", kind: "private" }), "Tar uppdrag inom Bygg kring Solna.");
});
