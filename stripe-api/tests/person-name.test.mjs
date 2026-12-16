/** VE-27: splitting a registered name into first / middle / last name, and the public "Förnamn E." format. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { accountHolderName, formatPublicName, shownName, splitRegisteredName, stripeNameFields } from "../lib/person-name.js";
import { HIDDEN_FLAG, hiddenAccountBody, hiddenPrefill, submitHiddenOnboarding, updateHiddenBank, validateHiddenForm } from "../lib/hidden-onboarding.js";
import { shortNameFromVerified } from "../lib/public-identity.js";
import { fakeDb } from "./fakes.mjs";

test("split rule: first word = first name, last word = last name, words in between = middle names", () => {
  assert.deepEqual(splitRegisteredName("Anna Maria Svensson"), { firstName: "Anna", middleName: "Maria", lastName: "Svensson" });
  assert.deepEqual(splitRegisteredName("Karl-Johan af Klint"), { firstName: "Karl-Johan", middleName: "af", lastName: "Klint" });
  assert.deepEqual(splitRegisteredName("Lars Erik Johansson Berg"), { firstName: "Lars", middleName: "Erik Johansson", lastName: "Berg" });
  assert.deepEqual(splitRegisteredName("Anna"), { firstName: "Anna", middleName: "", lastName: "" });
  assert.deepEqual(splitRegisteredName("  Anna   Maria \t Svensson \n"), { firstName: "Anna", middleName: "Maria", lastName: "Svensson" });
  assert.deepEqual(splitRegisteredName("Anna Svensson"), { firstName: "Anna", middleName: "", lastName: "Svensson" });
  assert.deepEqual(splitRegisteredName(""), { firstName: "", middleName: "", lastName: "" });
  assert.deepEqual(splitRegisteredName(null), { firstName: "", middleName: "", lastName: "" });
});

test("formatPublicName: first name + first letter of the last name", () => {
  assert.equal(formatPublicName("Julia", "Rensé"), "Julia R.");
  assert.equal(formatPublicName("Anna Maria Svensson"), "Anna S.");
  assert.equal(formatPublicName("Karl-Johan af Klint"), "Karl-Johan K.");
  assert.equal(formatPublicName("Anna S."), "Anna S.");
  assert.equal(formatPublicName("osauwense r."), "osauwense R.");
  assert.equal(formatPublicName("Julia"), "Julia");
  assert.equal(formatPublicName("Julia", ""), "Julia");
  assert.equal(formatPublicName(""), "");
  assert.equal(formatPublicName("  Lars   Erik  Johansson Berg "), "Lars B.");
  // Same result as the existing public short name for a verified name.
  assert.equal(shortNameFromVerified("Anna Maria Svensson"), formatPublicName("Anna Maria Svensson"));
});

test("shownName keeps company names and shortens private helpers", () => {
  assert.equal(shownName({ name: "Anna Maria Svensson", sellerKind: "private" }), "Anna S.");
  assert.equal(shownName({ name: "Anna S.", sellerKind: "private" }), "Anna S.");
  assert.equal(shownName({ name: "Stockholms Städ & Service AB", sellerKind: "company" }), "Stockholms Städ & Service AB");
});

test("Stripe name fields and account holder never carry the middle name", () => {
  assert.deepEqual(stripeNameFields({ firstName: "Anna", middleName: "Maria", lastName: "Svensson" }), { given_name: "Anna", surname: "Svensson" });
  assert.equal(accountHolderName("Karl-Johan", "af Klint"), "Karl-Johan af Klint");
  assert.equal(accountHolderName("Anna", "Svensson"), "Anna Svensson");
});

const NOW = new Date("2026-12-16T15:00:00Z");
const FORM = {
  givenName: "Anna",
  middleName: "Maria",
  surname: "Svensson",
  dob: "1990-05-31",
  nationality: "SE",
  line1: "Storgatan 1",
  postalCode: "11432",
  city: "Stockholm",
  phone: "070-123 45 67",
  iban: "SE35 5000 0000 0549 1000 0003",
  acceptTerms: true,
};
const REQ = { headers: { "x-forwarded-for": "81.2.69.160", "user-agent": "VelioTest/1.0" } };

test("hidden form keeps the middle name as its own field; older forms without it still validate", () => {
  const { person } = validateHiddenForm(FORM, NOW);
  assert.deepEqual([person.givenName, person.middleName, person.surname], ["Anna", "Maria", "Svensson"]);
  const { middleName, ...old } = FORM;
  assert.equal(validateHiddenForm(old, NOW).person.middleName, "");
});

test("hidden account body sends given_name = first name and surname = last name, never the middle name", () => {
  const { person } = validateHiddenForm(FORM, NOW);
  const body = hiddenAccountBody({ uid: "h1", email: "a@example.com", person, attestation: { date: 1, ip: "1.1.1.1" } });
  assert.equal(body.identity.individual.given_name, "Anna");
  assert.equal(body.identity.individual.surname, "Svensson");
  assert.equal(body.display_name, "Anna Svensson");
  assert.ok(!JSON.stringify(body).includes("Maria"), "middle name must not be in the Stripe payload");
});

test("prefill splits the verified BankID name into three fields", async () => {
  const db = fakeDb({ users: { h1: { uid: "h1", verifiedName: "Lars  Erik Johansson Berg", firstName: "Erik", idVerified: true } } });
  const prefill = await hiddenPrefill({ db, user: { uid: "h1", email: "a@example.com" } });
  assert.equal(prefill.givenName, "Lars");
  assert.equal(prefill.middleName, "Erik Johansson");
  assert.equal(prefill.surname, "Berg");
  assert.equal(prefill.nameReviewed, false);
});

test("prefill returns the name parts the helper already reviewed", async () => {
  const db = fakeDb({
    users: { h1: { uid: "h1", verifiedName: "Lars Erik Johansson Berg", idVerified: true } },
    payoutAccounts: { h1: { nameParts: { givenName: "Lars", middleName: "Erik", surname: "Johansson Berg" } } },
  });
  const prefill = await hiddenPrefill({ db, user: { uid: "h1" } });
  assert.deepEqual([prefill.givenName, prefill.middleName, prefill.surname, prefill.nameReviewed], ["Lars", "Erik", "Johansson Berg", true]);
});

test("the app and velio-api share one helper file", () => {
  const bridge = readFileSync(new URL("../../src/lib/velio/person-name.ts", import.meta.url), "utf8");
  assert.match(bridge, /stripe-api\/lib\/person-name\.js/);
});

function fakeConnect() {
  const v2calls = [];
  const externals = [];
  const stripeV2 = async (method, path, body) => {
    v2calls.push({ method, path, body });
    return { id: path === "/v2/core/accounts" ? "acct_hidden_1" : path.split("/").pop() };
  };
  const stripe = {
    accounts: {
      async retrieve(id) {
        return { id, capabilities: { transfers: "pending" }, requirements: { currently_due: [], past_due: [], disabled_reason: null } };
      },
      async createExternalAccount(id, params) {
        externals.push(params);
        return { id: "ba_" + externals.length };
      },
      async listExternalAccounts() {
        return { data: [] };
      },
      async deleteExternalAccount() {
        return { deleted: true };
      },
    },
  };
  return { stripe, stripeV2, v2calls, externals };
}

async function withFlag(fn) {
  const before = process.env[HIDDEN_FLAG];
  process.env[HIDDEN_FLAG] = "on";
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env[HIDDEN_FLAG];
    else process.env[HIDDEN_FLAG] = before;
  }
}

test("submit sends first + last name to Stripe (account and bank holder), stores the reviewed parts, no middle name at Stripe", async () => {
  await withFlag(async () => {
    const db = fakeDb({ users: { h1: { uid: "h1", email: "a@example.com", verifiedName: "Anna Maria Svensson" } } });
    const { stripe, stripeV2, v2calls, externals } = fakeConnect();
    await submitHiddenOnboarding({ db, stripe, stripeV2, user: { uid: "h1", email: "a@example.com" }, req: REQ, body: FORM, now: NOW });
    const sent = v2calls[0].body;
    assert.equal(sent.identity.individual.given_name, "Anna");
    assert.equal(sent.identity.individual.surname, "Svensson");
    assert.equal(externals[0].external_account.account_holder_name, "Anna Svensson");
    assert.ok(!JSON.stringify([sent, externals]).includes("Maria"), "middle name must not reach Stripe");
    assert.deepEqual(db.raw("payoutAccounts", "h1").nameParts, { givenName: "Anna", middleName: "Maria", surname: "Svensson" });
  });
});

test("bank change uses first + last name as holder: reviewed parts, otherwise the split verified name", async () => {
  await withFlag(async () => {
    const base = { uid: "h1", stripeAccountId: "acct_hidden_1", verifiedName: "Karl-Johan af Klint" };
    const reviewed = fakeDb({
      users: { h1: base },
      payoutAccounts: { h1: { stripeAccountId: "acct_hidden_1", onboardingMode: "hidden", nameParts: { givenName: "Karl-Johan", middleName: "", surname: "af Klint" } } },
    });
    const a = fakeConnect();
    await updateHiddenBank({ db: reviewed, stripe: a.stripe, user: { uid: "h1" }, body: { iban: FORM.iban } });
    assert.equal(a.externals[0].external_account.account_holder_name, "Karl-Johan af Klint");

    const plain = fakeDb({
      users: { h1: { ...base, verifiedName: "Anna Maria Svensson" } },
      payoutAccounts: { h1: { stripeAccountId: "acct_hidden_1", onboardingMode: "hidden" } },
    });
    const b = fakeConnect();
    await updateHiddenBank({ db: plain, stripe: b.stripe, user: { uid: "h1" }, body: { iban: FORM.iban } });
    assert.equal(b.externals[0].external_account.account_holder_name, "Anna Svensson");
  });
});
