import { FieldValue } from "firebase-admin/firestore";
import { isLegalEntityOrgNumber } from "./company-form.js";
import { formatPublicName } from "./person-name.js";
import { assertAdult } from "./adult-only.js";

/**
 * The one place that decides what other people may see of an account.
 * publicIdentity/{uid} is written here with the Admin SDK only (rules deny client writes):
 *   shortName   "Anna S." from the verified name, or the first name only while unverified
 *   publicName  what the app shows and what profiles/businesses must carry: shortName, or the company name
 *   verified    true after Stripe Identity (or BankID when it is switched on)
 *   kind        "private" or "company" (company = a legal entity with an organisationsnummer)
 *   companyName / orgNumber  only for companies. An enskild firma's number is a personnummer and is never published.
 * The full legal name stays in users/{uid}.verifiedName and is shown to the other party only after the booking
 * is paid (jobs/{id}/private/parties) and on the invoice.
 */

export const LIVE_ID_METHODS = new Set(["stripe_identity", "bankid"]);

function clean(value, max = 80) {
  return String(value ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function titleCase(word) {
  if (!word) return "";
  return word
    .split("-")
    // ID documents often give names in capitals ("OSAUWENSE"): show them as "Osauwense", never shouted.
    .map((part) => {
      if (!part) return part;
      const rest = part.slice(1);
      const shouted = part.length > 1 && part === part.toLocaleUpperCase("sv-SE") && part !== part.toLocaleLowerCase("sv-SE");
      return part.charAt(0).toLocaleUpperCase("sv-SE") + (shouted ? rest.toLocaleLowerCase("sv-SE") : rest);
    })
    .join("-");
}

const MAILBOX_OR_PLACEHOLDER = /@|bankid|google-användare|apple-användare|^användare$|^velio$|^kund$|^kontakt$/i;

/** First word of whatever name a person typed. Empty for mailbox-like or placeholder text. */
export function firstNameOf(value) {
  const text = clean(value);
  if (!text || MAILBOX_OR_PLACEHOLDER.test(text)) return "";
  const word = text.split(" ")[0].replace(/^[^\p{L}]+|[^\p{L}\p{M}'’-]+$/gu, "");
  return word ? titleCase(word.slice(0, 40)) : "";
}

/**
 * The given names on an ID document, in document order. Stripe gives every given name in first_name
 * ("OSAUWENSE JULIA" + "RUPERTSSON"), so all words but the last name are given names.
 * One word -> that word. Returns [] for mailbox-like or placeholder text.
 */
export function givenNamesOf(fullName) {
  const text = clean(fullName);
  if (!text || MAILBOX_OR_PLACEHOLDER.test(text)) return [];
  const words = text.split(" ").filter(Boolean);
  const given = words.length < 2 ? words : words.slice(0, -1);
  const out = [];
  for (const word of given) {
    const name = firstNameOf(word);
    if (name && !out.some((seen) => foldName(seen) === foldName(name))) out.push(name);
  }
  return out;
}

function foldName(value) {
  return String(value || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("sv-SE");
}

/** The given name from the document that matches `choice` (case and accents ignored), or "". */
export function matchGivenName(fullName, choice) {
  const want = firstNameOf(choice);
  if (!want) return "";
  return givenNamesOf(fullName).find((name) => foldName(name) === foldName(want)) || "";
}

/**
 * Which given name to show. The first given name by default, never a middle one by accident.
 * A person with several given names may choose the one they go by (identityPrivate.preferredFirstName, set by velio-api only);
 * it counts only while it is still one of the given names on the document.
 */
export function displayFirstName(fullName, preferred) {
  const given = givenNamesOf(fullName);
  if (!given.length) return "";
  return (preferred && matchGivenName(fullName, preferred)) || given[0];
}

/** "Anna Maria Svensson" -> "Anna S.". One word -> "Anna". `preferred`: a chosen given name. */
export function shortNameFromVerified(fullName, preferred = "") {
  const text = clean(fullName);
  if (!text || MAILBOX_OR_PLACEHOLDER.test(text)) return "";
  const words = text.split(" ").filter(Boolean);
  const first = displayFirstName(text, preferred);
  if (!first) return "";
  if (words.length < 2) return first;
  // VE-27: formatted by the shared helper (first name + first letter of the last name).
  return formatPublicName(first, words[words.length - 1]);
}

function isoDate(value) {
  const date = value?.toDate ? value.toDate() : value instanceof Date ? value : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : "";
}

/** Pure: what publicIdentity/{uid} should contain. */
export function buildPublicIdentity({ uid, user = {}, existing = {}, stats = {}, companyName = "", now = new Date() } = {}) {
  const live = user.idVerified === true && LIVE_ID_METHODS.has(String(user.idMethod || ""));
  const fromDocument = user.verifiedNameSource !== "profile";
  const verifiedShort = live && user.verifiedName ? shortNameFromVerified(user.verifiedName, user.preferredFirstName) : "";
  let shortName;
  if (verifiedShort && fromDocument) shortName = verifiedShort;
  else if (verifiedShort) shortName = firstNameOf(user.verifiedName);
  else shortName = firstNameOf(user.firstName) || firstNameOf(user.displayName) || "";
  if (!shortName) shortName = "Medlem";

  const legal = isLegalEntityOrgNumber(user.orgNumber) && live;
  const savedCompany = clean(companyName || existing.companyName, 120);
  const kind = legal && savedCompany ? "company" : "private";
  const out = {
    uid,
    shortName,
    publicName: kind === "company" ? savedCompany : shortName,
    verified: live,
    kind,
    memberSince: isoDate(user.createdAt) || existing.memberSince || isoDate(now),
    completedJobs: Math.max(0, Math.round(Number(stats.completedJobs ?? existing.completedJobs) || 0)),
    ratingAvg: stats.ratingAvg != null ? Math.round(Number(stats.ratingAvg) * 10) / 10 : Number(existing.ratingAvg) || 0,
    ratingCount: Math.max(0, Math.round(Number(stats.ratingCount ?? existing.ratingCount) || 0)),
    // What workers have given this person as a customer. There is no public customer profile: only these two numbers.
    customerRatingAvg: stats.customerRatingAvg != null ? Math.round(Number(stats.customerRatingAvg) * 10) / 10 : Number(existing.customerRatingAvg) || 0,
    customerRatingCount: Math.max(0, Math.round(Number(stats.customerRatingCount ?? existing.customerRatingCount) || 0)),
  };
  if (kind === "company") {
    out.companyName = savedCompany;
    out.orgNumber = String(user.orgNumber || "").replace(/\D/g, "").slice(-10);
  }
  return out;
}

async function readStats(db, uid) {
  let completed = 0;
  try {
    const [asOwner, asWorker] = await Promise.all([
      db.collection("jobs").where("ownerId", "==", uid).where("status", "==", "completed").limit(500).get(),
      db.collection("jobs").where("workerId", "==", uid).where("status", "==", "completed").limit(500).get(),
    ]);
    completed = asOwner.size + asWorker.size;
  } catch {
    completed = undefined;
  }
  let ratingAvg;
  let ratingCount;
  try {
    const reviews = await db.collection("reviews").where("workerId", "==", uid).limit(500).get();
    const ratings = reviews.docs.map((doc) => Number(doc.data().rating)).filter((value) => value >= 1 && value <= 5);
    ratingCount = ratings.length;
    ratingAvg = ratings.length ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length : 0;
  } catch {
    /* Keep the previous numbers. */
  }
  let customerRatingAvg;
  let customerRatingCount;
  try {
    const given = await db.collection("ratings").where("rateeId", "==", uid).limit(500).get();
    const stars = given.docs.filter((doc) => doc.data().raterRole === "worker").map((doc) => Number(doc.data().stars)).filter((value) => value >= 1 && value <= 5);
    customerRatingCount = stars.length;
    customerRatingAvg = stars.length ? stars.reduce((sum, value) => sum + value, 0) / stars.length : 0;
  } catch {
    /* Keep the previous numbers. */
  }
  return { completedJobs: completed, ratingAvg, ratingCount, customerRatingAvg, customerRatingCount };
}

/** profiles.displayName and businesses.companyName always carry publicName. Clients cannot set them (rules). */
async function syncPublicDocs(db, uid, publicName) {
  for (const [collection, field] of [["profiles", "displayName"], ["businesses", "companyName"]]) {
    const ref = db.collection(collection).doc(uid);
    const snap = await ref.get();
    if (snap.exists && snap.data()?.[field] !== publicName) await ref.set({ [field]: publicName, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
}

/**
 * Keeps users.firstName/displayName (the greeting "Hej …" and the own profile) on the shown given name.
 * Only for a verified name read from the document, and only when it differs.
 */
async function syncOwnFirstName(db, uid, user, body) {
  const live = user.idVerified === true && LIVE_ID_METHODS.has(String(user.idMethod || ""));
  if (!live || !user.verifiedName || user.verifiedNameSource === "profile" || body.kind === "company") return;
  const first = displayFirstName(user.verifiedName, user.preferredFirstName);
  if (!first) return;
  if (user.firstName === first && user.displayName === first) return;
  await db.collection("users").doc(uid).set({ firstName: first, displayName: first, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

/** Recomputes and stores publicIdentity/{uid}. Returns the stored fields. */
export async function refreshPublicIdentity(db, uid, { companyName = "", withStats = true, now = new Date() } = {}) {
  if (!uid) return null;
  const [userSnap, existingSnap, privateSnap] = await Promise.all([
    db.collection("users").doc(uid).get(),
    db.collection("publicIdentity").doc(uid).get(),
    // The chosen given name lives in identityPrivate (Admin SDK only), so clients can never write it.
    db.collection("identityPrivate").doc(uid).get(),
  ]);
  const user = { ...(userSnap.exists ? userSnap.data() : {}), preferredFirstName: privateSnap.exists ? privateSnap.data().preferredFirstName || "" : "" };
  const existing = existingSnap.exists ? existingSnap.data() : {};
  const stats = withStats ? await readStats(db, uid) : {};
  const body = buildPublicIdentity({ uid, user, existing, stats, companyName, now });
  const ref = db.collection("publicIdentity").doc(uid);
  await ref.set({ ...body, updatedAt: FieldValue.serverTimestamp() });
  await syncPublicDocs(db, uid, body.publicName);
  await syncOwnFirstName(db, uid, user, body).catch(() => undefined);
  return body;
}

/** Best effort: a failed refresh must never fail a payment, a webhook or a sign-in. */
export async function safeRefresh(db, uid, options) {
  try {
    return await refreshPublicIdentity(db, uid, options);
  } catch (error) {
    console.error("publicIdentity refresh failed", { uid, message: String(error?.message || error).slice(0, 200) });
    return null;
  }
}

/** The name to show other people, for server messages (push, invoices). Never the full legal name. */
export async function publicNameOf(db, uid, fallback = "VELIO") {
  try {
    const snap = await db.collection("publicIdentity").doc(uid).get();
    const name = snap.exists ? clean(snap.data().publicName || snap.data().shortName, 60) : "";
    if (name) return name;
    const user = await db.collection("users").doc(uid).get();
    const first = user.exists ? firstNameOf(user.data().firstName) || firstNameOf(user.data().displayName) : "";
    return first || fallback;
  } catch {
    return fallback;
  }
}

/** Full legal name for the invoice and the paid booking. Company name for legal entities. */
export async function fullNameOf(db, uid) {
  try {
    const [user, identity] = await Promise.all([db.collection("users").doc(uid).get(), db.collection("publicIdentity").doc(uid).get()]);
    const data = user.exists ? user.data() : {};
    const pub = identity.exists ? identity.data() : {};
    if (pub.kind === "company" && pub.companyName) return clean(pub.companyName, 120);
    if (data.idVerified === true && data.verifiedName) return clean(data.verifiedName, 80);
    return clean(pub.shortName, 80) || firstNameOf(data.displayName) || "";
  } catch {
    return "";
  }
}

/** The gate: posting a job, booking/paying and publishing as a worker need a finished ID check. */
export const IDENTITY_REQUIRED_MESSAGE = "Gör ID-kontrollen först så att alla vet att du är den du säger.";

export function isIdentityVerified(user) {
  return user?.idVerified === true && LIVE_ID_METHODS.has(String(user?.idMethod || ""));
}

export async function requireVerifiedIdentity(db, uid) {
  const snap = await db.collection("users").doc(uid).get();
  if (!isIdentityVerified(snap.exists ? snap.data() : null)) {
    const error = new Error(IDENTITY_REQUIRED_MESSAGE);
    error.status = 403;
    error.code = "identity_required";
    throw error;
  }
  await assertAdult(db, uid);
}

/** Written when a booking is paid: both sides may now see each other's full name. Readable by the two parties only. */
export async function writeBookingParties(db, { jobId, customerId, workerId }) {
  if (!jobId || !customerId || !workerId) return null;
  const [customerName, workerName] = await Promise.all([fullNameOf(db, customerId), fullNameOf(db, workerId)]);
  await db.collection("jobs").doc(jobId).collection("private").doc("parties").set({
    customerId,
    workerId,
    customerName,
    workerName,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { customerName, workerName };
}

/** Sanitised company name for a legal entity. Returns "" when it cannot be used. */
export function cleanCompanyName(value) {
  const text = clean(value, 120);
  return text.length >= 2 && !/@/.test(text) ? text : "";
}

/**
 * POST /api/support/identity/sync. Refreshes the caller's public card.
 * body.companyName (legal entities only): the name shown for a company. Needs a finished ID check and an
 * organisationsnummer of a legal entity on the account; an enskild firma always shows the verified name.
 */
export async function syncIdentityForUser(db, uid, body = {}) {
  let companyName = "";
  if (body.preferredFirstName !== undefined && body.preferredFirstName !== null && body.preferredFirstName !== "") {
    await choosePreferredFirstName(db, uid, body.preferredFirstName);
  }
  if (body.companyName) {
    await requireVerifiedIdentity(db, uid);
    const snap = await db.collection("users").doc(uid).get();
    if (!isLegalEntityOrgNumber(snap.data()?.orgNumber)) {
      const error = new Error("Företagsnamn kan bara visas för bolag med organisationsnummer.");
      error.status = 400;
      throw error;
    }
    companyName = cleanCompanyName(body.companyName);
    if (!companyName) {
      const error = new Error("Skriv företagets namn.");
      error.status = 400;
      throw error;
    }
  }
  const identity = await refreshPublicIdentity(db, uid, { companyName });
  const [snap, priv] = await Promise.all([db.collection("users").doc(uid).get(), db.collection("identityPrivate").doc(uid).get()]);
  const user = { ...(snap.exists ? snap.data() : {}), preferredFirstName: priv.exists ? priv.data().preferredFirstName || "" : "" };
  const verifiedDoc = isIdentityVerified(user) && user.verifiedName && user.verifiedNameSource !== "profile";
  return {
    ok: true,
    ...(verifiedDoc ? { givenNames: givenNamesOf(user.verifiedName), firstName: displayFirstName(user.verifiedName, user.preferredFirstName) } : {}),
    shortName: identity.shortName,
    publicName: identity.publicName,
    verified: identity.verified,
    kind: identity.kind,
  };
}

/**
 * The person picks which of their given names is shown ("Julia" instead of "Osauwense").
 * Only a given name from their own verified ID document is accepted, so nobody can pick an arbitrary public name.
 */
export async function choosePreferredFirstName(db, uid, choice) {
  await requireVerifiedIdentity(db, uid);
  const snap = await db.collection("users").doc(uid).get();
  const user = snap.exists ? snap.data() : {};
  if (!user.verifiedName || user.verifiedNameSource === "profile") {
    const error = new Error("Namnet kan inte ändras.");
    error.status = 400;
    throw error;
  }
  const match = matchGivenName(user.verifiedName, choice);
  if (!match) {
    const error = new Error("Välj ett av dina förnamn.");
    error.status = 400;
    error.code = "not_a_given_name";
    throw error;
  }
  await db.collection("identityPrivate").doc(uid).set({ preferredFirstName: match, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return match;
}
