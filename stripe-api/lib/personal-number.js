import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

// Ported from origin/cursor/idura-bankid-login-5d5f src/lib/velio/personal-number.ts.
// AES-256-GCM for the stored value, HMAC-SHA256 for lookups. Never log the input.

export class PiiConfigError extends Error {
  constructor(message) {
    super(message);
    this.status = 503;
    this.code = "pii_not_configured";
  }
}

const MIN_SECRET_LENGTH = 32;

/**
 * VELIO_PN_SECRET (at least 32 characters) keys both the cipher and the lookup hash.
 * Every environment refuses to run BankID without it. There is no fallback key.
 * Never rotate without re-encrypting identityPrivate (old values become unreadable).
 */
export function personalNumberSecret() {
  const secret = String(process.env.VELIO_PN_SECRET || "");
  if (secret.length >= MIN_SECRET_LENGTH) return secret;
  if (secret) throw new PiiConfigError("VELIO_PN_SECRET är för kort (minst 32 tecken).");
  throw new PiiConfigError("BankID är inte färdigkonfigurerat (VELIO_PN_SECRET saknas).");
}

export function piiConfigured() {
  try {
    personalNumberSecret();
    return true;
  } catch {
    return false;
  }
}

/** Swedish personnummer / samordningsnummer as 12 digits (YYYYMMDDNNNN), or null. */
export function normalizePersonalNumber(value, now = new Date()) {
  if (!value) return null;
  const digits = String(value).replace(/\D/g, "");
  if (digits.length === 12) return digits;
  if (digits.length !== 10) return null;
  // 10-digit form: a "+" separator means 100 years or older.
  const plus = String(value).includes("+");
  const yy = Number(digits.slice(0, 2));
  const thisYear = now.getUTCFullYear();
  let century = Math.floor(thisYear / 100) * 100;
  if (century + yy > thisYear) century -= 100;
  if (plus) century -= 100;
  return `${century + yy}${digits.slice(2)}`;
}

function encryptionKey(secret) {
  return createHash("sha256").update(`velio-pn-enc:${secret}`).digest();
}

export function encryptPersonalNumber(personalNumber, secret = personalNumberSecret()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  const enc = Buffer.concat([cipher.update(personalNumber, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

export function decryptPersonalNumber(payload, secret = personalNumberSecret()) {
  const [version, ivB64, tagB64, dataB64] = String(payload).split(".");
  if (version !== "v1" || !ivB64 || !tagB64 || !dataB64) throw new Error("invalid_personal_number_enc");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(secret), Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const plain = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
  const normalized = normalizePersonalNumber(plain);
  if (!normalized) throw new Error("invalid_personal_number_enc");
  return normalized;
}

export function personalNumberLookupHash(personalNumber, secret = personalNumberSecret()) {
  return createHmac("sha256", secret).update(`velio-pn:${personalNumber}`).digest("hex");
}

/** Birth date from a 12-digit number. Samordningsnummer add 60 to the day. */
export function birthDateFromPersonalNumber(pn12) {
  if (!pn12 || pn12.length !== 12) return null;
  const year = Number(pn12.slice(0, 4));
  const month = Number(pn12.slice(4, 6));
  let day = Number(pn12.slice(6, 8));
  if (day > 60) day -= 60;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null;
  return { year, month, day, iso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
}

function stockholmToday(now) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now)
    .reduce((acc, part) => ({ ...acc, [part.type]: Number(part.value) }), {});
  return { year: parts.year, month: parts.month, day: parts.day };
}

export function ageOn(birth, now = new Date()) {
  const today = stockholmToday(now);
  let age = today.year - birth.year;
  if (today.month < birth.month || (today.month === birth.month && today.day < birth.day)) age -= 1;
  return age;
}

/** adult (18+) | youth_16_17 | minor_13_15 | under_13. Null when the number cannot be read. */
export function ageBandFor(birth, now = new Date()) {
  if (!birth) return null;
  const age = ageOn(birth, now);
  if (age < 0 || age > 130) return null;
  if (age >= 18) return "adult";
  if (age >= 16) return "youth_16_17";
  if (age >= 13) return "minor_13_15";
  return "under_13";
}

/** Luhn check digit over the 10-digit form (YYMMDDNNN + check digit). */
export function luhnValid(tenDigits) {
  const digits = String(tenDigits || "");
  if (!/^\d{10}$/.test(digits)) return false;
  let sum = 0;
  for (let index = 0; index < 10; index += 1) {
    let value = Number(digits[index]) * (index % 2 === 0 ? 2 : 1);
    if (value > 9) value -= 9;
    sum += value;
  }
  return sum % 10 === 0;
}

/**
 * VE-36: a personnummer or samordningsnummer typed by the helper ("19900531-1234", "199005311234",
 * "900531-1234"). Returns { pn12, display: "ÅÅÅÅMMDD-XXXX", birth } or null when the date or the
 * Luhn check digit is wrong. Never log the input.
 */
export function parseSwedishPersonalNumber(value, now = new Date()) {
  const pn12 = normalizePersonalNumber(value, now);
  if (!pn12) return null;
  if (!luhnValid(pn12.slice(2))) return null;
  const birth = birthDateFromPersonalNumber(pn12);
  if (!birth) return null;
  if (birth.year < 1900) return null;
  return { pn12, display: pn12.slice(0, 8) + "-" + pn12.slice(8), birth };
}
