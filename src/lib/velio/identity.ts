/**
 * What other people see of an account (publicIdentity/{uid}, written by velio-api only).
 * shortName is "Anna S." from the Stripe Identity (or BankID) name, or the first name only while unverified.
 * The full legal name is shown only to the two sides of a paid booking (jobs/{id}/private/parties) and on the invoice.
 */

export type PublicIdentity = {
  uid: string;
  shortName: string;
  /** shortName, or the company name for a legal entity. */
  publicName: string;
  verified: boolean;
  kind: "private" | "company";
  companyName?: string;
  orgNumber?: string;
  /** ISO date, YYYY-MM-DD. */
  memberSince: string;
  completedJobs: number;
  /** What customers gave this person as a helper. */
  ratingAvg: number;
  ratingCount: number;
  /** What workers gave this person as a customer. The only thing shown about a customer besides the name. */
  customerRatingAvg: number;
  customerRatingCount: number;
};

export type BookingParties = { customerName: string; workerName: string };

const MONTHS = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];

function words(value: string | null | undefined) {
  return (value ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
}

const PLACEHOLDER = /@|bankid|google-användare|apple-användare|^användare$|^velio$|^kund$|^kontakt$/i;

/** First word of what a person typed, capitalised. Empty for mailbox-like or placeholder text. */
export function firstNameOf(value: string | null | undefined) {
  const text = words(value).join(" ");
  if (!text || PLACEHOLDER.test(text)) return "";
  const word = words(text)[0].replace(/^[^\p{L}]+|[^\p{L}\p{M}'’-]+$/gu, "").slice(0, 40);
  return word ? unshout(word.charAt(0).toLocaleUpperCase("sv-SE") + word.slice(1)) : "";
}

/** "OSAUWENSE R." -> "Osauwense R.". Names are never shown in capitals; mixed case stays as typed. */
export function unshout(name: string) {
  return name
    .split(" ")
    .map((word) =>
      word
        .split("-")
        .map((part) => {
          const letters = part.replace(/[^\p{L}]/gu, "");
          if (letters.length < 2 || letters !== letters.toLocaleUpperCase("sv-SE") || letters === letters.toLocaleLowerCase("sv-SE")) return part;
          return part.charAt(0) + part.slice(1).toLocaleLowerCase("sv-SE");
        })
        .join("-"),
    )
    .join(" ");
}

export function identityFromData(uid: string, data: Record<string, unknown>): PublicIdentity {
  const text = (value: unknown, max = 120) => (typeof value === "string" ? value.slice(0, max) : "");
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const shortName = unshout(text(data.shortName, 60)) || "Medlem";
  const kind = data.kind === "company" ? "company" : "private";
  return {
    uid,
    shortName,
    publicName: (kind === "company" ? text(data.publicName, 120) : unshout(text(data.publicName, 120))) || shortName,
    verified: data.verified === true,
    kind,
    ...(kind === "company" && text(data.companyName) ? { companyName: text(data.companyName) } : {}),
    ...(kind === "company" && text(data.orgNumber, 12) ? { orgNumber: text(data.orgNumber, 12) } : {}),
    memberSince: text(data.memberSince, 10),
    completedJobs: Math.max(0, Math.round(num(data.completedJobs))),
    ratingAvg: num(data.ratingAvg),
    ratingCount: Math.max(0, Math.round(num(data.ratingCount))),
    customerRatingAvg: num(data.customerRatingAvg),
    customerRatingCount: Math.max(0, Math.round(num(data.customerRatingCount))),
  };
}

/** "4,8 (5)". Empty until somebody has rated. Never "0,0 (0)". */
export function ratingSummary(avg: number, count: number) {
  if (!count || !avg) return "";
  return avg.toLocaleString("sv-SE", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " (" + count + ")";
}

/** What workers think of this person as a customer, for a request card: "★ 4,8 (5)". */
export function customerRatingLabel(identity: Pick<PublicIdentity, "customerRatingAvg" | "customerRatingCount"> | null | undefined) {
  const text = identity ? ratingSummary(identity.customerRatingAvg, identity.customerRatingCount) : "";
  return text ? "★ " + text : "";
}

/** "Medlem sedan mars 2026". Empty when unknown. */
export function memberSinceLabel(iso: string | null | undefined) {
  const match = /^(\d{4})-(\d{2})/.exec(iso ?? "");
  if (!match) return "";
  const month = MONTHS[Number(match[2]) - 1];
  return month ? "Medlem sedan " + month + " " + match[1] : "";
}

export function completedJobsLabel(count: number) {
  if (count <= 0) return "Inga avslutade uppdrag än";
  return count === 1 ? "1 avslutat uppdrag" : count + " avslutade uppdrag";
}

/** "010-1234567" style org numbers: 556703-7485. */
export function formatOrgNumber(value: string | null | undefined) {
  const digits = (value ?? "").replace(/\D/g, "").slice(-10);
  return digits.length === 10 ? digits.slice(0, 6) + "-" + digits.slice(6) : "";
}
