/**
 * Youth helpers ("Ung hjälpare", 16-17 years). Mirrors stripe-api/lib/youth.js and firestore.rules
 * (tests/youth-policy.test.mjs keeps the three in sync). The app uses this to explain and to stop early;
 * the server (checkout, Connect onboarding) and firestore.rules (offers, job assignment, publishing) enforce it.
 */

export type HelperAge = "adult" | "youth" | "too_young" | "unknown";
export type AgeBand = "adult" | "youth_16_17" | "minor_13_15" | "under_13" | null;
export type YouthApprovalStatus = "none" | "pending" | "approved" | "declined" | "revoked";

export const YOUTH_MIN_AGE = 16;
export const ADULT_AGE = 18;
export const YOUTH_DAY_MAX_HOURS = 8;
export const YOUTH_WEEK_MAX_HOURS = 40;
export const YOUTH_NIGHT_START = 22;
export const YOUTH_NIGHT_END = 6;

export const YOUTH_ALLOWED_SERVICES = ["handla", "stad", "trad", "mon", "oms", "til", "it"];
export const YOUTH_ALLOWED_EXTRA = ["rep:cykel"];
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

export const TOO_YOUNG_MESSAGE = "Du behöver vara minst 16 år för att bli hjälpare på VELIO. Välkommen tillbaka när du har fyllt 16!";
export const CONSENT_NEEDED_MESSAGE = "Din vårdnadshavare behöver godkänna innan du kan skicka offerter och ta uppdrag.";

function parseDob(value: string | null | undefined) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function stockholmParts(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const [year, month, day] = parts.split("-").map(Number);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Stockholm", hour: "2-digit", hourCycle: "h23" }).format(now));
  return { year, month, day, hour };
}

export function ageFromDob(dob: string | null | undefined, now = new Date()): number | null {
  const birth = parseDob(dob);
  if (!birth) return null;
  const today = stockholmParts(now);
  let age = today.year - birth.year;
  if (today.month < birth.month || (today.month === birth.month && today.day < birth.day)) age -= 1;
  return age;
}

export function helperAge(input: { dob?: string | null; ageBand?: AgeBand }, now = new Date()): HelperAge {
  const age = ageFromDob(input.dob, now);
  if (age !== null && age >= 0 && age < 130) return age >= ADULT_AGE ? "adult" : age >= YOUTH_MIN_AGE ? "youth" : "too_young";
  if (input.ageBand === "adult") return "adult";
  if (input.ageBand === "youth_16_17") return "youth";
  if (input.ageBand === "minor_13_15" || input.ageBand === "under_13") return "too_young";
  return "unknown";
}

export function youthServiceAllowed(serviceId: string | null | undefined, subcategoryId?: string | null) {
  const service = String(serviceId || "");
  const sub = String(subcategoryId || "");
  if (YOUTH_ALLOWED_EXTRA.includes(service + ":" + sub)) return true;
  if (!YOUTH_ALLOWED_SERVICES.includes(service)) return false;
  return !YOUTH_BLOCKED_SUBCATEGORIES.includes(service + ":" + sub);
}

const CLOCK = /(^|[^0-9])([01]?[0-9]|2[0-3])[:.]([0-5][0-9])(?![0-9])/g;

export function mentionsNightTime(when: string | null | undefined) {
  const text = String(when || "");
  for (const match of text.matchAll(CLOCK)) {
    const hour = Number(match[2]);
    if (hour >= YOUTH_NIGHT_START || hour < YOUTH_NIGHT_END) return true;
  }
  return false;
}

export type YouthJob = { serviceId?: string | null; subcategoryId?: string | null; when?: string | null; estHours?: number | null };

/** Swedish reason a 16-17-year-old may not take the job, or "" when it is fine. */
export function youthJobBlockReason(job: YouthJob, now = new Date()): string {
  if (!youthServiceAllowed(job.serviceId, job.subcategoryId)) {
    return "Det här uppdraget passar inte för unga hjälpare under 18 år (till exempel el, VVS, höjder, maskiner, kemikalier, tunga lyft eller körning).";
  }
  const when = String(job.when || "");
  if (mentionsNightTime(when)) return "Unga hjälpare under 18 år får inte arbeta mellan 22:00 och 06:00.";
  if (!new RegExp(CLOCK.source).test(when)) {
    const { hour } = stockholmParts(now);
    if (hour >= YOUTH_NIGHT_START || hour < YOUTH_NIGHT_END) return "Unga hjälpare under 18 år får inte arbeta mellan 22:00 och 06:00. Föreslå en tid efter 06:00.";
  }
  if ((Number(job.estHours) || 0) > YOUTH_DAY_MAX_HOURS) return "Unga hjälpare under 18 år får arbeta högst 8 timmar per dag.";
  return "";
}

/** Why this helper may not send an offer right now ("" = fine). Same order as the server. */
export function helperOfferBlock(
  me: { dob?: string | null; ageBand?: AgeBand; youthApproval?: YouthApprovalStatus | null },
  job: YouthJob,
  now = new Date(),
): string {
  const age = helperAge(me, now);
  if (age === "too_young") return TOO_YOUNG_MESSAGE;
  if (age !== "youth") return "";
  if (me.youthApproval !== "approved") return CONSENT_NEEDED_MESSAGE;
  return youthJobBlockReason(job, now);
}

export const YOUTH_TASKS_ALLOWED = [
  "Handla mat, ärenden och hämta paket",
  "Städning (inte fönsterputs eller ugnsrengöring)",
  "Lätt trädgårdsarbete: gräsklippning, lövräfsning, snöskottning, plantering",
  "Enkel montering: möbler, tavlor, gardiner",
  "Barnvakt, läxhjälp, sällskap, promenader, hundrastning och djurvakt",
  "Tillsyn av bostad och vattna växter",
  "Hjälp med dator, mobil, wifi och tv",
  "Cykelservice",
];
export const YOUTH_LIMITS = [
  "Inget arbete mellan 22:00 och 06:00",
  "Högst 8 timmar per dag och 40 timmar per vecka",
  "Bara som privatperson, inte med företag eller F-skatt",
];
