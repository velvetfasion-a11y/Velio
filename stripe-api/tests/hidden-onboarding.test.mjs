import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HIDDEN_FLAG,
  friendlyHiddenError,
  hiddenAccountBody,
  hiddenOnboardingEnabled,
  hiddenPrefill,
  hiddenRequirementsReport,
  onboardingModeFor,
  requirementMessages,
  submitHiddenOnboarding,
  termsAttestation,
  updateHiddenBank,
  validateHiddenForm,
} from "../lib/hidden-onboarding.js";
import { isValidIban, normalizeBankAccount, swedishAccountToIban } from "../lib/se-bank-account.js";
import { fakeDb } from "./fakes.mjs";

const NOW = new Date("2026-12-16T15:00:00Z");
const FORM = {
  givenName: "Anna",
  surname: "Andersson",
  dob: "1901-01-01",
  nationality: "SE",
  line1: "Storgatan 1",
  postalCode: "11432",
  city: "Stockholm",
  phone: "070-123 45 67",
  iban: "SE35 5000 0000 0549 1000 0003",
  acceptTerms: true,
};
const REQ = { headers: { "x-forwarded-for": "81.2.69.160, 10.0.0.1", "user-agent": "VelioTest/1.0" } };

function withFlag(value, fn) {
  const before = process.env[HIDDEN_FLAG];
  if (value === undefined) delete process.env[HIDDEN_FLAG];
  else process.env[HIDDEN_FLAG] = value;
  return Promise.resolve(fn()).finally(() => {
    if (before === undefined) delete process.env[HIDDEN_FLAG];
    else process.env[HIDDEN_FLAG] = before;
  });
}

function fakeConnect({ due = ["individual.verification.document"], transfers = "pending" } = {}) {
  const v2calls = [];
  const externals = new Map();
  let n = 0;
  const stripeV2 = async (method, path, body) => {
    v2calls.push({ method, path, body });
    if (path === "/v2/core/accounts") return { id: "acct_hidden_" + ++n };
    return { id: path.split("/").pop() };
  };
  const stripe = {
    accounts: {
      async retrieve(id) {
        return { id, capabilities: { transfers }, requirements: { currently_due: due, past_due: [], disabled_reason: null } };
      },
      async createExternalAccount(id, params) {
        const list = externals.get(id) || [];
        const item = { id: "ba_" + (list.length + 1), last4: params.external_account.account_number.slice(-4), params };
        externals.set(id, [...list, item]);
        return item;
      },
      async listExternalAccounts(id) {
        return { data: externals.get(id) || [] };
      },
      async deleteExternalAccount(id, extId) {
        externals.set(id, (externals.get(id) || []).filter((item) => item.id !== extId));
        return { deleted: true };
      },
    },
  };
  return { stripe, stripeV2, v2calls, externals };
}

test("flag CONNECT_HIDDEN_ONBOARDING defaults to off and only turns on explicitly", () => {
  assert.equal(hiddenOnboardingEnabled({}), false);
  assert.equal(hiddenOnboardingEnabled({ [HIDDEN_FLAG]: "" }), false);
  assert.equal(hiddenOnboardingEnabled({ [HIDDEN_FLAG]: "off" }), false);
  assert.equal(hiddenOnboardingEnabled({ [HIDDEN_FLAG]: "on" }), true);
  assert.equal(hiddenOnboardingEnabled({ [HIDDEN_FLAG]: "TRUE" }), true);
});

test("clearing + account converts to a valid SE IBAN (Stripe test account, Handelsbanken, Swedbank 8xxx)", () => {
  assert.deepEqual(swedishAccountToIban("5491", "0000003"), { iban: "SE3550000000054910000003", last4: "0003" });
  const shb = swedishAccountToIban("6789", "123 456 789");
  assert.equal(shb.iban, "SE7160000000000123456789");
  const swed = swedishAccountToIban("8327-9", "903 544 758-9");
  assert.equal(swed.iban.slice(4, 7), "800");
  assert.equal(swed.iban.slice(7), "00832799035447589");
  for (const value of [shb.iban, swed.iban]) assert.equal(isValidIban(value), true);
});

test("bad bank details give Swedish messages", () => {
  assert.throws(() => swedishAccountToIban("0999", "1234567"), /Clearingnumret/);
  assert.throws(() => swedishAccountToIban("5491", "0000004"), /Kontonumret/);
  assert.throws(() => swedishAccountToIban("5491-1", "0000003"), /Clearingnumret/);
  assert.throws(() => normalizeBankAccount({ iban: "DE89370400440532013000" }), /svenskt bankkonto/);
  assert.throws(() => normalizeBankAccount({ iban: "SE3550000000054910000004" }), /IBAN-numret/);
  assert.equal(normalizeBankAccount({ iban: "se35 5000 0000 0549 1000 0003" }).iban, "SE3550000000054910000003");
});

test("form validation: required fields, date, postal code, phone and terms", () => {
  const ok = validateHiddenForm(FORM, NOW);
  assert.deepEqual(ok.person.dob, { year: 1901, month: 1, day: 1 });
  assert.equal(ok.person.phone, "+46701234567");
  assert.equal(ok.person.postalCode, "114 32");
  assert.throws(() => validateHiddenForm({ ...FORM, givenName: " " }, NOW), /förnamn/);
  assert.throws(() => validateHiddenForm({ ...FORM, dob: "2001-02-30" }, NOW), /finns inte/);
  assert.throws(() => validateHiddenForm({ ...FORM, dob: "2020-01-01" }, NOW), /födelsedatumet/i);
  assert.throws(() => validateHiddenForm({ ...FORM, postalCode: "1143" }, NOW), /fem siffror/);
  assert.throws(() => validateHiddenForm({ ...FORM, phone: "12" }, NOW), /mobilnummer/);
  assert.throws(() => validateHiddenForm({ ...FORM, acceptTerms: false }, NOW), /godkänna villkoren/);
});

test("account body: dashboard none, same recipient config and application responsibilities, terms attested", () => {
  const { person } = validateHiddenForm(FORM, NOW);
  const attestation = termsAttestation(REQ, NOW);
  assert.deepEqual(attestation, { date: "2026-12-16T15:00:00.000Z", ip: "81.2.69.160", user_agent: "VelioTest/1.0" });
  const body = hiddenAccountBody({ uid: "h1", email: "a@example.com", person, attestation });
  assert.equal(body.dashboard, "none");
  assert.deepEqual(body.configuration, { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } });
  assert.deepEqual(body.defaults.responsibilities, { fees_collector: "application", losses_collector: "application" });
  assert.equal(body.defaults.profile.business_url, "https://velio.nu");
  assert.equal(body.identity.entity_type, "individual");
  assert.deepEqual(body.identity.individual.date_of_birth, { year: 1901, month: 1, day: 1 });
  assert.deepEqual(body.identity.attestations.terms_of_service.account, attestation);
  assert.equal(JSON.stringify(body).includes("SE35"), false, "the bank account is not part of the account body");
});

test("submit creates the hidden account, sends the IBAN only to Stripe and stores no bank number or DOB", async () => {
  await withFlag("on", async () => {
    const db = fakeDb({ users: { h1: { uid: "h1", email: "a@example.com" } } });
    const { stripe, stripeV2, v2calls, externals } = fakeConnect();
    const result = await submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "h1", email: "a@example.com" }, req: REQ, body: FORM, now: NOW });
    assert.equal(result.accountId, "acct_hidden_1");
    assert.equal(result.bankLast4, "0003");
    assert.equal(result.onboardingStatus, "pending");
    assert.deepEqual(result.messages, ["Vi behöver kontrollera din identitet. Kontakta supporten så hjälper vi dig."]);
    assert.equal(v2calls.length, 1);
    assert.equal(v2calls[0].body.dashboard, "none");
    const ext = externals.get("acct_hidden_1");
    assert.equal(ext.length, 1);
    assert.equal(ext[0].params.external_account.account_number, "SE3550000000054910000003");
    assert.equal(ext[0].params.external_account.currency, "sek");
    const payout = db.raw("payoutAccounts", "h1");
    assert.equal(payout.onboardingMode, "hidden");
    assert.equal(payout.bankLast4, "0003");
    assert.ok(payout.termsAcceptedAt);
    const stored = JSON.stringify([payout, db.raw("users", "h1")]);
    for (const secret of ["SE355000", "54910000003", "1901", "dob\":"]) assert.equal(stored.includes(secret), false, secret);
    assert.equal(db.raw("users", "h1").stripeAccountId, "acct_hidden_1");
    assert.equal(await onboardingModeFor({ db, uid: "h1" }), "hidden");

    // Re-submitting (e.g. fixing details) updates the same account instead of creating another.
    await submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "h1", email: "a@example.com" }, req: REQ, body: FORM, now: NOW });
    assert.equal(v2calls.length, 2);
    assert.equal(v2calls[1].path, "/v2/core/accounts/acct_hidden_1");
  });
});

test("submit is refused with the flag off, for companies, and for a finished Express account", async () => {
  const { stripe, stripeV2 } = fakeConnect();
  await withFlag(undefined, async () => {
    const db = fakeDb({ users: { h1: { uid: "h1" } } });
    await assert.rejects(submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "h1" }, req: REQ, body: FORM, now: NOW }), { status: 409 });
  });
  await withFlag("on", async () => {
    const company = fakeDb({ users: { c1: { uid: "c1", orgNumber: "5560000000", companyForm: "Aktiebolag" } } });
    await assert.rejects(submitHiddenOnboarding({ db: company, stripe, stripeV2, user: { uid: "c1" }, req: REQ, body: FORM, now: NOW }), { status: 409 });
    const express = fakeDb({ users: { e1: { uid: "e1", stripeAccountId: "acct_express", stripeOnboardingStatus: "complete" } } });
    await assert.rejects(submitHiddenOnboarding({ db: express, stripe, stripeV2, user: { uid: "e1" }, req: REQ, body: FORM, now: NOW }), /redan ett utbetalningskonto/);
    assert.equal(await onboardingModeFor({ db: express, uid: "e1" }), "express");
  });
});

test("an unfinished Express account is replaced by a hidden one", async () => {
  await withFlag("on", async () => {
    const db = fakeDb({ users: { e2: { uid: "e2", stripeAccountId: "acct_express_old", stripeOnboardingStatus: "pending" } } });
    const { stripe, stripeV2 } = fakeConnect({ due: [], transfers: "active" });
    await assert.rejects(submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "e2" }, req: REQ, body: FORM, now: NOW }), /e-postadress/);
    const result = await submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "e2", email: "e2@example.com" }, req: REQ, body: FORM, now: NOW });
    assert.equal(result.replaced, true);
    assert.equal(result.onboardingStatus, "complete");
    assert.deepEqual(result.messages, []);
    assert.equal(db.raw("payoutAccounts", "e2").replacedAccountId, "acct_express_old");
  });
});

test("in-app bank change replaces the old bank account; refused for non-hidden accounts", async () => {
  await withFlag("on", async () => {
    const db = fakeDb({ users: { h1: { uid: "h1" } } });
    const { stripe, stripeV2, externals } = fakeConnect({ due: [], transfers: "active" });
    await submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "h1", email: "a@example.com" }, req: REQ, body: FORM, now: NOW });
    const changed = await updateHiddenBank({ db, stripe, user: { uid: "h1" }, body: { clearing: "6789", account: "123456789" } });
    assert.equal(changed.bankLast4, "6789");
    const ext = externals.get("acct_hidden_1");
    assert.equal(ext.length, 1);
    assert.equal(ext[0].params.external_account.account_number, "SE7160000000000123456789");
    assert.equal(db.raw("payoutAccounts", "h1").bankLast4, "6789");
    const other = fakeDb({ users: { e1: { uid: "e1", stripeAccountId: "acct_express" } } });
    await assert.rejects(updateHiddenBank({ db: other, stripe, user: { uid: "e1" }, body: { iban: FORM.iban } }), { status: 409 });
  });
});

test("Stripe validation errors become Swedish field messages; other errors pass through", () => {
  const stripeErr = Object.assign(new Error("Invalid postal code"), { stripe: true, statusCode: 400, code: "address_postal_code_invalid" });
  const mapped = friendlyHiddenError(stripeErr);
  assert.equal(mapped.status, 400);
  assert.equal(mapped.field, "postalCode");
  assert.match(mapped.message, /Postnumret/);
  const bank = friendlyHiddenError(Object.assign(new Error("Invalid IBAN"), { type: "StripeInvalidRequestError", statusCode: 400, param: "external_account[account_number]" }));
  assert.equal(bank.field, "bank");
  const server = Object.assign(new Error("boom"), { stripe: true, statusCode: 500 });
  assert.equal(friendlyHiddenError(server), server);
});

test("requirement messages and prefill", async () => {
  assert.deepEqual(requirementMessages(["external_account", "tos_acceptance.date", "individual.dob.day"]), [
    "Lägg till ditt bankkonto.",
    "Godkänn villkoren.",
    "Fyll i födelsedatum.",
  ]);
  const db = fakeDb({ users: { h1: { uid: "h1", verifiedName: "Anna Maria Andersson", firstName: "Maria", dob: "1990-05-31", phoneE164: "+46701234567", idVerified: true } } });
  const prefill = await hiddenPrefill({ db, user: { uid: "h1", email: "a@example.com" } });
  // VE-27: prefill follows the split rule (first word = first name), and the helper reviews the parts before saving.
  assert.deepEqual(prefill, { givenName: "Anna", middleName: "Maria", surname: "Andersson", nameReviewed: false, dob: "1990-05-31", phone: "+46701234567", nationality: "SE", verified: true, email: "a@example.com" });
});

test("requirements report is test-mode only and summarizes the own account", async () => {
  const db = fakeDb({ users: { h1: { uid: "h1", stripeAccountId: "acct_hidden_1" } } });
  const { stripe, stripeV2 } = fakeConnect({ due: ["external_account"] });
  await assert.rejects(hiddenRequirementsReport({ db, stripe, stripeV2, user: { uid: "h1" }, livemode: true }), { status: 404 });
  const report = await hiddenRequirementsReport({ db, stripe, stripeV2, user: { uid: "h1" }, probe: true, livemode: false });
  assert.deepEqual(report.own.currently_due, ["external_account"]);
  assert.equal(report.own.accountId, "acct_hidden_1");
  assert.equal(report.probe.accountId, "acct_hidden_1");
});
