import assert from "node:assert/strict";
import test from "node:test";
import { fakeDb, fakeStripe } from "./fakes.mjs";
import {
  buildPublicIdentity,
  firstNameOf,
  fullNameOf,
  publicNameOf,
  refreshPublicIdentity,
  requireVerifiedIdentity,
  shortNameFromVerified,
  syncIdentityForUser,
  writeBookingParties,
} from "../lib/public-identity.js";
import { preparePaymentIntent } from "../lib/checkout.js";
import { prepareExtraChargePayment } from "../lib/extra-charges.js";
import { bankidEnabled } from "../lib/idura-env.js";
import { buildInvoice } from "../lib/invoice.js";
import { displayName } from "../lib/push.js";
import { saveStripeDocumentIdentity } from "../lib/stripe-identity.js";

const VERIFIED = { idVerified: true, idMethod: "stripe_identity" };

test("shortName: first name + last initial from the verified name, first word only otherwise", () => {
  assert.equal(shortNameFromVerified("Anna Maria Svensson"), "Anna S.");
  assert.equal(shortNameFromVerified("anna svensson"), "Anna S.");
  assert.equal(shortNameFromVerified("Åsa Öberg"), "Åsa Ö.");
  assert.equal(shortNameFromVerified("Anna-Lisa Lind"), "Anna-Lisa L.");
  assert.equal(shortNameFromVerified("Anna"), "Anna");
  assert.equal(shortNameFromVerified("Google-användare"), "");
  assert.equal(shortNameFromVerified("anna@example.com"), "");
  assert.equal(firstNameOf("  julia   rupertsson "), "Julia");
  assert.equal(firstNameOf("bankid-användare"), "");
  assert.equal(firstNameOf("<b>x"), "B", "markup characters are stripped");
});

test("buildPublicIdentity: verified customers show first name + initial, legacy accounts first word and unverified", () => {
  const now = new Date("2026-12-15T10:00:00Z");
  const verified = buildPublicIdentity({
    uid: "u1",
    user: { ...VERIFIED, verifiedName: "Anna Svensson", verifiedNameSource: "document", displayName: "Google Anna", createdAt: new Date("2026-01-02T00:00:00Z") },
    stats: { completedJobs: 3, ratingAvg: 4.666, ratingCount: 3 },
    now,
  });
  assert.equal(verified.shortName, "Anna S.");
  assert.equal(verified.publicName, "Anna S.");
  assert.equal(verified.verified, true);
  assert.equal(verified.memberSince, "2026-01-02");
  assert.equal(verified.completedJobs, 3);
  assert.equal(verified.ratingAvg, 4.7);
  assert.equal(verified.kind, "private");
  assert.equal("orgNumber" in verified, false);

  const legacy = buildPublicIdentity({ uid: "u2", user: { displayName: "Bo Karlsson" }, now });
  assert.equal(legacy.shortName, "Bo");
  assert.equal(legacy.verified, false);

  // A name that only came from the profile (Stripe redacted the document name) never gets an initial.
  const profileName = buildPublicIdentity({ uid: "u3", user: { ...VERIFIED, verifiedName: "Cecilia Berg", verifiedNameSource: "profile" }, now });
  assert.equal(profileName.shortName, "Cecilia");
  assert.equal(profileName.verified, true);

  const typedFirst = buildPublicIdentity({ uid: "u4", user: { firstName: "dan", displayName: "Dan Danielsson" }, now });
  assert.equal(typedFirst.shortName, "Dan");
  assert.equal(buildPublicIdentity({ uid: "u5", user: { displayName: "x@y.se" }, now }).shortName, "Medlem");
});

test("companies show company name + org nr; an enskild firma never publishes its personnummer", () => {
  const user = { ...VERIFIED, verifiedName: "Erik Lund", verifiedNameSource: "document" };
  const ab = buildPublicIdentity({ uid: "w", user: { ...user, orgNumber: "556703-7485" }, companyName: "Lund Bygg AB" });
  assert.equal(ab.kind, "company");
  assert.equal(ab.publicName, "Lund Bygg AB");
  assert.equal(ab.orgNumber, "5567037485");
  assert.equal(ab.shortName, "Erik L.");
  const ef = buildPublicIdentity({ uid: "w", user: { ...user, orgNumber: "850709-9805", companyForm: "enskild_firma" }, companyName: "Lund Bygg" });
  assert.equal(ef.kind, "private");
  assert.equal(ef.publicName, "Erik L.");
  assert.equal("orgNumber" in ef, false);
  const unverifiedAb = buildPublicIdentity({ uid: "w", user: { orgNumber: "556703-7485", displayName: "Erik" }, companyName: "Lund Bygg AB" });
  assert.equal(unverifiedAb.kind, "private", "no company card before the ID check");
});

test("refreshPublicIdentity writes the card, counts jobs and ratings and fixes profiles/businesses names", async () => {
  const db = fakeDb({
    users: { w1: { ...VERIFIED, verifiedName: "Bo Byggare", verifiedNameSource: "document", displayName: "Bo Byggare", createdAt: new Date("2026-03-04T00:00:00Z") } },
    profiles: { w1: { displayName: "Bo Byggare" } },
    businesses: { w1: { companyName: "Bo Byggare" } },
    jobs: { j1: { workerId: "w1", status: "completed" }, j2: { workerId: "w1", status: "assigned" }, j3: { ownerId: "w1", status: "completed" } },
    reviews: { a_w1: { workerId: "w1", rating: 5 }, b_w1: { workerId: "w1", rating: 4 } },
  });
  const out = await refreshPublicIdentity(db, "w1");
  assert.equal(out.shortName, "Bo B.");
  const stored = db.raw("publicIdentity", "w1");
  assert.equal(stored.completedJobs, 2);
  assert.equal(stored.ratingAvg, 4.5);
  assert.equal(stored.ratingCount, 2);
  assert.equal(db.raw("profiles", "w1").displayName, "Bo B.");
  assert.equal(db.raw("businesses", "w1").companyName, "Bo B.");
  assert.equal(await publicNameOf(db, "w1"), "Bo B.");
  assert.equal(await fullNameOf(db, "w1"), "Bo Byggare");
});

test("the ID gate: unverified accounts cannot book, pay or add an extra", async () => {
  const db = fakeDb({
    users: { cust: { displayName: "Anna" } },
    offers: { o1: { jobId: "j1", jobOwnerId: "cust", ownerId: "w1", status: "pending", amount: 500 } },
    jobs: { j1: { ownerId: "cust", status: "open" } },
  });
  const stripe = fakeStripe();
  await assert.rejects(preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" }), (e) => e.status === 403 && e.code === "identity_required" && /ID-kontrollen/.test(e.message));
  await assert.rejects(prepareExtraChargePayment({ db, stripe, uid: "cust", jobId: "j1", extraId: "e1" }), (e) => e.code === "identity_required");
  assert.equal(stripe.calls.create.length, 0);
  await assert.rejects(requireVerifiedIdentity(db, "nobody"), (e) => e.status === 403);
  // A forged flag without a live method does not count.
  const forged = fakeDb({ users: { x: { idVerified: true, idMethod: "demo" } } });
  await assert.rejects(requireVerifiedIdentity(forged, "x"), (e) => e.code === "identity_required");
  const ok = fakeDb({ users: { x: VERIFIED } });
  await requireVerifiedIdentity(ok, "x");
});

test("a paid booking exposes both full names to the two parties only (private/parties); the invoice carries full names", async () => {
  const db = fakeDb({
    users: { cust: { ...VERIFIED, verifiedName: "Anna Svensson" }, w1: { ...VERIFIED, verifiedName: "Bo Byggare", orgNumber: "556703-7485" } },
    publicIdentity: { w1: { kind: "company", companyName: "Bo Bygg AB", shortName: "Bo B." } },
  });
  const parties = await writeBookingParties(db, { jobId: "j1", customerId: "cust", workerId: "w1" });
  assert.deepEqual(parties, { customerName: "Anna Svensson", workerName: "Bo Bygg AB" });
  assert.equal(db.raw("jobs/j1/private", "parties").customerName, "Anna Svensson");
  assert.equal(await writeBookingParties(db, { jobId: "", customerId: "cust", workerId: "w1" }), null);
  const invoice = buildInvoice({
    intent: { id: "pi_1", amount: 11000, metadata: { customerId: "cust", workerId: "w1" } },
    job: {},
    buyer: { displayName: "Anna", email: "a@b.se" },
    workerUser: { displayName: "Bo" },
    business: {},
    buyerFullName: "Anna Svensson",
    workerFullName: "Bo Bygg AB",
  });
  assert.equal(invoice.buyerName, "Anna Svensson");
  assert.equal(invoice.worker.name, "Bo Bygg AB");
});

test("push names are the public name, never the legal name", async () => {
  const db = fakeDb({
    users: { cust: { displayName: "Anna Svensson", verifiedName: "Anna Svensson" }, old: { displayName: "Karl Karlsson" } },
    publicIdentity: { cust: { shortName: "Anna S.", publicName: "Anna S." } },
  });
  assert.equal(await displayName(db, "cust"), "Anna S.");
  assert.equal(await displayName(db, "old"), "Karl");
  assert.equal(await displayName(db, "ghost"), "VELIO");
});

test("Stripe Identity writes the verified name, its source and the public card", async () => {
  const db = fakeDb({ users: { u1: { displayName: "Anna", createdAt: new Date("2026-02-01T00:00:00Z") } } });
  const session = {
    id: "vs_1",
    object: "identity.verification_session",
    type: "document",
    status: "verified",
    livemode: false,
    metadata: { velioUid: "u1" },
    options: { document: { require_matching_selfie: true, require_live_capture: true } },
    verified_outputs: { first_name: "Anna", last_name: "Svensson" },
  };
  await saveStripeDocumentIdentity("u1", session, { db, live: false });
  assert.equal(db.raw("users", "u1").verifiedName, "Anna Svensson");
  assert.equal(db.raw("users", "u1").verifiedNameSource, "document");
  assert.equal(db.raw("publicIdentity", "u1").shortName, "Anna S.");
  assert.equal(db.raw("publicIdentity", "u1").verified, true);
  assert.equal(db.raw("publicIdentity", "u1").memberSince, "2026-02-01");
  // Redacted name: the typed first name is kept, flagged as profile-sourced, shown without an initial.
  const db2 = fakeDb({ users: { u2: { displayName: "Maja Lind", firstName: "Maja" } } });
  await saveStripeDocumentIdentity("u2", { ...session, id: "vs_2", metadata: { velioUid: "u2" }, verified_outputs: {} }, { db: db2, live: false });
  assert.equal(db2.raw("users", "u2").verifiedNameSource, "profile");
  assert.equal(db2.raw("publicIdentity", "u2").shortName, "Maja");
});

test("identity/sync: company names only for verified legal entities", async () => {
  const db = fakeDb({ users: { w1: { ...VERIFIED, verifiedName: "Bo Byggare", verifiedNameSource: "document", orgNumber: "556703-7485" }, p1: { ...VERIFIED, verifiedName: "Per Pettersson", orgNumber: "850709-9805" }, n1: { displayName: "Nina" } } });
  const company = await syncIdentityForUser(db, "w1", { companyName: "  Bo   Bygg AB " });
  assert.equal(company.publicName, "Bo Bygg AB");
  assert.equal(company.kind, "company");
  await assert.rejects(syncIdentityForUser(db, "p1", { companyName: "Per AB" }), { status: 400 });
  await assert.rejects(syncIdentityForUser(db, "n1", { companyName: "Nina AB" }), { code: "identity_required" });
  const plain = await syncIdentityForUser(db, "n1", {});
  assert.equal(plain.publicName, "Nina");
  assert.equal(plain.verified, false);
});

test("BankID stays off unless BANKID_ENABLED is set", () => {
  assert.equal(bankidEnabled({}), false);
  assert.equal(bankidEnabled({ BANKID_ENABLED: "false" }), false);
  assert.equal(bankidEnabled({ BANKID_ENABLED: "true" }), true);
  assert.equal(bankidEnabled({ BANKID_ENABLED: "1" }), true);
});
