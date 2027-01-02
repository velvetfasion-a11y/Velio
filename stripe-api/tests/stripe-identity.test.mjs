import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import bankidAction from "../api/identity/bankid/[action].js";
import start from "../api/identity/stripe/_start.js";
import {
  applyStripeIdentityEvent,
  assessVerifiedDocument,
  beginStripeIdentity,
  cancelStripeIdentity,
  clientIdentityStatus,
  completeStripeIdentity,
  saveStripeDocumentIdentity,
  swedishPersonalNumberCheckDigit,
  swedishPersonalNumberOrNull,
  stripeIdentityUnavailableError,
  VERIFICATION_SESSION_EXPAND,
  verificationSessionParams,
} from "../lib/stripe-identity.js";
import { fakeDb } from "./fakes.mjs";

process.env.VELIO_PN_SECRET = "test-only-personal-number-secret-32";
process.env.STRIPE_MODE = "test";
delete process.env.STRIPE_SECRET_KEY;

const NOW = new Date("2026-06-15T12:00:00Z");
const PN_BODY = "900101001";
const PN = `19${PN_BODY}${swedishPersonalNumberCheckDigit(PN_BODY)}`;

function res() {
  return {
    statusCode: 0,
    body: undefined,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
}

function session(extra = {}) {
  return {
    id: "vs_1",
    object: "identity.verification_session",
    status: "verified",
    type: "document",
    livemode: false,
    metadata: { velioUid: "user-1", purpose: "identity" },
    options: { document: { allowed_types: ["driving_license", "id_card", "passport"], require_matching_selfie: true, require_live_capture: true } },
    verified_outputs: { first_name: "Anna", last_name: "Svensson", dob: { year: 1990, month: 1, day: 1 } },
    ...extra,
  };
}

function stripeDouble(sessions = {}) {
  const calls = { create: [], retrieve: [], cancel: [] };
  return {
    calls,
    identity: {
      verificationSessions: {
        async create(params) {
          calls.create.push(params);
          if (!sessions.vs_1) {
            sessions.vs_1 = { id: "vs_1", status: "requires_input", client_secret: "vs_1_secret", ...params };
          }
          return { ...sessions.vs_1, client_secret: sessions.vs_1.client_secret || "vs_1_secret" };
        },
        async retrieve(id, params) {
          calls.retrieve.push({ id, expand: params?.expand || null });
          if (!sessions[id]) throw new Error("missing session");
          return sessions[id];
        },
        async cancel(id) {
          calls.cancel.push(id);
          if (sessions[id]) sessions[id] = { ...sessions[id], status: "canceled" };
          return sessions[id];
        },
      },
    },
  };
}

test("verification session asks for an ID document and a live matching selfie", () => {
  const params = verificationSessionParams("user-1");
  assert.equal(params.type, "document");
  assert.equal(params.metadata.velioUid, "user-1");
  assert.equal(params.metadata.purpose, "identity");
  assert.deepEqual(params.options.document.allowed_types, ["driving_license", "id_card", "passport"]);
  assert.equal(params.options.document.require_matching_selfie, true);
  assert.equal(params.options.document.require_live_capture, true);
  assert.equal(JSON.stringify(params).includes("file"), false);
  assert.throws(() => verificationSessionParams(""), /Kontot saknas/);
});

test("only a checksum-valid Swedish personnummer is kept from a document number", () => {
  assert.equal(swedishPersonalNumberOrNull(PN, NOW), PN);
  assert.equal(swedishPersonalNumberOrNull(`${PN.slice(0, -1)}8`, NOW), null);
  assert.equal(swedishPersonalNumberOrNull("AB1234567", NOW), null);
  assert.equal(swedishPersonalNumberOrNull("", NOW), null);
});

test("a verified document session is accepted for its owner only", () => {
  const ok = assessVerifiedDocument(session(), { uid: "user-1", live: false, now: NOW });
  assert.equal(ok.name, "Anna Svensson");
  assert.equal(ok.ageBand, "adult");
  assert.equal(ok.birth.iso, "1990-01-01");
  assert.equal(ok.personalNumber, null);
  assert.throws(() => assessVerifiedDocument(session(), { uid: "other", live: false, now: NOW }), /inte det här kontot/);
  assert.throws(() => assessVerifiedDocument(session({ livemode: true }), { uid: "user-1", live: false, now: NOW }), /fel Stripe-läge/);
  assert.throws(() => assessVerifiedDocument(session({ type: "id_number" }), { uid: "user-1", live: false, now: NOW }), /inte bara ett nummer/);
  assert.throws(() => assessVerifiedDocument(session({ status: "processing" }), { uid: "user-1", live: false, now: NOW }), /behandlas/);
  assert.throws(() => assessVerifiedDocument(session({ status: "canceled" }), { uid: "user-1", live: false, now: NOW }), /avbröts/);
  assert.throws(() => assessVerifiedDocument(session({ status: "requires_input" }), { uid: "user-1", live: false, now: NOW }), /live-selfie/);
  assert.throws(() => assessVerifiedDocument(session({ last_error: { code: "selfie_face_mismatch" } }), { uid: "user-1", live: false, now: NOW }), /matchade inte/);
});

test("selfie and live capture are required, including when the webhook omits options", () => {
  const noSelfie = session();
  noSelfie.options = { document: { require_matching_selfie: false, require_live_capture: true } };
  assert.throws(() => assessVerifiedDocument(noSelfie, { uid: "user-1", live: false, now: NOW }), /selfie/);
  const noLive = session();
  noLive.options = { document: { require_matching_selfie: true, require_live_capture: false } };
  assert.throws(() => assessVerifiedDocument(noLive, { uid: "user-1", live: false, now: NOW }), /live/);
  const bare = session();
  delete bare.options;
  assert.throws(() => assessVerifiedDocument(bare, { uid: "user-1", live: false, now: NOW }), /selfie/);
  const fromCreate = assessVerifiedDocument(bare, {
    uid: "user-1",
    live: false,
    now: NOW,
    created: { provider: "stripe", sessionId: "vs_1", requireMatchingSelfie: true, requireLiveCapture: true },
  });
  assert.equal(fromCreate.name, "Anna Svensson");
});

test("a verified session keeps the name from verified_outputs", () => {
  const ok = assessVerifiedDocument(session(), { uid: "user-1", live: false, now: NOW });
  assert.equal(ok.name, "Anna Svensson");
});

test("the name falls back to last_verification_report.document", () => {
  const fromReport = session({
    verified_outputs: { dob: { year: 1990, month: 1, day: 1 } },
    last_verification_report: { id: "vr_1", document: { first_name: "Erik", last_name: "Lind" } },
  });
  const ok = assessVerifiedDocument(fromReport, { uid: "user-1", live: false, now: NOW });
  assert.equal(ok.name, "Erik Lind");
  assert.equal(ok.ageBand, "adult");
});

test("a verified session with no Stripe name is still a verification", () => {
  const nameless = session({
    verified_outputs: { dob: { year: 1990, month: 1, day: 1 } },
    last_verification_report: "vr_1",
  });
  const ok = assessVerifiedDocument(nameless, { uid: "user-1", live: false, now: NOW });
  assert.equal(ok.name, "");
  assert.equal(ok.ageBand, "adult");
  const dateless = session({ verified_outputs: { first_name: "Anna", last_name: "Svensson" } });
  const redactedDob = assessVerifiedDocument(dateless, { uid: "user-1", live: false, now: NOW });
  assert.equal(redactedDob.name, "Anna Svensson");
  assert.equal(redactedDob.birth, null);
  assert.equal(redactedDob.ageBand, null);
  const child = assessVerifiedDocument(
    session({ verified_outputs: { first_name: "Bo", last_name: "Berg", dob: { year: 2016, month: 6, day: 1 } } }),
    { uid: "user-1", live: false, now: NOW },
  );
  assert.equal(child.ageBand, "under_18");
});

test("the browser payload never includes the client secret or the document number", () => {
  const body = clientIdentityStatus(session({ client_secret: "vs_1_secret", verified_outputs: { id_number: PN, first_name: "Anna", last_name: "Svensson" } }), {
    status: "verified",
    name: "Anna Svensson",
    ageBand: "adult",
    clientSecret: "vs_1_secret",
  });
  const encoded = JSON.stringify(body);
  assert.equal(encoded.includes("vs_1_secret"), false);
  assert.equal(encoded.includes(PN), false);
  assert.equal(body.name, "Anna Svensson");
  assert.equal(body.provider, "stripe");
});

test("begin stores the session and returns the client secret only to the caller", async () => {
  const db = fakeDb();
  const stripe = stripeDouble();
  const started = await beginStripeIdentity(stripe, db, "user-1");
  assert.equal(started.clientSecret, "vs_1_secret");
  assert.equal(started.sessionId, "vs_1");
  assert.equal(stripe.calls.create[0].options.document.require_live_capture, true);
  assert.equal(stripe.calls.create[0].options.document.require_matching_selfie, true);
  const stored = db.raw("identitySessions", "user-1");
  assert.equal(stored.sessionId, "vs_1");
  assert.equal(stored.requireLiveCapture, true);
  assert.equal(JSON.stringify(stored).includes("vs_1_secret"), false);
  assert.equal(db.raw("users", "user-1").idStatus, "pending");
  assert.equal(db.raw("users", "user-1").idVerified, undefined);
});

test("begin does not clear an identity that is already verified", async () => {
  const db = fakeDb({ users: { "user-1": { idVerified: true, idMethod: "bankid", idStatus: "verified" } } });
  await beginStripeIdentity(stripeDouble(), db, "user-1");
  assert.equal(db.raw("users", "user-1").idVerified, true);
  assert.equal(db.raw("users", "user-1").idMethod, "bankid");
  assert.equal(db.raw("users", "user-1").idStatus, "verified");
  assert.equal(db.raw("users", "user-1").stripeVerificationSessionId, "vs_1");
});

test("begin returns a verified session instead of creating another", async () => {
  const db = fakeDb({
    identitySessions: {
      "user-1": { provider: "stripe", sessionId: "vs_1", uid: "user-1", requireMatchingSelfie: true, requireLiveCapture: true, kept: true },
    },
  });
  const stripe = stripeDouble({ vs_1: session({ client_secret: "vs_1_secret" }) });
  const started = await beginStripeIdentity(stripe, db, "user-1", { live: false, now: NOW });
  assert.equal(stripe.calls.create.length, 0);
  assert.equal(stripe.calls.retrieve.length, 1);
  assert.equal(started.status, "verified");
  assert.equal(started.name, "Anna Svensson");
  assert.equal(started.ageBand, "adult");
  assert.equal(started.clientSecret, undefined);
  assert.equal(JSON.stringify(started).includes("vs_1_secret"), false);
  assert.equal(db.raw("identitySessions", "user-1").kept, true);
  assert.equal(db.raw("identitySessions", "user-1").sessionId, "vs_1");
  assert.equal(db.raw("users", "user-1").idVerified, true);
  assert.equal(db.raw("users", "user-1").idMethod, "stripe_identity");
});

test("begin does not replace a session Stripe is still processing", async () => {
  const db = fakeDb({
    identitySessions: { "user-1": { provider: "stripe", sessionId: "vs_1", uid: "user-1", kept: true } },
    users: { "user-1": { idStatus: "pending" } },
  });
  const stripe = stripeDouble({ vs_1: session({ status: "processing", client_secret: "vs_1_secret", verified_outputs: null }) });
  const started = await beginStripeIdentity(stripe, db, "user-1", { live: false, now: NOW });
  assert.equal(stripe.calls.create.length, 0);
  assert.equal(started.status, "processing");
  assert.equal(started.clientSecret, undefined);
  assert.equal(JSON.stringify(started).includes("vs_1_secret"), false);
  assert.equal(db.raw("identitySessions", "user-1").sessionId, "vs_1");
  assert.equal(db.raw("identitySessions", "user-1").kept, true);
  assert.equal(db.raw("users", "user-1").idStatus, "pending");
});

test("begin replaces a requires_input, canceled, or expired session", async () => {
  for (const status of ["requires_input", "canceled", "expired"]) {
    const db = fakeDb({
      identitySessions: { "user-1": { provider: "stripe", sessionId: "vs_old", uid: "user-1", kept: true } },
    });
    const stripe = stripeDouble({ vs_old: session({ id: "vs_old", status, verified_outputs: null }) });
    const started = await beginStripeIdentity(stripe, db, "user-1", { live: false, now: NOW });
    assert.equal(stripe.calls.create.length, 1, status);
    assert.equal(started.clientSecret, "vs_1_secret", status);
    assert.equal(started.sessionId, "vs_1", status);
    assert.equal(db.raw("identitySessions", "user-1").sessionId, "vs_1", status);
    assert.equal(db.raw("identitySessions", "user-1").kept, undefined, status);
  }
});

test("begin starts over when the stored session cannot be retrieved", async () => {
  const db = fakeDb({
    identitySessions: { "user-1": { provider: "stripe", sessionId: "vs_missing", uid: "user-1" } },
  });
  const stripe = stripeDouble();
  const started = await beginStripeIdentity(stripe, db, "user-1", { live: false, now: NOW });
  assert.equal(stripe.calls.retrieve.length, 3);
  assert.equal(stripe.calls.create.length, 1);
  assert.equal(started.clientSecret, "vs_1_secret");
  assert.equal(db.raw("identitySessions", "user-1").sessionId, "vs_1");
});

test("save marks stripe_identity and encrypts a real personnummer", async () => {
  const db = fakeDb({ businesses: { "user-1": { published: true, idVerified: false } } });
  const verified = session({
    client_secret: "vs_1_secret",
    url: "https://files.stripe.com/secret-image",
    verified_outputs: { first_name: "Anna", last_name: "Svensson", dob: { year: 1990, month: 1, day: 1 }, id_number: PN },
  });
  const saved = await saveStripeDocumentIdentity("user-1", verified, { db, live: false, now: NOW });
  assert.equal(saved.name, "Anna Svensson");
  const user = db.raw("users", "user-1");
  assert.equal(user.idVerified, true);
  assert.equal(user.idMethod, "stripe_identity");
  assert.equal(user.ageBand, "adult");
  assert.equal(user.stripeVerificationSessionId, "vs_1");
  assert.equal(JSON.stringify(user).includes(PN), false);
  assert.equal(JSON.stringify(user).includes("secret-image"), false);
  assert.equal(JSON.stringify(user).includes("vs_1_secret"), false);
  const priv = db.raw("identityPrivate", "user-1");
  assert.equal(priv.method, "stripe_identity");
  assert.equal(priv.personnummerEnc.startsWith("v1."), true);
  assert.equal(priv.personnummerEnc.includes(PN), false);
  assert.equal(JSON.stringify(priv).includes("secret-image"), false);
  assert.equal(db.raw("identityLookup", priv.personnummerHash).uid, "user-1");
  assert.equal(db.raw("businesses", "user-1").idVerified, true);
});

test("a document number that is not a personnummer is not stored", async () => {
  const db = fakeDb();
  await saveStripeDocumentIdentity("user-1", session({
    verified_outputs: { first_name: "Anna", last_name: "Svensson", dob: { year: 1990, month: 1, day: 1 }, id_number: "AB1234567" },
  }), { db, live: false, now: NOW });
  assert.equal(db.raw("users", "user-1").idVerified, true);
  assert.equal(db.raw("identityPrivate", "user-1").personnummerEnc, undefined);
  assert.equal(db.raw("identityLookup", "AB1234567"), undefined);
});

test("the same personnummer cannot verify a second account", async () => {
  const db = fakeDb();
  const withPn = session({
    verified_outputs: { first_name: "Anna", last_name: "Svensson", dob: { year: 1990, month: 1, day: 1 }, id_number: PN },
  });
  await saveStripeDocumentIdentity("user-1", withPn, { db, live: false, now: NOW });
  await assert.rejects(
    saveStripeDocumentIdentity("user-2", session({ ...withPn, id: "vs_2", metadata: { velioUid: "user-2" } }), { db, live: false, now: NOW }),
    /annat VELIO-konto/,
  );
  assert.equal(db.raw("users", "user-2"), undefined);
});

test("saving the same verified session twice does not duplicate the lookup", async () => {
  const db = fakeDb();
  const withPn = session({
    verified_outputs: { first_name: "Anna", last_name: "Svensson", dob: { year: 1990, month: 1, day: 1 }, id_number: PN },
  });
  await saveStripeDocumentIdentity("user-1", withPn, { db, live: false, now: NOW });
  const again = await saveStripeDocumentIdentity("user-1", withPn, { db, live: false, now: NOW });
  assert.equal(again.already, true);
  assert.equal(db.raw("identityLookup", db.raw("identityPrivate", "user-1").personnummerHash).uid, "user-1");
});

test("complete confirms the stored session with Stripe and does not trust a client id", async () => {
  const db = fakeDb();
  const verified = session({ client_secret: "vs_1_secret" });
  const stripe = stripeDouble({ vs_1: verified, vs_other: session({ id: "vs_other", metadata: { velioUid: "attacker" } }) });
  await beginStripeIdentity(stripe, db, "user-1");
  stripe.calls.retrieve.length = 0;
  const done = await completeStripeIdentity(stripe, db, "user-1", { live: false, now: NOW });
  assert.deepEqual(stripe.calls.retrieve, [{ id: "vs_1", expand: ["verified_outputs", "verified_outputs.dob", "last_verification_report"] }]);
  assert.equal(done.status, "verified");
  assert.equal(done.name, "Anna Svensson");
  assert.equal(JSON.stringify(done).includes("vs_1_secret"), false);
  assert.equal(db.raw("users", "user-1").idMethod, "stripe_identity");
});

test("a verified session with redacted dob and no Swedish id number still verifies", async () => {
  const db = fakeDb();
  const redacted = session({
    livemode: true,
    verified_outputs: { first_name: "Anna", last_name: "Svensson", dob: null, id_number: null },
    last_verification_report: {
      id: "vr_1",
      document: { first_name: "Anna", last_name: "Svensson", type: "passport", dob: null, number: null },
    },
  });
  const saved = await saveStripeDocumentIdentity("user-1", redacted, { db, live: true, now: NOW });
  assert.equal(saved.name, "Anna Svensson");
  assert.equal(saved.ageBand, null);
  const user = db.raw("users", "user-1");
  assert.equal(user.idVerified, true);
  assert.equal(user.idMethod, "stripe_identity");
  assert.equal(user.idStatus, "verified");
  assert.equal(user.ageBand, undefined);
  assert.equal(user.verifiedName, "Anna Svensson");
  assert.equal(user.stripeVerificationSessionId, "vs_1");
  const priv = db.raw("identityPrivate", "user-1");
  assert.equal(priv.method, "stripe_identity");
  assert.equal(priv.dob, undefined);
  assert.equal(priv.ageBand, undefined);
  assert.equal(priv.verificationSessionId, "vs_1");
});

test("a verified session with redacted dob derives dob and ageBand from a Swedish id number", async () => {
  const db = fakeDb();
  const fromOutputs = session({
    verified_outputs: { first_name: "Anna", last_name: "Svensson", dob: null, id_number: PN },
    last_verification_report: { id: "vr_1", document: { type: "id_card", dob: null, number: null } },
  });
  const assessed = assessVerifiedDocument(fromOutputs, { uid: "user-1", live: false, now: NOW });
  assert.equal(assessed.personalNumber, PN);
  assert.equal(assessed.birth.iso, "1990-01-01");
  assert.equal(assessed.ageBand, "adult");
  const saved = await saveStripeDocumentIdentity("user-1", fromOutputs, { db, live: false, now: NOW });
  assert.equal(saved.name, "Anna Svensson");
  assert.equal(saved.ageBand, "adult");
  const user = db.raw("users", "user-1");
  assert.equal(user.idVerified, true);
  assert.equal(user.idStatus, "verified");
  assert.equal(user.idMethod, "stripe_identity");
  assert.equal(user.ageBand, "adult");
  const priv = db.raw("identityPrivate", "user-1");
  assert.equal(priv.dob, "1990-01-01");
  assert.equal(priv.ageBand, "adult");
  assert.equal(priv.personnummerEnc.startsWith("v1."), true);

  const fromReport = session({
    id: "vs_report",
    verified_outputs: { first_name: "Erik", last_name: "Lind", dob: null, id_number: null },
    last_verification_report: { id: "vr_2", document: { dob: null, number: PN } },
  });
  const derived = assessVerifiedDocument(fromReport, { uid: "user-1", live: false, now: NOW });
  assert.equal(derived.personalNumber, PN);
  assert.equal(derived.birth.iso, "1990-01-01");
  assert.equal(derived.ageBand, "adult");
  assert.equal(derived.name, "Erik Lind");
});

test("a verified session with no Stripe name uses the Firestore profile name", async () => {
  const db = fakeDb({ users: { "user-1": { displayName: "Maja Holm" } } });
  const nameless = session({
    verified_outputs: { dob: { year: 1990, month: 1, day: 1 } },
    last_verification_report: { id: "vr_1", document: { type: "passport" } },
  });
  const saved = await saveStripeDocumentIdentity("user-1", nameless, { db, live: false, now: NOW });
  assert.equal(saved.name, "Maja Holm");
  const user = db.raw("users", "user-1");
  assert.equal(user.idVerified, true);
  assert.equal(user.idMethod, "stripe_identity");
  assert.equal(user.idStatus, "verified");
  assert.equal(user.verifiedName, "Maja Holm");
  assert.equal(db.raw("identityPrivate", "user-1").verifiedName, "Maja Holm");
});

test("a verified session with no Stripe name and no profile name still verifies", async () => {
  const db = fakeDb();
  const nameless = session({ verified_outputs: { dob: { year: 1990, month: 1, day: 1 } } });
  const saved = await saveStripeDocumentIdentity("user-1", nameless, { db, live: false, now: NOW });
  assert.equal(saved.name, "");
  const user = db.raw("users", "user-1");
  assert.equal(user.idVerified, true);
  assert.equal(user.idStatus, "verified");
  assert.equal(user.verifiedName, undefined);
  assert.equal(db.raw("identityPrivate", "user-1").verifiedName, undefined);
});

test("the profile document supplies the name when the user record has none", async () => {
  const db = fakeDb({ profiles: { "user-1": { displayName: "Nora Ek" } } });
  const saved = await saveStripeDocumentIdentity(
    "user-1",
    session({ verified_outputs: { dob: { year: 1990, month: 1, day: 1 } } }),
    { db, live: false, now: NOW },
  );
  assert.equal(saved.name, "Nora Ek");
  assert.equal(db.raw("users", "user-1").idVerified, true);
  assert.equal(db.raw("users", "user-1").verifiedName, "Nora Ek");
});

test("complete reports processing without marking the account verified", async () => {
  const db = fakeDb();
  const stripe = stripeDouble({ vs_1: session({ status: "processing", verified_outputs: null }) });
  await beginStripeIdentity(stripe, db, "user-1");
  const done = await completeStripeIdentity(stripe, db, "user-1", { live: false, now: NOW });
  assert.equal(done.status, "processing");
  assert.equal(done.message.includes("behandlas"), true);
  assert.equal(db.raw("users", "user-1").idVerified, undefined);
  assert.equal(db.raw("users", "user-1").idStatus, "processing");
});

test("complete stores requires_input and canceled on the user when webhooks are missing", async () => {
  for (const status of ["requires_input", "canceled"]) {
    const db = fakeDb();
    const stripe = stripeDouble({ vs_1: session({ status, verified_outputs: null }) });
    await beginStripeIdentity(stripe, db, "user-1");
    const done = await completeStripeIdentity(stripe, db, "user-1", { live: false, now: NOW });
    assert.equal(done.status, status);
    assert.equal(db.raw("users", "user-1").idStatus, status);
    assert.equal(db.raw("users", "user-1").idVerified, undefined);
  }
});

test("complete does not downgrade an account that is already verified", async () => {
  const db = fakeDb({
    users: { "user-1": { idVerified: true, idMethod: "bankid", idStatus: "verified" } },
    identitySessions: { "user-1": { provider: "stripe", sessionId: "vs_1", uid: "user-1" } },
  });
  const stripe = stripeDouble({ vs_1: session({ status: "processing", verified_outputs: null }) });
  const done = await completeStripeIdentity(stripe, db, "user-1", { live: false, now: NOW });
  assert.equal(done.status, "processing");
  assert.equal(db.raw("users", "user-1").idVerified, true);
  assert.equal(db.raw("users", "user-1").idMethod, "bankid");
  assert.equal(db.raw("users", "user-1").idStatus, "verified");
});

test("cancel leaves an existing BankID verification in place", async () => {
  const db = fakeDb({ users: { "user-1": { idVerified: true, idMethod: "bankid" } } });
  const stripe = stripeDouble();
  await beginStripeIdentity(stripe, db, "user-1");
  const done = await cancelStripeIdentity(stripe, db, "user-1");
  assert.equal(done.status, "canceled");
  assert.equal(db.raw("users", "user-1").idVerified, true);
  assert.equal(db.raw("users", "user-1").idMethod, "bankid");
});

test("cancel marks an unfinished attempt canceled", async () => {
  const db = fakeDb();
  const stripe = stripeDouble();
  await beginStripeIdentity(stripe, db, "user-1");
  await cancelStripeIdentity(stripe, db, "user-1");
  assert.equal(stripe.calls.cancel[0], "vs_1");
  assert.equal(db.raw("users", "user-1").idVerified, false);
  assert.equal(db.raw("users", "user-1").idStatus, "canceled");
});

test("webhook expands verified outputs and the report before saving a thin event", async () => {
  const db = fakeDb();
  const stripe = stripeDouble({
    vs_1: session({
      verified_outputs: { dob: { year: 1990, month: 1, day: 1 } },
      last_verification_report: { id: "vr_1", document: { first_name: "Erik", last_name: "Lind" } },
    }),
  });
  const thin = session({ verified_outputs: null, last_verification_report: "vr_1" });
  const out = await applyStripeIdentityEvent(
    db,
    { type: "identity.verification_session.verified", data: { object: thin } },
    { live: false, now: NOW, stripe },
  );
  assert.equal(out.status, "verified");
  assert.equal(out.name, "Erik Lind");
  assert.deepEqual(stripe.calls.retrieve, [{ id: "vs_1", expand: ["verified_outputs", "verified_outputs.dob", "last_verification_report"] }]);
  assert.equal(db.raw("users", "user-1").verifiedName, "Erik Lind");
  assert.equal(db.raw("users", "user-1").idVerified, true);
});

test("webhook verified writes identity and ignores the wrong livemode", async () => {
  const db = fakeDb();
  const event = { type: "identity.verification_session.verified", data: { object: session() } };
  const ignored = await applyStripeIdentityEvent(db, event, { live: true, now: NOW });
  assert.equal(ignored.ignored, "livemode");
  assert.equal(db.raw("users", "user-1"), undefined);
  const applied = await applyStripeIdentityEvent(db, event, { live: false, now: NOW });
  assert.equal(applied.status, "verified");
  assert.equal(db.raw("users", "user-1").idMethod, "stripe_identity");
});

test("webhook without a velio account is ignored", async () => {
  const db = fakeDb();
  const event = { type: "identity.verification_session.verified", data: { object: session({ metadata: {} }) } };
  const out = await applyStripeIdentityEvent(db, event, { live: false, now: NOW });
  assert.equal(out.reason, "no_uid");
  assert.equal(out.handled, false);
});

test("webhook does not verify a session that skipped the selfie", async () => {
  const db = fakeDb();
  const weak = session();
  weak.options = { document: { require_matching_selfie: false, require_live_capture: false } };
  const out = await applyStripeIdentityEvent(db, { type: "identity.verification_session.verified", data: { object: weak } }, { live: false, now: NOW });
  assert.equal(out.applied, false);
  assert.equal(out.status, "selfie_required");
  assert.equal(db.raw("users", "user-1").idVerified, false);
});

test("webhook uses the creation record when Stripe omits options", async () => {
  const db = fakeDb();
  const stripe = stripeDouble();
  await beginStripeIdentity(stripe, db, "user-1");
  const bare = session();
  delete bare.options;
  const out = await applyStripeIdentityEvent(db, { type: "identity.verification_session.verified", data: { object: bare } }, { live: false, now: NOW });
  assert.equal(out.status, "verified");
  assert.equal(db.raw("users", "user-1").idVerified, true);
});

test("a later canceled session does not remove a verified identity", async () => {
  const db = fakeDb({ users: { "user-1": { idVerified: true, idMethod: "bankid", stripeVerificationSessionId: "vs_1" } } });
  const out = await applyStripeIdentityEvent(db, {
    type: "identity.verification_session.canceled",
    data: { object: session({ status: "canceled" }) },
  }, { live: false, now: NOW });
  assert.equal(out.ignored, "already_verified");
  assert.equal(db.raw("users", "user-1").idMethod, "bankid");
  assert.equal(db.raw("users", "user-1").idVerified, true);
});

test("an older session cannot cancel a newer attempt", async () => {
  const db = fakeDb({ users: { "user-1": { idVerified: false, stripeVerificationSessionId: "vs_new", idStatus: "pending" } } });
  const out = await applyStripeIdentityEvent(db, {
    type: "identity.verification_session.canceled",
    data: { object: session({ id: "vs_old", status: "canceled" }) },
  }, { live: false, now: NOW });
  assert.equal(out.ignored, "stale_session");
  assert.equal(db.raw("users", "user-1").idStatus, "pending");
});

test("requires_input is stored for the open session", async () => {
  const db = fakeDb({ users: { "user-1": { stripeVerificationSessionId: "vs_1", idStatus: "pending" } } });
  const out = await applyStripeIdentityEvent(db, {
    type: "identity.verification_session.requires_input",
    data: { object: session({ status: "requires_input", last_error: { code: "document_expired" } }) },
  }, { live: false, now: NOW });
  assert.equal(out.status, "requires_input");
  assert.equal(db.raw("users", "user-1").idVerified, false);
  assert.equal(db.raw("users", "user-1").idStatus, "requires_input");
});

test("a personnummer already on another account is a permanent webhook result", async () => {
  const db = fakeDb();
  const withPn = session({
    verified_outputs: { first_name: "Anna", last_name: "Svensson", dob: { year: 1990, month: 1, day: 1 }, id_number: PN },
  });
  await saveStripeDocumentIdentity("user-1", withPn, { db, live: false, now: NOW });
  const out = await applyStripeIdentityEvent(db, {
    type: "identity.verification_session.verified",
    data: { object: session({ ...withPn, id: "vs_2", metadata: { velioUid: "user-2" } }) },
  }, { live: false, now: NOW });
  assert.equal(out.status, "identity_in_use");
  assert.equal(out.applied, false);
  assert.equal(db.raw("users", "user-2").idVerified, false);
  assert.equal(db.raw("users", "user-2").idStatus, "identity_in_use");
});

test("unrelated webhook types are ignored", async () => {
  const out = await applyStripeIdentityEvent(fakeDb(), { type: "payment_intent.succeeded", data: { object: { id: "pi_1" } } }, { live: false });
  assert.equal(out.handled, false);
});

test("an account that is not set up for Identity becomes a Swedish stripe_identity_unavailable error", () => {
  const mapped = stripeIdentityUnavailableError(new Error("Your account is not set up to use Identity"));
  assert.ok(mapped);
  assert.equal(mapped.code, "stripe_identity_unavailable");
  assert.equal(mapped.status, 503);
  assert.match(mapped.message, /inte aktiverad/);
  assert.equal(/Identity/.test(mapped.message), false);
  const coded = Object.assign(new Error("nope"), { code: "stripe_identity_unavailable" });
  assert.equal(stripeIdentityUnavailableError(coded)?.code, "stripe_identity_unavailable");
  const raw = { raw: { message: "Your account is not set up to use Identity. Visit the dashboard." } };
  assert.equal(stripeIdentityUnavailableError(raw)?.code, "stripe_identity_unavailable");
  assert.equal(stripeIdentityUnavailableError(new Error("något annat")), null);
});

test("stripe identity start without a Firebase token is 401", async () => {
  const out = res();
  await start({ method: "POST", headers: {} }, out);
  assert.equal(out.statusCode, 401);
  assert.match(out.body.error, /Logga in/);
});

test("stripe identity start answers CORS preflight and rejects GET", async () => {
  const preflight = res();
  await start({ method: "OPTIONS", headers: { origin: "https://velio.nu" } }, preflight);
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers["Access-Control-Allow-Origin"], "https://velio.nu");
  const get = res();
  await start({ method: "GET", headers: {} }, get);
  assert.equal(get.statusCode, 405);
});

test("stripe identity is handled by the existing bankid function", async () => {
  const missing = res();
  await bankidAction({ method: "POST", query: { action: "stripe-start" }, headers: {} }, missing);
  assert.equal(missing.statusCode, 401);
  const complete = res();
  await bankidAction({ method: "POST", query: { action: "stripe-complete" }, headers: {} }, complete);
  assert.equal(complete.statusCode, 401);
  const cancel = res();
  await bankidAction({ method: "POST", query: { action: "stripe-cancel" }, headers: {} }, cancel);
  assert.equal(cancel.statusCode, 401);
  const unknown = res();
  await bankidAction({ method: "POST", query: { action: "stripe-nope" }, headers: {} }, unknown);
  assert.equal(unknown.statusCode, 404);
});

test("GET stripe-status reports whether a Stripe secret is set", async () => {
  const prev = process.env.STRIPE_SECRET_KEY;
  const prevLive = process.env.STRIPE_SECRET_KEY_LIVE;
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY_LIVE;
  const empty = res();
  await bankidAction({ method: "GET", query: { action: "stripe-status" }, headers: {} }, empty);
  assert.deepEqual(empty.body, { configured: false, provider: "stripe_identity" });
  process.env.STRIPE_SECRET_KEY = "sk_test_example";
  const testKey = res();
  await bankidAction({ method: "GET", query: { action: "stripe-status" }, headers: {} }, testKey);
  assert.deepEqual(testKey.body, { configured: true, provider: "stripe_identity" });
  delete process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_example";
  const liveKey = res();
  await bankidAction({ method: "GET", query: { action: "stripe-status" }, headers: {} }, liveKey);
  assert.deepEqual(liveKey.body, { configured: true, provider: "stripe_identity" });
  const post = res();
  await bankidAction({ method: "POST", query: { action: "stripe-status" }, headers: {} }, post);
  assert.equal(post.statusCode, 405);
  if (prev === undefined) delete process.env.STRIPE_SECRET_KEY;
  else process.env.STRIPE_SECRET_KEY = prev;
  if (prevLive === undefined) delete process.env.STRIPE_SECRET_KEY_LIVE;
  else process.env.STRIPE_SECRET_KEY_LIVE = prevLive;
});

async function publicApiFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await publicApiFiles(full)));
    else if (entry.name.endsWith(".js") && !entry.name.startsWith("_")) files.push(full);
  }
  return files;
}

test("stripe-api stays within the Vercel Hobby limit of 12 functions", async () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../api");
  const files = await publicApiFiles(root);
  assert.ok(files.length <= 12, `expected <= 12 functions, got ${files.length}:\n${files.join("\n")}`);
  assert.equal(files.some((file) => file.includes(`${path.sep}identity${path.sep}stripe${path.sep}`)), false);
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(
    config.rewrites.find((item) => item.source === "/api/identity/stripe/:action"),
    { source: "/api/identity/stripe/:action", destination: "/api/identity/bankid/stripe-:action" },
  );
});
