import assert from "node:assert/strict";
import test from "node:test";
import { fakeDb } from "./fakes.mjs";
import {
  buildPublicIdentity,
  displayFirstName,
  givenNamesOf,
  refreshPublicIdentity,
  shortNameFromVerified,
  syncIdentityForUser,
} from "../lib/public-identity.js";
import { saveStripeDocumentIdentity } from "../lib/stripe-identity.js";

const VERIFIED = { idVerified: true, idMethod: "stripe_identity", verifiedNameSource: "document" };

// Real shape from Stripe Identity (verified_outputs.first_name holds every given name).
const JULIA = "OSAUWENSE JULIA RUPERTSSON";
const OTHER = "AKE SUNE LENNART RUPERTSSON";

test("given names: all words but the last name, first given name by default", () => {
  assert.deepEqual(givenNamesOf(JULIA), ["Osauwense", "Julia"]);
  assert.deepEqual(givenNamesOf(OTHER), ["Ake", "Sune", "Lennart"]);
  assert.deepEqual(givenNamesOf("Anna"), ["Anna"]);
  assert.equal(displayFirstName(JULIA), "Osauwense");
  assert.equal(displayFirstName(OTHER, ""), "Ake");
  assert.equal(shortNameFromVerified(JULIA), "Osauwense R.");
});

test("chosen given name: only a name from the document counts", () => {
  assert.equal(shortNameFromVerified(JULIA, "Julia"), "Julia R.");
  assert.equal(shortNameFromVerified(JULIA, "JULIA"), "Julia R.");
  assert.equal(shortNameFromVerified(OTHER, "sune"), "Sune R.");
  assert.equal(shortNameFromVerified(OTHER, "Lennart"), "Lennart R.");
  assert.equal(shortNameFromVerified(JULIA, "Rupertsson"), "Osauwense R.", "the last name is not a given name");
  assert.equal(shortNameFromVerified(JULIA, "Admin"), "Osauwense R.", "an arbitrary name is ignored");
  assert.equal(shortNameFromVerified("AKE SUNE LENNART RUPERTSSON", "Åke"), "Ake R.", "accents ignored when matching");
  const card = buildPublicIdentity({ uid: "u", user: { ...VERIFIED, verifiedName: JULIA, preferredFirstName: "Julia" } });
  assert.equal(card.shortName, "Julia R.");
});

test("identity/sync: the person picks a given name; stored privately and used everywhere", async () => {
  const db = fakeDb({
    users: { j: { ...VERIFIED, verifiedName: JULIA, firstName: "OSAUWENSE", displayName: "OSAUWENSE" } },
    profiles: { j: { uid: "j", displayName: "Osauwense R." } },
  });
  const picked = await syncIdentityForUser(db, "j", { preferredFirstName: "julia" });
  assert.equal(picked.shortName, "Julia R.");
  assert.equal(picked.publicName, "Julia R.");
  assert.deepEqual(picked.givenNames, ["Osauwense", "Julia"]);
  assert.equal(picked.firstName, "Julia");
  assert.equal(db.raw("identityPrivate", "j").preferredFirstName, "Julia");
  assert.equal(db.raw("users", "j").firstName, "Julia");
  assert.equal(db.raw("users", "j").displayName, "Julia");
  assert.equal(db.raw("profiles", "j").displayName, "Julia R.");
  await assert.rejects(syncIdentityForUser(db, "j", { preferredFirstName: "Kungen" }), { status: 400 });
  assert.equal(db.raw("publicIdentity", "j").shortName, "Julia R.");
  // A later refresh keeps the choice.
  await refreshPublicIdentity(db, "j");
  assert.equal(db.raw("publicIdentity", "j").shortName, "Julia R.");
  // Switching back to the first given name.
  const back = await syncIdentityForUser(db, "j", { preferredFirstName: "Osauwense" });
  assert.equal(back.shortName, "Osauwense R.");
});

test("identity/sync: unverified accounts cannot choose a verified given name", async () => {
  const db = fakeDb({ users: { n: { displayName: "Nina" } } });
  await assert.rejects(syncIdentityForUser(db, "n", { preferredFirstName: "Nina" }), { code: "identity_required" });
});

test("Stripe Identity: a first name given earlier that is one of the given names stays the shown name", async () => {
  const session = {
    id: "vs_j",
    object: "identity.verification_session",
    type: "document",
    status: "verified",
    livemode: false,
    metadata: { velioUid: "j" },
    options: { document: { require_matching_selfie: true, require_live_capture: true } },
    verified_outputs: { first_name: "OSAUWENSE JULIA", last_name: "RUPERTSSON" },
  };
  const db = fakeDb({ users: { j: { firstName: "Julia", displayName: "Julia" } } });
  await saveStripeDocumentIdentity("j", session, { db, live: false });
  assert.equal(db.raw("users", "j").verifiedName, JULIA);
  assert.equal(db.raw("identityPrivate", "j").preferredFirstName, "Julia");
  assert.equal(db.raw("publicIdentity", "j").shortName, "Julia R.");
  assert.equal(db.raw("users", "j").displayName, "Julia");

  // A name that is not on the document is not used: the first given name is shown, also in the greeting.
  const db2 = fakeDb({ users: { k: { firstName: "Knatte", displayName: "Knatte" } } });
  await saveStripeDocumentIdentity("k", { ...session, id: "vs_k", metadata: { velioUid: "k" }, verified_outputs: { first_name: "AKE SUNE LENNART", last_name: "RUPERTSSON" } }, { db: db2, live: false });
  assert.equal(db2.raw("identityPrivate", "k")?.preferredFirstName, undefined);
  assert.equal(db2.raw("publicIdentity", "k").shortName, "Ake R.");
  assert.equal(db2.raw("users", "k").displayName, "Ake");
});
