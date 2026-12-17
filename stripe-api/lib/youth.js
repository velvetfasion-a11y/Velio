/**
 * Youth Helpers ("Ung hjälpare", 16-17 years). Decided 2026-12-17: helpers can start at 16; BankID comes later.
 *
 * Law this follows (checked 2026-12-17):
 * - AFS 2023:2 kap 8 + Arbetsmiljöverket "Arbetstider för minderåriga": a young person (16-17, finished year 9)
 *   works at most 8 h a day and 40 h a week; the time between 22 and 06 (or 23 and 07) must be free from work.
 *   No dangerous work: electrical, dangerous machines, work at heights, chemicals, heavy lifting, driving.
 * - Föräldrabalken 6:12: a guardian must consent to a minor's work. FB 9:1 / 13:13: running a business (F-skatt,
 *   enskild firma) before 18 needs the guardian plus överförmyndaren, so youth helpers are private helpers only.
 *
 * Guardian consent (no BankID yet): the teen gives the guardian's name, e-mail and phone; the guardian opens a
 * one-time link (/vardnadshavare?t=...), reads the tasks, limits and risks in plain Swedish and approves or declines.
 * The link token is stored only as a SHA-256 hash in guardianConsents/{hash} (server only, rules deny all clients).
 * users/{uid}.youthApproval and users/{uid}.guardian are server-only fields (see firestore.rules).
 * Later: method "bankid" replaces method "link" (the guardian signs with BankID on the same page); nothing else changes.
 *
 * Keep the category lists in sync with src/lib/velio/youth.ts and firestore.rules (tests/youth-policy.test.mjs checks).
 */
import { createHash, randomBytes } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";

export const YOUTH_POLICY_VERSION = "velio-youth-2026-12-17";
export const YOUTH_MIN_AGE = 16;
export const ADULT_AGE = 18;
export const YOUTH_DAY_MAX_HOURS = 8;
export const YOUTH_WEEK_MAX_HOURS = 40;
/** Night window for 16-17 (AFS 2023:2): no work from 22:00 to 06:00. */
export const YOUTH_NIGHT_START = 22;
export const YOUTH_NIGHT_END = 6;
const CONSENT_TTL_DAYS = 14;

/** Whole categories a 16-17-year-old may take (minus the blocked subcategories below). */
export const YOUTH_ALLOWED_SERVICES = ["handla", "stad", "trad", "mon", "oms", "til", "it"];
/** Single light tasks allowed inside an otherwise blocked category. */
export const YOUTH_ALLOWED_EXTRA = ["rep:cykel"];
/** Risky tasks inside allowed categories: heights, chemicals, machines/power tools, wall mounting, driving, water/heating. */
export const YOUTH_BLOCKED_SUBCATEGORIES = [
  "stad:fonsterputs",
  "stad:ugn-kok",
  "trad:beskarning",
  "trad:anlaggning",
  "trad:hack",
  "mon:hanga-tv",
  "oms:hamtning",
  "til:sasong-stangning",
];

function fail(status, error, code) {
  const err = new Error(error);
  err.status = status;
  if (code) err.code = code;
  return err;
}

/** "2010-03-01" -> { year, month, day } or null. */
export function parseDob(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  if (year < 1900) return null;
  return { year, month, day, iso: match[0] };
}

/** Today's date in Stockholm as { year, month, day }. */
function stockholmToday(now) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const [year, month, day] = parts.split("-").map(Number);
  return { year, month, day };
}

export function ageFromDob(dob, now = new Date()) {
  const birth = typeof dob === "string" ? parseDob(dob) : dob;
  if (!birth) return null;
  const today = stockholmToday(now);
  let age = today.year - birth.year;
  if (today.month < birth.month || (today.month === birth.month && today.day < birth.day)) age -= 1;
  return age;
}

/**
 * The most reliable age the server has. dob (from BankID/personnummer or the ID document) wins over the stored
 * band, because the band was computed on the day of the ID check and goes stale on birthdays.
 * Returns "adult" | "youth" | "too_young" | "unknown".
 */
export function helperAgeStatus({ dob, ageBand } = {}, now = new Date()) {
  const age = ageFromDob(dob, now);
  if (age !== null && age >= 0 && age < 130) {
    if (age >= ADULT_AGE) return "adult";
    if (age >= YOUTH_MIN_AGE) return "youth";
    return "too_young";
  }
  if (ageBand === "adult") return "adult";
  if (ageBand === "youth_16_17") return "youth";
  if (ageBand === "minor_13_15" || ageBand === "under_13") return "too_young";
  return "unknown";
}

export function bandForAge(status) {
  if (status === "adult") return "adult";
  if (status === "youth") return "youth_16_17";
  return null;
}

export function youthServiceAllowed(serviceId, subcategoryId) {
  const service = String(serviceId || "");
  const sub = String(subcategoryId || "");
  if (YOUTH_ALLOWED_EXTRA.includes(service + ":" + sub)) return true;
  if (!YOUTH_ALLOWED_SERVICES.includes(service)) return false;
  return !YOUTH_BLOCKED_SUBCATEGORIES.includes(service + ":" + sub);
}

/** True when the time label mentions a clock time between 22:00 and 05:59 ("Idag 22:30", "18 dec, 05:00"). */
export function mentionsNightTime(when) {
  const text = String(when || "");
  const re = /(^|[^0-9])([01]?[0-9]|2[0-3])[:.]([0-5][0-9])(?![0-9])/g;
  let match;
  while ((match = re.exec(text))) {
    const hour = Number(match[2]);
    if (hour >= YOUTH_NIGHT_START || hour < YOUTH_NIGHT_END) return true;
  }
  return false;
}

function mentionsClockTime(when) {
  return /(^|[^0-9])([01]?[0-9]|2[0-3])[:.][0-5][0-9](?![0-9])/.test(String(when || ""));
}

function stockholmHour(now) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Stockholm", hour: "2-digit", hourCycle: "h23" }).format(now));
}

/** A job in the shape stored in Firestore (schedule.serviceId, schedule.subcategoryId, schedule.when, estHours). */
export function jobFacts(job) {
  const schedule = job?.schedule && typeof job.schedule === "object" ? job.schedule : {};
  return {
    serviceId: String(schedule.serviceId || job?.serviceId || ""),
    subcategoryId: String(schedule.subcategoryId || job?.subcategoryId || ""),
    when: String(schedule.when || job?.when || ""),
    estHours: Number(job?.estHours) || 0,
  };
}

/** Swedish reason why a 16-17-year-old may not take this job, or "" when it is fine. */
export function youthJobBlockReason(job, now = new Date()) {
  const facts = jobFacts(job);
  if (!youthServiceAllowed(facts.serviceId, facts.subcategoryId)) {
    return "Det här uppdraget passar inte för unga hjälpare under 18 år (till exempel el, VVS, höjder, maskiner, kemikalier, tunga lyft eller körning).";
  }
  if (mentionsNightTime(facts.when)) {
    return "Unga hjälpare under 18 år får inte arbeta mellan 22:00 och 06:00.";
  }
  if (!mentionsClockTime(facts.when)) {
    const hour = stockholmHour(now);
    if (hour >= YOUTH_NIGHT_START || hour < YOUTH_NIGHT_END) {
      return "Unga hjälpare under 18 år får inte arbeta mellan 22:00 och 06:00. Föreslå en tid efter 06:00.";
    }
  }
  if (facts.estHours > YOUTH_DAY_MAX_HOURS) {
    return "Unga hjälpare under 18 år får arbeta högst 8 timmar per dag.";
  }
  return "";
}

/** Server-side gate used by checkout and the Connect onboarding. Returns { code, error } or null when allowed. */
export function helperBlock(user, now = new Date()) {
  const status = helperAgeStatus(user || {}, now);
  if (status === "too_young") return { code: "helper_too_young", error: "Du behöver vara minst 16 år för att vara hjälpare på VELIO." };
  if (status === "youth" && user?.youthApproval?.status !== "approved") {
    return { code: "guardian_consent_required", error: "En vårdnadshavare behöver godkänna innan en ung hjälpare kan ta uppdrag." };
  }
  return null;
}

/** Sum of estimated hours on the helper's booked, unfinished jobs (the only hours Velio can compute). */
export async function bookedYouthHours(db, workerId, exceptJobId = "") {
  const snap = await db.collection("jobs").where("workerId", "==", workerId).get();
  let hours = 0;
  for (const doc of snap.docs) {
    if (doc.id === exceptJobId) continue;
    const job = doc.data();
    if (!["assigned", "worker_completed"].includes(String(job.status || ""))) continue;
    if (!["succeeded", "processing"].includes(String(job.paymentStatus || ""))) continue;
    hours += Number(job.estHours) || 0;
  }
  return hours;
}

/** Checkout gate for the job's helper. Throws a 409 with a Swedish message when a youth rule says no. */
export async function assertHelperMayTakeJob({ db, workerUser, workerId, job, jobId, now = new Date() }) {
  const block = helperBlock(workerUser, now);
  if (block) throw Object.assign(fail(409, block.error, block.code), { extra: { code: block.code } });
  if (helperAgeStatus(workerUser || {}, now) !== "youth") return;
  const reason = youthJobBlockReason(job || {}, now);
  if (reason) throw Object.assign(fail(409, reason, "youth_job_blocked"), { extra: { code: "youth_job_blocked" } });
  const est = Number(job?.estHours) || 0;
  if (est > 0) {
    const booked = await bookedYouthHours(db, workerId, jobId);
    if (booked + est > YOUTH_WEEK_MAX_HOURS) {
      const message = "Unga hjälpare under 18 år får arbeta högst 40 timmar per vecka. Hjälparen har redan många timmar bokade.";
      throw Object.assign(fail(409, message, "youth_week_cap"), { extra: { code: "youth_week_cap" } });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Guardian consent
// ---------------------------------------------------------------------------------------------------------------

export function hashToken(token) {
  return createHash("sha256").update(String(token || "")).digest("hex");
}

function cleanText(value, max) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

export function maskEmail(email) {
  const [local, domain] = String(email || "").split("@");
  if (!local || !domain) return "";
  return local.slice(0, 1) + "***@" + domain;
}

export function normalizeSwedishPhone(raw) {
  const digits = String(raw || "").replace(/[\s\-()]/g, "");
  if (/^\+46[1-9]\d{6,9}$/.test(digits)) return digits;
  if (/^0046[1-9]\d{6,9}$/.test(digits)) return "+" + digits.slice(2);
  if (/^0[1-9]\d{6,9}$/.test(digits)) return "+46" + digits.slice(1);
  return "";
}

export function validateGuardianInput(body = {}) {
  const name = cleanText(body.name, 80);
  const email = cleanText(body.email, 254).toLowerCase();
  const phone = normalizeSwedishPhone(body.phone);
  if (name.split(" ").filter(Boolean).length < 2) throw fail(400, "Skriv vårdnadshavarens för- och efternamn.", "guardian_name");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw fail(400, "Skriv en giltig e-postadress till vårdnadshavaren.", "guardian_email");
  if (!phone) throw fail(400, "Skriv vårdnadshavarens mobilnummer, till exempel 070-123 45 67.", "guardian_phone");
  return { name, email, phone };
}

async function readAge(db, uid) {
  const [userSnap, privateSnap] = await Promise.all([db.collection("users").doc(uid).get(), db.collection("identityPrivate").doc(uid).get()]);
  const user = userSnap.exists ? userSnap.data() : {};
  const priv = privateSnap.exists ? privateSnap.data() : {};
  const dob = parseDob(user.dob) ? user.dob : parseDob(priv.dob) ? priv.dob : parseDob(priv.dobDeclared) ? priv.dobDeclared : "";
  return { user, priv, dob, userRef: userSnap.ref || db.collection("users").doc(uid) };
}

/** Keeps users/{uid}.dob + ageBand current (birthdays) so firestore.rules can check the age on every offer. */
async function syncAgeFields(db, uid, { user, dob }, now) {
  if (!dob) return;
  const band = bandForAge(helperAgeStatus({ dob }, now)) || (helperAgeStatus({ dob }, now) === "too_young" ? "minor_13_15" : null);
  const patch = {};
  if (user.dob !== dob) patch.dob = dob;
  if (band && user.ageBand !== band && !(band === "minor_13_15" && user.ageBand === "under_13")) patch.ageBand = band;
  if (Object.keys(patch).length) await db.collection("users").doc(uid).set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

function clientApproval(user) {
  const approval = user?.youthApproval || {};
  const guardian = user?.guardian || {};
  return {
    status: ["pending", "approved", "declined", "revoked"].includes(approval.status) ? approval.status : "none",
    method: approval.method || "",
    guardianName: cleanText(guardian.name, 80),
    guardianEmail: maskEmail(guardian.email),
    requestedAt: approval.requestedAt?.toDate ? approval.requestedAt.toDate().toISOString() : approval.requestedAt || null,
    answeredAt: approval.answeredAt?.toDate ? approval.answeredAt.toDate().toISOString() : approval.answeredAt || null,
  };
}

/** Age status + users doc for the Connect onboarding gate. */
export async function helperAgeForUid(db, uid, now = new Date()) {
  const age = await readAge(db, uid);
  return { status: helperAgeStatus({ dob: age.dob, ageBand: age.user.ageBand }, now), user: { ...age.user, dob: age.dob || age.user.dob } };
}

/**
 * Payout account for 16-17 (checked 2026-12-17, see README "Youth helpers"): Stripe lets 13-17-year-olds hold an
 * Express/Custom connected account only when a legal guardian takes on the account and accepts Stripe's terms, and only
 * in some countries. Velio's in-app (dashboard "none") form cannot collect the guardian, so youth helpers never use it.
 * "stripe_hosted": youth go through Stripe's own onboarding (Stripe asks for the guardian there).
 * "blocked": no payout account for under 18 at all.
 */
/** Same switch as lib/hidden-onboarding.js (YOUTH_PAYOUTS_FLAG): off = no payout account for 16-17 yet. */
export const YOUTH_PAYOUTS_FLAG = "YOUTH_PAYOUTS_ENABLED";
export const youthPayoutsEnabled = (env = process.env) => ["on", "1", "true", "yes"].includes(String(env[YOUTH_PAYOUTS_FLAG] || "").trim().toLowerCase());

/** Throws when this person may not create or link a payout account now. */
export async function assertPayoutOnboardingAllowed(db, uid, { now = new Date(), env = process.env } = {}) {
  const { status, user } = await helperAgeForUid(db, uid, now);
  const block = helperBlock(user, now);
  if (block) throw fail(403, block.error, block.code);
  if (status !== "youth") return;
  // helperBlock above already requires the guardian's approval for 16-17.
  if (!youthPayoutsEnabled(env)) {
    throw fail(403, "Utbetalningskonto för hjälpare under 18 år går inte att öppna än. Stripe kräver att en vårdnadshavare står som ansvarig för kontot. Vi hör av oss när det fungerar.", "youth_payouts_unavailable");
  }
}

/** POST /api/support/youth/status: the helper's age status and guardian approval. */
export async function youthStatusForUser(db, uid, now = new Date()) {
  const age = await readAge(db, uid);
  await syncAgeFields(db, uid, age, now);
  const status = helperAgeStatus({ dob: age.dob, ageBand: age.user.ageBand }, now);
  return {
    age: status,
    dobKnown: Boolean(age.dob),
    dobSource: age.dob && age.dob === age.priv.dobDeclared && !age.priv.dob ? "self_declared" : age.dob ? "id_check" : "",
    approval: clientApproval(age.user),
    emailConfigured: emailConfigured(),
    payoutsEnabled: youthPayoutsEnabled(),
    policyVersion: YOUTH_POLICY_VERSION,
  };
}

/**
 * POST /api/support/youth/dob: only when the ID check gave no birth date (e.g. a foreign passport with the date
 * redacted). Self-declared, stored server-side; never overrides a date from BankID or the ID document.
 */
export async function declareDob(db, uid, body = {}, now = new Date()) {
  const age = await readAge(db, uid);
  if (age.dob && !(age.dob === age.priv.dobDeclared && !age.priv.dob)) throw fail(409, "Ditt födelsedatum finns redan från ID-kontrollen.", "dob_known");
  if (age.priv.dobDeclared) throw fail(409, "Du har redan angett ditt födelsedatum. Kontakta support om det är fel.", "dob_declared");
  const dob = parseDob(body.dob);
  const years = dob ? ageFromDob(dob, now) : null;
  if (!dob || years === null || years < 0 || years > 120) throw fail(400, "Skriv ditt födelsedatum som ÅÅÅÅ-MM-DD.", "dob");
  await db.collection("identityPrivate").doc(uid).set({ uid, dobDeclared: dob.iso, dobDeclaredAt: FieldValue.serverTimestamp() }, { merge: true });
  await syncAgeFields(db, uid, { user: age.user, dob: dob.iso }, now);
  return youthStatusForUser(db, uid, now);
}

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && (process.env.RESEND_FROM || process.env.VELIO_EMAIL));
}

export function consentLink(token) {
  const site = String(process.env.VELIO_SITE_URL || "https://velio.nu").replace(/\/$/, "");
  return site + "/vardnadshavare/?t=" + encodeURIComponent(token);
}

/** Plain Swedish e-mail text for the guardian (also used for the SMS/share text in the app). */
export function guardianMessage({ teenName, guardianName, link }) {
  return [
    "Hej " + (guardianName.split(" ")[0] || "") + "!",
    "",
    (teenName || "Ditt barn") + " vill bli ung hjälpare på VELIO, en app där grannar hjälper varandra med enkla uppdrag.",
    "Eftersom " + (teenName || "hen") + " är under 18 år behöver du som vårdnadshavare godkänna det först.",
    "",
    "Läs vad som gäller och svara här:",
    link,
    "",
    "Länken gäller i 14 dagar. Om du inte känner igen det här kan du bortse från meddelandet.",
    "",
    "Vänliga hälsningar,",
    "VELIO",
  ].join("\n");
}

async function sendGuardianEmail({ to, teenName, guardianName, link }) {
  if (!emailConfigured()) return false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.RESEND_FROM || process.env.VELIO_EMAIL,
        to: [to],
        subject: (teenName || "Ditt barn") + " vill bli ung hjälpare på VELIO",
        text: guardianMessage({ teenName, guardianName, link }),
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function teenFirstName(user) {
  return cleanText(String(user.firstName || user.verifiedName || user.displayName || "").split(" ")[0], 40);
}

/**
 * POST /api/support/youth/request { name, email, phone }: a 16-17-year-old asks a guardian to approve.
 * Returns the link so the app can also send it by SMS (until e-mail is configured on velio-api).
 */
export async function requestGuardianConsent(db, uid, body = {}, now = new Date(), deps = {}) {
  const age = await readAge(db, uid);
  await syncAgeFields(db, uid, age, now);
  const status = helperAgeStatus({ dob: age.dob, ageBand: age.user.ageBand }, now);
  if (status === "too_young") throw fail(403, "Du behöver vara minst 16 år för att vara hjälpare på VELIO.", "helper_too_young");
  if (status !== "youth") throw fail(409, "Godkännande från vårdnadshavare behövs bara för hjälpare som är 16 eller 17 år.", "not_youth");
  if (age.user.youthApproval?.status === "approved") throw fail(409, "Din vårdnadshavare har redan godkänt.", "already_approved");
  const guardian = validateGuardianInput(body);
  const ownEmail = String(age.user.email || "").trim().toLowerCase();
  if (ownEmail && ownEmail === guardian.email) throw fail(400, "Skriv din vårdnadshavares e-post, inte din egen.", "guardian_email_self");
  const ownPhone = normalizeSwedishPhone(age.user.phoneE164 || age.user.phone);
  if (ownPhone && ownPhone === guardian.phone) throw fail(400, "Skriv din vårdnadshavares mobilnummer, inte ditt eget.", "guardian_phone_self");
  // At most 5 links per day, so the form cannot be used to spam someone.
  const recent = await db.collection("guardianConsents").where("teenUid", "==", uid).get();
  const dayAgo = now.getTime() - 24 * 3600 * 1000;
  const today = recent.docs.filter((doc) => Number(doc.data().createdAtMs || 0) > dayAgo);
  if (today.length >= 5) throw fail(429, "Du har skickat många förfrågningar i dag. Försök igen i morgon.", "rate_limited");
  // Older open links stop working: only the newest link counts.
  for (const doc of recent.docs) {
    if (doc.data().status === "pending") await doc.ref.set({ status: "replaced", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  const token = deps.token || randomBytes(24).toString("base64url");
  const hash = hashToken(token);
  const teenName = teenFirstName(age.user);
  await db.collection("guardianConsents").doc(hash).set({
    teenUid: uid,
    teenFirstName: teenName,
    teenDob: age.dob || "",
    guardianName: guardian.name,
    guardianEmail: guardian.email,
    guardianPhone: guardian.phone,
    status: "pending",
    method: "link",
    policyVersion: YOUTH_POLICY_VERSION,
    createdAt: FieldValue.serverTimestamp(),
    createdAtMs: now.getTime(),
    expiresAtMs: now.getTime() + CONSENT_TTL_DAYS * 24 * 3600 * 1000,
  });
  await db.collection("users").doc(uid).set(
    {
      guardian: { name: guardian.name, email: guardian.email, phone: guardian.phone },
      youthApproval: { status: "pending", method: "link", requestedAt: FieldValue.serverTimestamp(), policyVersion: YOUTH_POLICY_VERSION },
      // Read by the payout sign-up (lib/hidden-onboarding.js youthPayoutAllowed); mirrors youthApproval.status.
      guardianApproval: { status: "pending", method: "link", updatedAt: FieldValue.serverTimestamp() },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  const link = consentLink(token);
  const emailed = await (deps.sendEmail || sendGuardianEmail)({ to: guardian.email, teenName, guardianName: guardian.name, link });
  return {
    ok: true,
    emailed,
    link,
    shareText: guardianMessage({ teenName, guardianName: guardian.name, link }),
    guardianPhone: guardian.phone,
    approval: { status: "pending", method: "link", guardianName: guardian.name, guardianEmail: maskEmail(guardian.email) },
  };
}

/** What the guardian page shows. Public (the token is the key); no contact details beyond what the guardian gave. */
export const YOUTH_TASKS_ALLOWED = [
  "Handla mat, ärenden och hämta paket",
  "Städning (inte fönsterputs på höjd eller starka rengöringsmedel för ugn)",
  "Lätt trädgårdsarbete: gräsklippning, lövräfsning, snöskottning, plantering",
  "Enkel montering: möbler, tavlor, gardiner",
  "Barnvakt, läxhjälp, sällskap, promenader, hundrastning och djurvakt",
  "Tillsyn av bostad och vattna växter",
  "Hjälp med dator, mobil, wifi och tv",
  "Cykelservice",
];
export const YOUTH_TASKS_BLOCKED = [
  "El, VVS, renovering, bygg och säkerhetsinstallationer",
  "Arbete på höjd, med motorsåg, häcksax eller andra farliga maskiner",
  "Kemikalier och starka rengöringsmedel",
  "Flytt, tunga lyft och transporter",
  "Körning med bil eller annat fordon",
  "Servering och eventpersonal",
];
export const YOUTH_LIMITS = [
  "Inget arbete mellan 22:00 och 06:00",
  "Högst 8 timmar per dag och 40 timmar per vecka",
  "Skolan går först: arbetet får inte hindra skolgången",
  "Bara som privatperson, inte med företag eller F-skatt",
];
export const YOUTH_RISKS = [
  "Hjälparen åker hem till personer hen inte känner. Exakt adress visas först efter bekräftad bokning.",
  "Kunder ID-kontrolleras och alla meddelanden sker i appen. Hjälparen kan alltid tacka nej, avbryta och kontakta VELIO.",
  "Hjälparen ansvarar för att arbetet görs ordentligt och kan få betyg av kunden.",
  "Betalningen går via VELIO och Stripe. Ersättningen kan vara skattepliktig inkomst för hjälparen.",
];

async function consentByToken(db, token) {
  const clean = String(token || "").trim();
  if (clean.length < 20 || clean.length > 100) throw fail(404, "Länken fungerar inte. Be om en ny länk.", "consent_missing");
  const ref = db.collection("guardianConsents").doc(hashToken(clean));
  const snap = await ref.get();
  if (!snap.exists) throw fail(404, "Länken fungerar inte. Be om en ny länk.", "consent_missing");
  return { ref, consent: snap.data() };
}

function publicConsent(consent, now) {
  const expired = consent.status === "pending" && Number(consent.expiresAtMs || 0) < now.getTime();
  return {
    status: expired ? "expired" : consent.status,
    teenFirstName: consent.teenFirstName || "",
    teenAge: consent.teenDob ? ageFromDob(consent.teenDob, now) : null,
    guardianName: consent.guardianName || "",
    allowed: YOUTH_TASKS_ALLOWED,
    blocked: YOUTH_TASKS_BLOCKED,
    limits: YOUTH_LIMITS,
    risks: YOUTH_RISKS,
    policyVersion: consent.policyVersion || YOUTH_POLICY_VERSION,
  };
}

/** POST /api/support/guardian/view { token } */
export async function viewGuardianConsent(db, body = {}, now = new Date()) {
  const { consent } = await consentByToken(db, body.token);
  return publicConsent(consent, now);
}

function requestMeta(req) {
  const forwarded = String(req?.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || String(req?.headers?.["x-real-ip"] || "").trim();
  return {
    ipHash: ip ? hashToken("velio-ip:" + ip).slice(0, 32) : "",
    userAgent: String(req?.headers?.["user-agent"] || "").slice(0, 300),
  };
}

/**
 * POST /api/support/guardian/answer { token, decision: "approve" | "decline" | "revoke", guardianName, confirm: true }
 * The teen's own signed-in account can never answer (signedInUid is the optional caller).
 */
export async function answerGuardianConsent(db, body = {}, { req, signedInUid = "", now = new Date() } = {}) {
  const { ref, consent } = await consentByToken(db, body.token);
  const decision = String(body.decision || "");
  if (!["approve", "decline", "revoke"].includes(decision)) throw fail(400, "Välj godkänn eller avböj.", "decision");
  if (signedInUid && signedInUid === consent.teenUid) {
    throw fail(403, "Vårdnadshavaren måste svara själv, inte från hjälparens konto. Logga ut eller öppna länken på vårdnadshavarens telefon.", "teen_cannot_answer");
  }
  const current = publicConsent(consent, now).status;
  if (decision === "revoke") {
    if (current !== "approved") throw fail(409, "Det finns inget godkännande att återkalla.", "not_approved");
  } else if (current !== "pending") {
    throw fail(409, current === "expired" ? "Länken har gått ut. Be om en ny länk." : "Förfrågan är redan besvarad.", "consent_closed");
  }
  if (decision === "approve") {
    const typed = cleanText(body.guardianName, 80).toLowerCase();
    if (!typed || typed.split(" ").length < 2) throw fail(400, "Skriv ditt för- och efternamn för att godkänna.", "guardian_name");
    if (body.confirm !== true) throw fail(400, "Bekräfta att du är vårdnadshavare och godkänner villkoren.", "confirm");
  }
  const meta = requestMeta(req);
  const status = decision === "approve" ? "approved" : decision === "decline" ? "declined" : "revoked";
  await ref.set(
    {
      status,
      answeredAt: FieldValue.serverTimestamp(),
      answeredAtMs: now.getTime(),
      answeredName: decision === "approve" ? cleanText(body.guardianName, 80) : consent.answeredName || "",
      answeredIpHash: meta.ipHash,
      answeredUserAgent: meta.userAgent,
      ...(signedInUid ? { answeredByUid: signedInUid } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  const uid = consent.teenUid;
  await db.collection("users").doc(uid).set(
    {
      youthApproval: {
        status,
        method: consent.method || "link",
        consentId: ref.id.slice(0, 16),
        policyVersion: consent.policyVersion || YOUTH_POLICY_VERSION,
        answeredAt: FieldValue.serverTimestamp(),
      },
      // Read by the payout sign-up (lib/hidden-onboarding.js youthPayoutAllowed); mirrors youthApproval.status.
      guardianApproval: { status, method: consent.method || "link", updatedAt: FieldValue.serverTimestamp() },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  // Approved: the helper profile the teen saved as a draft goes live. Declined or revoked: it is hidden again.
  const published = status === "approved";
  for (const col of ["businesses", "profiles"]) {
    const docRef = db.collection(col).doc(uid);
    const snap = await docRef.get();
    if (snap.exists && Boolean(snap.data().published) !== published) {
      await docRef.set({ published, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
  }
  return publicConsent({ ...consent, status }, now);
}
