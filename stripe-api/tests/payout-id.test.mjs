import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HIDDEN_FLAG,
  YOUTH_PAYOUTS_FLAG,
  assertPayoutAge,
  decodeDocumentImage,
  friendlyHiddenError,
  hiddenAccountBody,
  requirementMessages,
  submitHiddenDocument,
  submitHiddenOnboarding,
  validateHiddenForm,
  verificationSummary,
  youthPayoutAllowed,
} from "../lib/hidden-onboarding.js";
import { luhnValid, parseSwedishPersonalNumber } from "../lib/personal-number.js";
import { fakeDb } from "./fakes.mjs";

// VE-36: personnummer + ID document for the in-app payout registration.

const NOW = new Date("2026-12-17T12:00:00Z");
const REQ = { headers: { "x-forwarded-for": "81.2.69.160", "user-agent": "VelioTest/1.0" } };

/** A Luhn-valid personnummer for a birth date (YYYYMMDD) and a 3-digit serial. */
function pnFor(yyyymmdd, serial = "123") {
  const nine = yyyymmdd.slice(2) + serial;
  for (let check = 0; check <= 9; check += 1) if (luhnValid(nine + check)) return yyyymmdd + "-" + serial + check;
  throw new Error("no check digit");
}

const ADULT_PN = "19121212-1212"; // Skatteverket's well-known test number
const FORM = {
  givenName: "Anna",
  middleName: "Maria",
  surname: "Andersson",
  personalNumber: ADULT_PN,
  nationality: "SE",
  line1: "Storgatan 1",
  postalCode: "11432",
  city: "Stockholm",
  phone: "070-123 45 67",
  iban: "SE35 5000 0000 0549 1000 0003",
  acceptTerms: true,
};

// Smallest valid JPEG/PNG headers padded to pass the size floor.
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4096, 1)]).toString("base64");
const PNG = "data:image/png;base64," + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(4096, 2)]).toString("base64");

function withEnv(values, fn) {
  const before = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return Promise.resolve(fn()).finally(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function fakeStripe({ account = {} } = {}) {
  const v2calls = [];
  const files = [];
  let n = 0;
  const stripeV2 = async (method, path, body) => {
    v2calls.push({ method, path, body });
    if (path === "/v2/core/accounts") return { id: "acct_hidden_" + ++n };
    return { id: path.split("/").pop() };
  };
  const stripe = {
    accounts: {
      async retrieve(id) {
        return { id, capabilities: { transfers: "pending" }, requirements: { currently_due: [], past_due: [], errors: [] }, ...account };
      },
      async createExternalAccount(id, params) {
        return { id: "ba_1", last4: params.external_account.account_number.slice(-4) };
      },
      async listExternalAccounts() {
        return { data: [] };
      },
      async deleteExternalAccount() {
        return { deleted: true };
      },
    },
    files: {
      async create(params, options) {
        files.push({ params, options });
        return { id: "file_" + files.length };
      },
    },
  };
  return { stripe, stripeV2, v2calls, files };
}

test("personnummer: Luhn, 10/12 digits, samordningsnummer, wrong dates", () => {
  assert.equal(parseSwedishPersonalNumber("19121212-1212", NOW).display, "19121212-1212");
  assert.equal(parseSwedishPersonalNumber("191212121212", NOW).pn12, "191212121212");
  assert.equal(parseSwedishPersonalNumber("121212-1212", NOW).pn12, "201212121212");
  assert.equal(parseSwedishPersonalNumber("121212+1212", NOW).pn12, "191212121212");
  assert.equal(parseSwedishPersonalNumber("19121212-1213", NOW), null, "wrong check digit");
  assert.equal(parseSwedishPersonalNumber("19901332-1234", NOW), null, "no such date");
  assert.equal(parseSwedishPersonalNumber("1212121212", NOW).birth.iso, "2012-12-12");
  const samordning = pnFor("19900571");
  assert.deepEqual(parseSwedishPersonalNumber(samordning, NOW).birth.iso, "1990-05-11");
  assert.equal(parseSwedishPersonalNumber("abc", NOW), null);
});

test("form: personnummer gives the date of birth and is required for the new form", () => {
  const { person } = validateHiddenForm(FORM, NOW);
  assert.equal(person.idNumber, "191212121212");
  assert.deepEqual(person.dob, { year: 1912, month: 12, day: 12 });
  assert.throws(() => validateHiddenForm({ ...FORM, personalNumber: "19121212-1213" }, NOW), { field: "personalNumber" });
  assert.throws(() => validateHiddenForm({ ...FORM, personalNumber: "" }, NOW), { field: "personalNumber", message: /personnummer/ });
  // An older app version sends dob without personnummer and still works.
  const legacy = validateHiddenForm({ ...FORM, personalNumber: undefined, dob: "1901-01-01" }, NOW);
  assert.equal(legacy.person.idNumber, "");
  assert.deepEqual(legacy.person.dob, { year: 1901, month: 1, day: 1 });
});

test("account body sends the personnummer as se_pin and never the middle name", () => {
  const { person } = validateHiddenForm(FORM, NOW);
  const body = hiddenAccountBody({ uid: "h1", email: "a@example.com", person, attestation: { date: NOW.toISOString(), ip: "1.2.3.4" } });
  assert.deepEqual(body.identity.individual.id_numbers, [{ type: "se_pin", value: "1212121212" }]);
  assert.equal(JSON.stringify(body).includes("Maria"), false);
  assert.equal(body.dashboard, "none");
});

test("age: 18+ ok, 16-17 only with the youth flag and guardian approval, under 16 never", async () => {
  const seventeen = parseSwedishPersonalNumber(pnFor("20090601"), NOW).birth;
  const fifteen = parseSwedishPersonalNumber(pnFor("20110601"), NOW).birth;
  const adult = parseSwedishPersonalNumber(pnFor("20081217"), NOW).birth; // 18 today
  await withEnv({ [YOUTH_PAYOUTS_FLAG]: undefined }, () => {
    assert.equal(assertPayoutAge(adult, {}, NOW), "adult");
    assert.throws(() => assertPayoutAge(seventeen, { guardianApproval: { status: "approved" } }, NOW), { status: 403, message: /vårdnadshavare/ });
    assert.throws(() => assertPayoutAge(fifteen, {}, NOW), { status: 403, message: /minst 16/ });
  });
  await withEnv({ [YOUTH_PAYOUTS_FLAG]: "on" }, () => {
    assert.throws(() => assertPayoutAge(seventeen, {}, NOW), { status: 403 });
    assert.equal(assertPayoutAge(seventeen, { guardianApproval: { status: "approved" } }, NOW), "youth_16_17");
    assert.equal(youthPayoutAllowed({ guardianApprovedAt: 123 }), true);
    assert.throws(() => assertPayoutAge(fifteen, { guardianApproval: { status: "approved" } }, NOW), { status: 403 });
  });
});

test("submit: under-18 is stopped before any Stripe call; adults store only idNumberProvided", async () => {
  await withEnv({ [HIDDEN_FLAG]: "on", [YOUTH_PAYOUTS_FLAG]: undefined }, async () => {
    const db = fakeDb({ users: { y1: { uid: "y1", email: "y@example.com" }, h1: { uid: "h1", email: "a@example.com" } } });
    const { stripe, stripeV2, v2calls } = fakeStripe();
    await assert.rejects(
      submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "y1", email: "y@example.com" }, req: REQ, body: { ...FORM, personalNumber: pnFor("20090601") }, now: NOW }),
      { status: 403 },
    );
    assert.equal(v2calls.length, 0);
    const result = await submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "h1", email: "a@example.com" }, req: REQ, body: FORM, now: NOW });
    assert.equal(result.verification, "verifying");
    assert.equal(v2calls[0].body.identity.individual.id_numbers[0].type, "se_pin");
    const payout = db.raw("payoutAccounts", "h1");
    assert.equal(payout.idNumberProvided, true);
    assert.equal(payout.ageBand, "adult");
    const stored = JSON.stringify([payout, db.raw("users", "h1")]);
    for (const secret of ["191212121212", "1212121212", "19121212", "1212-1212"]) assert.equal(stored.includes(secret), false, secret);
  });
});

test("document: decodes only real JPG/PNG/PDF within size limits", () => {
  assert.equal(decodeDocumentImage(JPEG).mime, "image/jpeg");
  assert.equal(decodeDocumentImage(PNG).mime, "image/png");
  assert.throws(() => decodeDocumentImage("data:image/gif;base64,R0lGOD"), { field: "documentFront" });
  assert.throws(() => decodeDocumentImage("data:image/jpeg;base64," + Buffer.alloc(4096, 1).toString("base64")), /kunde inte läsas/);
  assert.throws(() => decodeDocumentImage("data:image/jpeg;base64,/9j/", "back"), { field: "documentBack" });
  const huge = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(8 * 1024 * 1024)]).toString("base64");
  assert.throws(() => decodeDocumentImage(huge), /för stor/);
});

test("document upload: goes to Stripe Files on the helper's account, attaches front/back, stores only the type", async () => {
  await withEnv({ [HIDDEN_FLAG]: "on" }, async () => {
    const db = fakeDb({ users: { h1: { uid: "h1", email: "a@example.com" }, n1: { uid: "n1" } } });
    const { stripe, stripeV2, v2calls, files } = fakeStripe();
    await assert.rejects(submitHiddenDocument({ db, stripe, stripeV2, user: { uid: "n1" }, body: { documentType: "passport", documentFront: JPEG } }), { status: 409 });
    await submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "h1", email: "a@example.com" }, req: REQ, body: FORM, now: NOW });
    await assert.rejects(submitHiddenDocument({ db, stripe, stripeV2, user: { uid: "h1" }, body: { documentType: "visa", documentFront: JPEG } }), { field: "documentType" });
    await assert.rejects(submitHiddenDocument({ db, stripe, stripeV2, user: { uid: "h1" }, body: { documentType: "id_card", documentFront: JPEG } }), { field: "documentBack" });

    const result = await submitHiddenDocument({ db, stripe, stripeV2, user: { uid: "h1" }, body: { documentType: "id_card", documentFront: JPEG, documentBack: PNG } });
    assert.equal(files.length, 2);
    assert.equal(files[0].params.purpose, "identity_document");
    assert.deepEqual(files[0].options, { stripeAccount: "acct_hidden_1" });
    assert.equal(files[1].params.file.type, "image/png");
    const update = v2calls.at(-1);
    assert.equal(update.path, "/v2/core/accounts/acct_hidden_1");
    assert.deepEqual(update.body.identity.individual.documents.primary_verification, { type: "front_back", front_back: { front: "file_1", back: "file_2" } });
    assert.equal(result.verification, "verifying");
    const payout = db.raw("payoutAccounts", "h1");
    assert.equal(payout.idDocumentType, "id_card");
    assert.ok(payout.idDocumentSubmittedAt);
    assert.equal(JSON.stringify(payout).includes("base64"), false);

    // Passport: front only.
    await submitHiddenDocument({ db, stripe, stripeV2, user: { uid: "h1" }, body: { documentType: "passport", documentFront: JPEG } });
    assert.deepEqual(v2calls.at(-1).body.identity.individual.documents.primary_verification.front_back, { front: "file_3" });
  });
});

test("document upload: Stripe test file tokens only in the sandbox", async () => {
  await withEnv({ [HIDDEN_FLAG]: "on" }, async () => {
    const db = fakeDb({ users: { h1: { uid: "h1", email: "a@example.com" } } });
    const { stripe, stripeV2, v2calls, files } = fakeStripe();
    await submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "h1", email: "a@example.com" }, req: REQ, body: FORM, now: NOW });
    const body = { documentType: "driving_license", frontToken: "file_identity_document_success", backToken: "file_identity_document_success" };
    await assert.rejects(submitHiddenDocument({ db, stripe, stripeV2, user: { uid: "h1" }, body, livemode: true }), /Ogiltig/);
    await submitHiddenDocument({ db, stripe, stripeV2, user: { uid: "h1" }, body, livemode: false });
    assert.equal(files.length, 0);
    assert.equal(v2calls.at(-1).body.identity.individual.documents.primary_verification.front_back.front, "file_identity_document_success");
  });
});

test("verification status: Verifieras, Klar för utbetalning, Behöver komplettering, stoppat", () => {
  assert.equal(verificationSummary(null).verification, "none");
  assert.equal(verificationSummary({ id: "a", capabilities: { transfers: "pending" }, requirements: { currently_due: [], pending_verification: ["individual.verification.document"] } }).verification, "verifying");
  assert.equal(verificationSummary({ id: "a", capabilities: { transfers: "active" }, payouts_enabled: false, requirements: {} }).verification, "verifying");
  const ready = verificationSummary({ id: "a", capabilities: { transfers: "active" }, payouts_enabled: true, requirements: { currently_due: [] } });
  assert.deepEqual(ready, { verification: "ready", needs: [], verificationErrors: [], payoutsEnabled: true });
  const more = verificationSummary({
    id: "a",
    capabilities: { transfers: "inactive" },
    requirements: {
      currently_due: ["individual.verification.document", "external_account"],
      errors: [{ code: "verification_document_too_blurry", requirement: "individual.verification.document", reason: "blurry" }],
    },
  });
  assert.equal(more.verification, "needs_info");
  assert.deepEqual(more.needs, ["document", "bank"]);
  assert.match(more.verificationErrors[0], /skarp bild/);
  const mismatch = verificationSummary({ id: "a", requirements: { currently_due: ["individual.id_number"], errors: [{ code: "verification_failed_id_number_match", requirement: "individual.id_number" }] } });
  assert.deepEqual(mismatch.needs, ["id_number"]);
  assert.match(mismatch.verificationErrors[0], /Personnumret/);
  assert.equal(verificationSummary({ id: "a", requirements: { disabled_reason: "rejected.fraud" } }).verification, "rejected");
});

test("Swedish texts: requirements and Stripe validation errors", () => {
  assert.deepEqual(requirementMessages(["individual.id_number", "individual.verification.document", "individual.verification.additional_document"]), [
    "Fyll i ditt personnummer.",
    "Ladda upp en bild på din legitimation (pass, ID-kort eller körkort).",
    "Vi behöver ett dokument som visar din adress. Kontakta supporten så hjälper vi dig.",
  ]);
  const pin = friendlyHiddenError(Object.assign(new Error("Invalid id_numbers value"), { stripe: true, statusCode: 400, code: "id_number_invalid" }));
  assert.equal(pin.field, "personalNumber");
  const doc = friendlyHiddenError(Object.assign(new Error("Provided file tokens for documents are invalid"), { stripe: true, statusCode: 400, code: "documents_invalid" }));
  assert.equal(doc.field, "document");
});
