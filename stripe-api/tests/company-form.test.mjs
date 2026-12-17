import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalCompanyForm, entityTypeFor, isLegalEntityOrgNumber, isPersonnummerShaped, orgCore } from "../lib/company-form.js";
import { emptyLookupMessage, lookupOrganisation, orgDigits, validOrg } from "../lib/bolagsverket.js";
import { safeOrgNr } from "../lib/invoice.js";

test("org numbers are Luhn-checked and do not require a 55 prefix", () => {
  assert.equal(validOrg("5566778899"), true);
  assert.equal(validOrg("9001011239"), true);
  assert.equal(validOrg("0101011237"), true);
  assert.equal(validOrg("5590123456"), false);
  assert.equal(validOrg("55"), false);
  assert.equal(orgDigits("19900101-1239"), "9001011239");
  assert.equal(orgDigits("16556677-8899"), "5566778899");
  assert.equal(orgCore("900101-1239"), "9001011239");
});

test("enskild firma is personnummer-shaped, aktiebolag is a legal entity", () => {
  assert.equal(isPersonnummerShaped("900101-1239"), true);
  assert.equal(isPersonnummerShaped("199001011239"), true);
  assert.equal(isLegalEntityOrgNumber("900101-1239"), false);
  assert.equal(isLegalEntityOrgNumber("556677-8899"), true);
  assert.equal(isLegalEntityOrgNumber("16556677-8899"), true);
  assert.equal(canonicalCompanyForm("Enskild firma"), "enskild_firma");
  assert.equal(canonicalCompanyForm("AB"), "aktiebolag");
});

test("a Bolagsverket miss does not reject enskild firma", () => {
  assert.match(emptyLookupMessage("9001011239"), /kan ändå användas/);
  assert.match(emptyLookupMessage("5566778899"), /gå vidare/);
});

test("lookup of an unknown org number, including enskild firma, is an empty result", async () => {
  const previousId = process.env.BOLAGSVERKET_CLIENT_ID;
  const previousSecret = process.env.BOLAGSVERKET_CLIENT_SECRET;
  process.env.BOLAGSVERKET_CLIENT_ID = "test-id";
  process.env.BOLAGSVERKET_CLIENT_SECRET = "test-secret";
  const original = globalThis.fetch;
  let apiStatus = 404;
  globalThis.fetch = async (url) => {
    if (String(url).includes("oauth2/token")) {
      return { ok: true, status: 200, json: async () => ({ access_token: "token", expires_in: 3600 }) };
    }
    return { ok: false, status: apiStatus, json: async () => ({ title: "Okänd" }) };
  };
  try {
    assert.equal(await lookupOrganisation("900101-1239"), null);
    apiStatus = 400;
    assert.equal(await lookupOrganisation("556677-8899"), null);
  } finally {
    globalThis.fetch = original;
    if (previousId == null) delete process.env.BOLAGSVERKET_CLIENT_ID;
    else process.env.BOLAGSVERKET_CLIENT_ID = previousId;
    if (previousSecret == null) delete process.env.BOLAGSVERKET_CLIENT_SECRET;
    else process.env.BOLAGSVERKET_CLIENT_SECRET = previousSecret;
  }
});

test("receipts keep legal-entity org numbers and omit personnummer", () => {
  assert.equal(safeOrgNr("556677-8899"), "556677-8899");
  assert.equal(safeOrgNr("900101-1239"), "");
  assert.equal(safeOrgNr("199001011239"), "");
});

test("Stripe entity type follows bolagsform and the org number shape", () => {
  assert.equal(entityTypeFor({ accountType: "business", companyForm: "enskild_firma" }), "individual");
  assert.equal(entityTypeFor({ accountType: "business", companyForm: "enskild_firma", orgNumber: "900101-1239" }), "individual");
  assert.equal(entityTypeFor({ accountType: "business", companyForm: "aktiebolag", orgNumber: "900101-1239" }), "individual");
  assert.equal(entityTypeFor({ accountType: "business", companyForm: "aktiebolag" }), "company");
  assert.equal(entityTypeFor({ accountType: "business", companyForm: "handelsbolag", orgNumber: "556677-8899" }), "company");
  assert.equal(entityTypeFor({ companyForm: "kommanditbolag" }), "company");
  assert.equal(entityTypeFor({ companyForm: "ekonomisk_forening" }), "company");
});
