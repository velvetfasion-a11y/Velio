import { FieldValue } from "firebase-admin/firestore";
import { matchGivenName, safeRefresh } from "./public-identity.js";
import {
  ageBandFor,
  birthDateFromPersonalNumber,
  encryptPersonalNumber,
  normalizePersonalNumber,
  personalNumberLookupHash,
  piiConfigured,
  personalNumberSecret,
} from "./personal-number.js";

/** ID document plus a live matching selfie. Not an id_number-only check, and not a photo upload. */
export const DOCUMENT_TYPES = ["driving_license", "id_card", "passport"];

const NOT_READY = "ID-kontroll aktiveras när Stripe-nyckeln är inlagd.";

/** Secret-key fields. verified_outputs holds the name; the report is the fallback when it is redacted. */
export const VERIFICATION_SESSION_EXPAND = ["verified_outputs", "last_verification_report"];
const SENSITIVE_DOB_EXPAND = ["verified_outputs", "verified_outputs.dob", "last_verification_report"];

const REASONS = {
  consent_declined: "Du avbröt ID-kontrollen.",
  device_not_supported: "Den här enheten kan inte ta en live-selfie. Prova en telefon.",
  selfie_document_missing_photo: "ID-handlingen saknar ett foto som kan jämföras med selfien.",
  selfie_face_mismatch: "Selfien matchade inte fotot på ID-handlingen.",
  selfie_manipulated: "Selfien kunde inte användas. Ta en ny bild i kameran.",
  selfie_unverified_other: "Selfien kunde inte verifieras. Försök igen.",
  document_expired: "ID-handlingen har gått ut.",
  document_type_not_supported: "Använd pass, körkort eller nationellt ID-kort.",
  document_unverified_other: "ID-handlingen kunde inte läsas. Försök igen i bra ljus.",
};

function fail(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.permanent = true;
  return error;
}

export function verificationSessionParams(uid) {
  const owner = String(uid || "").trim();
  if (!owner) throw fail(400, "missing_uid", "Kontot saknas. Logga in igen.");
  return {
    type: "document",
    metadata: { velioUid: owner, purpose: "identity" },
    options: {
      document: {
        allowed_types: [...DOCUMENT_TYPES],
        require_matching_selfie: true,
        require_live_capture: true,
      },
    },
  };
}

/** Luhn check digit for the first 9 digits of a 10-digit personnummer (YYMMDDNNN). */
export function swedishPersonalNumberCheckDigit(nine) {
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    let digit = Number(nine[i]) * (i % 2 === 0 ? 2 : 1);
    if (digit > 9) digit -= 9;
    sum += digit;
  }
  return (10 - (sum % 10)) % 10;
}

/** A Swedish personnummer / samordningsnummer, or null. Other document numbers are ignored. */
export function swedishPersonalNumberOrNull(value, now = new Date()) {
  const pn = normalizePersonalNumber(value, now);
  if (!pn || !birthDateFromPersonalNumber(pn)) return null;
  const ten = pn.slice(2);
  if (Number(ten[9]) !== swedishPersonalNumberCheckDigit(ten.slice(0, 9))) return null;
  return pn;
}

function joinedName(first, last) {
  return [first, last].map((part) => String(part || "").trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 80);
}

function usableName(value) {
  const name = String(value || "").replace(/\s+/g, " ").trim().slice(0, 80);
  return name.length >= 2 ? name : "";
}

function reportDocument(session) {
  const report = session?.last_verification_report;
  if (!report || typeof report !== "object") return null;
  const doc = report.document;
  return doc && typeof doc === "object" ? doc : null;
}

function verifiedName(session) {
  const out = session?.verified_outputs || {};
  const fromOutputs = usableName(joinedName(out.first_name, out.last_name));
  if (fromOutputs) return fromOutputs;
  const doc = reportDocument(session);
  return usableName(joinedName(doc?.first_name, doc?.last_name));
}

function readDob(dob) {
  const year = Number(dob?.year);
  const month = Number(dob?.month);
  const day = Number(dob?.day);
  if (!year || !month || !day) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { year, month, day, iso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
}

function dobFromSession(session) {
  return readDob(session?.verified_outputs?.dob) || readDob(reportDocument(session)?.dob);
}

/** Read sensitive identity results with the restricted key when one is configured. */
async function identityReadClient(stripe) {
  const key = String(process.env.STRIPE_IDENTITY_RESTRICTED_KEY || "").trim();
  if (!key) return stripe;
  try {
    const { stripeIsLive } = await import("./stripe.js");
    const live = stripeIsLive();
    if ((live && !key.startsWith("rk_live_")) || (!live && !key.startsWith("rk_test_"))) return stripe;
    const { default: Stripe } = await import("stripe");
    return new Stripe(key, { apiVersion: "2024-12-18.acacia" });
  } catch {
    return stripe;
  }
}

/** Retrieve verified results, falling back only to the restricted-permission-free representation. */
export async function retrieveIdentitySession(stripe, sessionId, { attempts = 3, delayMs = 250 } = {}) {
  const client = await identityReadClient(stripe);
  let session = null;
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      try {
        session = await client.identity.verificationSessions.retrieve(sessionId, { expand: SENSITIVE_DOB_EXPAND });
      } catch (error) {
        const status = Number(error?.statusCode || error?.status || error?.raw?.statusCode || 0);
        // Stripe only exposes date of birth to restricted keys with Identity sensitive-data access.
        if (status === 403 || status === 400) {
          session = await stripe.identity.verificationSessions.retrieve(sessionId, { expand: VERIFICATION_SESSION_EXPAND });
        } else {
          throw error;
        }
      }
      if (session?.status !== "verified" || sessionBirth(session)) return session;

      let report = session.last_verification_report;
      const reportClient = client.identity?.verificationReports ? client : stripe;
      if (typeof report === "string" && reportClient.identity?.verificationReports?.retrieve) {
        try {
          report = await reportClient.identity.verificationReports.retrieve(report);
          session = { ...session, last_verification_report: report };
        } catch {
          /* The next retrieval attempt may succeed. */
        }
      }
      if (sessionBirth(session)) return session;
    } catch (error) {
      lastError = error;
      if (session && String(error?.statusCode || "") === "403") break;
    }
    if (attempt + 1 < attempts && delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
  }
  if (session) return session;
  throw lastError || fail(502, "stripe_identity_read_failed", "Vi kunde inte hämta ID-kontrollen just nu. Försök igen.");
}

function sessionBirth(session) {
  return dobFromSession(session) || birthRecordFromPersonalNumber(
    swedishPersonalNumberOrNull(session?.verified_outputs?.id_number || reportDocument(session)?.number),
  );
}

/** Fill in a missing verified birth date without changing the user's identity verification. */
export async function refreshVerifiedDob(stripe, db, uid, { live, now = new Date(), attempts = 3, delayMs = 250 } = {}) {
  const userRef = db.collection("users").doc(uid);
  const privateRef = db.collection("identityPrivate").doc(uid);
  const [userSnap, privateSnap, createdSnap] = await Promise.all([
    userRef.get(), privateRef.get(), db.collection("identitySessions").doc(uid).get(),
  ]);
  const user = userSnap.exists ? userSnap.data() || {} : {};
  const priv = privateSnap.exists ? privateSnap.data() || {} : {};
  if (user.idVerified !== true) return { ok: false, reason: "not_verified" };

  const existing = parseStoredDob(priv.dob) || (!priv.dobDeclared ? parseStoredDob(user.dob) : null);
  if (existing) {
    const ageBand = ageBandFor(existing, now);
    await db.runTransaction(async (tx) => {
      const current = await tx.get(userRef);
      if (!current.exists || current.data()?.idVerified !== true) return;
      tx.set(privateRef, { uid, dob: existing.iso }, { merge: true });
      tx.set(userRef, { dob: FieldValue.delete(), ageBand, adultVerified: ageBand === "adult" }, { merge: true });
    });
    return { ok: true, ageBand, source: "stored" };
  }

  if (!stripe) return { ok: false, reason: "stripe_unavailable" };
  const sessionId = priv.verificationSessionId || user.stripeVerificationSessionId || createdSnap.data()?.sessionId;
  if (!sessionId) return { ok: false, reason: "missing_session" };

  let session;
  try {
    session = await retrieveIdentitySession(stripe, sessionId, { attempts, delayMs });
  } catch {
    return { ok: false, reason: "stripe_read_failed" };
  }
  if (
    !session || session.id !== sessionId || session.status !== "verified" ||
    String(session.metadata?.velioUid || "") !== String(uid) ||
    (typeof session.livemode === "boolean" && typeof live === "boolean" && session.livemode !== live)
  ) return { ok: false, reason: "invalid_session" };

  const birth = sessionBirth(session);
  const ageBand = birth ? ageBandFor(birth, now) : null;
  if (!birth || !ageBand) return { ok: false, reason: "dob_unavailable" };

  let saved = false;
  await db.runTransaction(async (tx) => {
    const current = await tx.get(userRef);
    if (!current.exists) return;
    const data = current.data() || {};
    if (data.idVerified !== true) return;
    if (data.stripeVerificationSessionId && data.stripeVerificationSessionId !== sessionId) return;
    tx.set(privateRef, { uid, dob: birth.iso, ageBand, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(userRef, { dob: FieldValue.delete(), ageBand, adultVerified: ageBand === "adult", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    saved = true;
  });
  return saved ? { ok: true, ageBand, source: "stripe" } : { ok: false, reason: "account_changed" };
}

function parseStoredDob(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  return m ? readDob({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }) : null;
}

/** birthDateFromPersonalNumber returns { year, month, day, iso }, or a Date in older shapes. */
function birthRecordFromPersonalNumber(personalNumber) {
  if (!personalNumber) return null;
  const fromNumber = birthDateFromPersonalNumber(personalNumber);
  if (!fromNumber) return null;
  if (fromNumber instanceof Date) {
    if (Number.isNaN(fromNumber.getTime())) return null;
    return readDob({
      year: fromNumber.getUTCFullYear(),
      month: fromNumber.getUTCMonth() + 1,
      day: fromNumber.getUTCDate(),
    });
  }
  return readDob(fromNumber);
}

function profileName(data) {
  if (!data || typeof data !== "object") return "";
  return usableName(data.firstName || data.displayName || data.name);
}

async function fallbackProfileName(db, uid, userData) {
  const fromUser = profileName(userData);
  if (fromUser) return fromUser;
  const profile = await db.collection("profiles").doc(uid).get();
  return profileName(profile.exists ? profile.data() : null);
}

function documentRules(session, created) {
  const doc = session?.options?.document;
  if (doc && typeof doc === "object") {
    return {
      selfie: doc.require_matching_selfie === true,
      live: doc.require_live_capture === true,
    };
  }
  if (
    created
    && created.provider === "stripe"
    && created.sessionId === session?.id
    && created.requireMatchingSelfie === true
    && created.requireLiveCapture === true
  ) {
    return { selfie: true, live: true };
  }
  return { selfie: false, live: false };
}

/**
 * Accept only a document session we can tie to this account, with a matching live selfie.
 * Returns the fields we are willing to store. Never returns the raw id number or document images.
 */
export function assessVerifiedDocument(session, { uid, live, created = null, now = new Date() } = {}) {
  const owner = String(uid || "").trim();
  if (!session || !session.id || (session.object && session.object !== "identity.verification_session")) {
    throw fail(400, "invalid_session", "ID-kontrollen kunde inte läsas.");
  }
  if (String(session.metadata?.velioUid || "") !== owner) {
    throw fail(403, "wrong_account", "ID-kontrollen gäller inte det här kontot.");
  }
  if (typeof session.livemode === "boolean" && typeof live === "boolean" && session.livemode !== live) {
    throw fail(409, "livemode", "ID-kontrollen gjordes i fel Stripe-läge.");
  }
  if (session.type !== "document") {
    throw fail(400, "wrong_type", "ID-kontrollen måste vara en ID-handling, inte bara ett nummer.");
  }
  if (session.status !== "verified") {
    throw fail(409, "not_verified", statusMessage(session));
  }
  if (session.last_error) {
    throw fail(409, "not_verified", statusMessage(session));
  }
  const rules = documentRules(session, created);
  if (!rules.selfie) throw fail(400, "selfie_required", "ID-kontrollen måste innehålla en selfie som matchar ID-handlingen.");
  if (!rules.live) throw fail(400, "live_capture_required", "Selfien måste tas live i kameran.");
  // A verified session can omit the name when Stripe redacts outputs or OCR finds none.
  // saveStripeDocumentIdentity then uses the profile name, or stores no name.
  const name = verifiedName(session);
  // Live Stripe Identity redacts dob the same way it redacts the name. A Swedish
  // personnummer still yields a birth date. When both are redacted, the verified
  // document plus matching live selfie is enough — do not reject the session.
  const personalNumber = swedishPersonalNumberOrNull(
    session.verified_outputs?.id_number || reportDocument(session)?.number,
    now,
  );
  const birth = dobFromSession(session) || birthRecordFromPersonalNumber(personalNumber);
  const ageBand = birth ? ageBandFor(birth, now) : null;
  return { name, birth: birth || null, ageBand, personalNumber, sessionId: String(session.id || "") };
}

export function statusMessage(session) {
  const code = session?.last_error?.code;
  if (code && REASONS[code]) return REASONS[code];
  if (session?.status === "processing") return "ID-kontrollen behandlas.";
  if (session?.status === "canceled") return "ID-kontrollen avbröts.";
  if (session?.status === "requires_input") return "Ta en ny bild av ID-handlingen och en live-selfie.";
  if (session?.status === "verified") return "";
  return "ID-kontrollen är inte klar.";
}

/** What the browser may see. No client secret, no id number, no document image. */
export function clientIdentityStatus(session, extra = {}) {
  const status = session?.status || extra.status || "";
  const body = {
    configured: true,
    provider: "stripe",
    status,
    ...extra,
  };
  if (status === "verified") {
    if (extra.name) body.name = String(extra.name).slice(0, 80);
    if (extra.ageBand) body.ageBand = extra.ageBand;
    else delete body.ageBand;
  } else {
    body.message = extra.message || statusMessage(session);
  }
  delete body.clientSecret;
  delete body.client_secret;
  return body;
}

export async function readStripeCreation(db, uid, sessionId) {
  const snap = await db.collection("identitySessions").doc(uid).get();
  const data = snap.exists ? snap.data() : null;
  if (!data || data.provider !== "stripe") return null;
  if (sessionId && data.sessionId !== sessionId) return null;
  return data;
}

export async function beginStripeIdentity(stripe, db, uid, { live, now = new Date() } = {}) {
  const created = await readStripeCreation(db, uid);
  if (created?.sessionId) {
    let existing = null;
    try {
      existing = await retrieveIdentitySession(stripe, created.sessionId);
    } catch {
      existing = null;
    }
    // A verified or in-progress check must not be replaced by a new session.
    if (existing?.status === "verified") {
      const saved = await saveStripeDocumentIdentity(uid, existing, { db, live, created, now });
      return clientIdentityStatus(existing, { status: "verified", name: saved.name, ageBand: saved.ageBand });
    }
    if (existing?.status === "processing") return clientIdentityStatus(existing);
  }

  const params = verificationSessionParams(uid);
  const session = await stripe.identity.verificationSessions.create(params);
  if (!session?.id || !session.client_secret) {
    throw fail(502, "stripe_start_failed", "Stripe kunde inte starta ID-kontrollen.");
  }
  if (session.metadata?.velioUid && session.metadata.velioUid !== uid) {
    throw fail(502, "stripe_start_failed", "Stripe kunde inte starta ID-kontrollen.");
  }
  await db.collection("identitySessions").doc(uid).set({
    provider: "stripe",
    mode: "verify",
    uid,
    sessionId: session.id,
    requireMatchingSelfie: true,
    requireLiveCapture: true,
    createdAt: FieldValue.serverTimestamp(),
  });
  const userRef = db.collection("users").doc(uid);
  const existing = await userRef.get();
  const patch = {
    stripeVerificationSessionId: session.id,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (existing.data()?.idVerified !== true) patch.idStatus = "pending";
  await userRef.set(patch, { merge: true });
  return { configured: true, provider: "stripe", sessionId: session.id, clientSecret: session.client_secret };
}

async function writeVerifiedDocument(db, uid, session, assessed) {
  const userRef = db.collection("users").doc(uid);
  const privateRef = db.collection("identityPrivate").doc(uid);
  const businessRef = db.collection("businesses").doc(uid);
  const secret = assessed.personalNumber && piiConfigured() ? personalNumberSecret() : "";
  const lookupHash = secret ? personalNumberLookupHash(assessed.personalNumber, secret) : "";
  const lookupRef = lookupHash ? db.collection("identityLookup").doc(lookupHash) : null;
  await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const privateSnap = await tx.get(privateRef);
    const lookupSnap = lookupRef ? await tx.get(lookupRef) : null;
    // Several given names: if the first name the person gave earlier ("Julia") is one of them, keep showing that one.
    const before = userSnap.exists ? userSnap.data() : {};
    const chosenBefore = privateSnap.exists ? privateSnap.data()?.preferredFirstName : "";
    const callingName = !chosenBefore && assessed.nameFromDocument && assessed.name ? matchGivenName(assessed.name, before.firstName || before.displayName) : "";
    const businessSnap = await tx.get(businessRef);
    const otherUid = lookupSnap?.exists ? lookupSnap.data()?.uid : null;
    if (otherUid && otherUid !== uid) {
      throw fail(409, "identity_in_use", "Den här identiteten är redan kopplad till ett annat VELIO-konto.");
    }
    const profileRef = db.collection("profiles").doc(uid);
    const profileSnap = assessed.ageBand === "under_18" ? await tx.get(profileRef) : null;
    const privatePatch = {
      uid,
      method: "stripe_identity",
      provider: "stripe",
      verificationSessionId: assessed.sessionId,
      ...(assessed.birth?.iso ? { dob: assessed.birth.iso } : {}),
      ...(assessed.ageBand ? { ageBand: assessed.ageBand } : {}),
      ...(assessed.name ? { verifiedName: assessed.name } : {}),
      ...(callingName ? { preferredFirstName: callingName } : {}),
      verifiedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (secret) {
      privatePatch.personnummerEnc = encryptPersonalNumber(assessed.personalNumber, secret);
      privatePatch.personnummerHash = lookupHash;
    }
    tx.set(privateRef, privatePatch, { merge: true });
    if (lookupRef && !lookupSnap?.exists) tx.set(lookupRef, { uid, createdAt: FieldValue.serverTimestamp() });
    if (profileSnap?.exists) tx.set(profileRef, { published: false }, { merge: true });
    if (assessed.ageBand === "under_18") {
      if (businessSnap.exists) tx.set(businessRef, { idVerified: true, published: false }, { merge: true });
    } else if (businessSnap.exists) tx.set(businessRef, { idVerified: true }, { merge: true });
    tx.set(
      userRef,
      {
        ...(userSnap.exists ? {} : { uid, accountType: "private", createdAt: FieldValue.serverTimestamp() }),
        idVerified: true,
        idMethod: "stripe_identity",
        idStatus: "verified",
        ...(assessed.name ? { verifiedName: assessed.name, verifiedNameSource: assessed.nameFromDocument ? "document" : "profile" } : {}),
        ...(assessed.birth?.iso ? { dob: FieldValue.delete() } : {}),
        ...(assessed.ageBand ? { ageBand: assessed.ageBand, adultVerified: assessed.ageBand === "adult" } : {}),
        stripeVerificationSessionId: assessed.sessionId,
        idVerifiedAt: FieldValue.serverTimestamp(),
        nationalId: FieldValue.delete(),
        personnummerHash: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  });
  await safeRefresh(db, uid);
  return { name: assessed.name, ageBand: assessed.ageBand || null };
}

export async function saveStripeDocumentIdentity(uid, session, { db, live, created = null, now = new Date() } = {}) {
  const assessed = assessVerifiedDocument(session, { uid, live, created, now });
  const userSnap = await db.collection("users").doc(uid).get();
  const current = userSnap.exists ? userSnap.data() : {};
  // Only a name read from the ID document counts as the verified legal name. A profile name is kept as the first name only.
  assessed.nameFromDocument = Boolean(assessed.name);
  if (!assessed.name) assessed.name = await fallbackProfileName(db, uid, current);
  if (current.idVerified === true && current.idMethod === "stripe_identity" && current.stripeVerificationSessionId === assessed.sessionId) {
    if (assessed.birth?.iso) {
      const privateRef = db.collection("identityPrivate").doc(uid);
      const privateSnap = await privateRef.get();
      if (!privateSnap.exists || privateSnap.data()?.dob !== assessed.birth.iso || current.dob || current.ageBand !== assessed.ageBand || current.adultVerified !== (assessed.ageBand === "adult")) {
        await db.runTransaction(async (tx) => {
          tx.set(privateRef, { uid, dob: assessed.birth.iso, ageBand: assessed.ageBand, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          tx.set(db.collection("users").doc(uid), {
            dob: FieldValue.delete(),
            ageBand: assessed.ageBand,
            adultVerified: assessed.ageBand === "adult",
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
        });
      }
    }
    return { name: current.verifiedName || assessed.name, ageBand: assessed.ageBand || current.ageBand || null, already: true };
  }
  return writeVerifiedDocument(db, uid, session, assessed);
}

export async function completeStripeIdentity(stripe, db, uid, { live, now = new Date() } = {}) {
  const created = await readStripeCreation(db, uid);
  if (!created?.sessionId) throw fail(400, "missing_session", "Ingen ID-kontroll är startad. Försök igen.");
  const session = await retrieveIdentitySession(stripe, created.sessionId);
  if (session?.status !== "verified") {
    if (["processing", "requires_input", "canceled"].includes(session?.status)) {
      const userRef = db.collection("users").doc(uid);
      const userSnap = await userRef.get();
      if (userSnap.data()?.idVerified !== true) {
        await userRef.set({ idStatus: session.status, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
    }
    return clientIdentityStatus(session);
  }
  const saved = await saveStripeDocumentIdentity(uid, session, { db, live, created, now });
  return clientIdentityStatus(session, { status: "verified", name: saved.name, ageBand: saved.ageBand });
}

export async function cancelStripeIdentity(stripe, db, uid) {
  const created = await readStripeCreation(db, uid);
  if (created?.sessionId && stripe?.identity?.verificationSessions?.cancel) {
    try {
      await stripe.identity.verificationSessions.cancel(created.sessionId);
    } catch {
      /* Already verified or already canceled. The user record decides what we keep. */
    }
  }
  const userRef = db.collection("users").doc(uid);
  const user = await userRef.get();
  if (user.data()?.idVerified !== true) {
    await userRef.set({ idVerified: false, idStatus: "canceled", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  return clientIdentityStatus({ status: "canceled" });
}

export async function applyStripeIdentityEvent(db, event, { live, now = new Date(), stripe = null } = {}) {
  if (!String(event?.type || "").startsWith("identity.verification_session.")) return { handled: false };
  const session = event.data?.object;
  if (!session || (session.object && session.object !== "identity.verification_session")) return { handled: false };
  if (typeof session.livemode === "boolean" && typeof live === "boolean" && session.livemode !== live) {
    return { handled: false, ignored: "livemode" };
  }
  const uid = String(session.metadata?.velioUid || "").trim();
  if (!uid) return { handled: false, reason: "no_uid" };
  const userRef = db.collection("users").doc(uid);
  const userSnap = await userRef.get();
  const user = userSnap.exists ? userSnap.data() : {};
  if (session.status === "verified") {
    let full = session;
    if (stripe?.identity?.verificationSessions?.retrieve && session.id) {
      try {
        full = await retrieveIdentitySession(stripe, session.id);
      } catch {
        full = session;
      }
    }
    const created = await readStripeCreation(db, uid, full.id || session.id);
    try {
      const saved = await saveStripeDocumentIdentity(uid, full, { db, live, created, now });
      return { handled: true, status: "verified", name: saved.name, ageBand: saved.ageBand };
    } catch (error) {
      if (error.permanent) {
        if (user.idVerified !== true) {
          await userRef.set(
            { idVerified: false, idStatus: error.code || "failed", updatedAt: FieldValue.serverTimestamp() },
            { merge: true },
          );
        }
        return { handled: true, applied: false, status: error.code || "failed" };
      }
      throw error;
    }
  }
  const sameSession = !user.stripeVerificationSessionId || user.stripeVerificationSessionId === session.id;
  if (!sameSession || user.idVerified === true) return { handled: true, ignored: user.idVerified === true ? "already_verified" : "stale_session" };
  const status = ["canceled", "requires_input", "processing"].includes(session.status) ? session.status : "failed";
  await userRef.set(
    { idVerified: false, idStatus: status, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return { handled: true, status };
}

const STRIPE_IDENTITY_UNAVAILABLE = "ID-kontrollen är inte aktiverad ännu. Inget dokument har skickats.";

/**
 * Stripe says this when Identity is not enabled on the account.
 * Returns a Swedish error the browser can show, or null for any other failure.
 */
export function stripeIdentityUnavailableError(error) {
  const message = String(error?.message || error?.raw?.message || "");
  const code = String(error?.code || error?.raw?.code || "");
  if (code !== "stripe_identity_unavailable" && !/not set up to use Identity/i.test(message)) return null;
  const wrapped = new Error(STRIPE_IDENTITY_UNAVAILABLE);
  wrapped.status = 503;
  wrapped.code = "stripe_identity_unavailable";
  return wrapped;
}

export function stripeIdentityNotReadyBody() {
  return { configured: false, provider: "stripe", message: NOT_READY };
}
