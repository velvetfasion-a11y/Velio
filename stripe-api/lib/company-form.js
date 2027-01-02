/**
 * Swedish bolagsform for VELIO sellers.
 *
 * Organisationsnummer is 10 digits and uses the same Luhn check as personnummer.
 * There is no required "55" prefix.
 * - Legal entities (aktiebolag, handelsbolag, kommanditbolag, ekonomisk förening)
 *   have a third digit 2-9, so the number cannot be a birth date.
 * - Enskild firma uses the owner's personnummer (YYMMDD-XXXX, or YYYYMMDD-XXXX).
 *   The third digit is 0-1. Stripe Connect treats that as a sole proprietorship:
 *   identity.entity_type "individual" (v1 called this business_type "individual").
 */

export const COMPANY_FORMS = [
  { id: "aktiebolag", label: "Aktiebolag", entityType: "company" },
  { id: "enskild_firma", label: "Enskild firma", entityType: "individual" },
  { id: "handelsbolag", label: "Handelsbolag", entityType: "company" },
  { id: "kommanditbolag", label: "Kommanditbolag", entityType: "company" },
  { id: "ekonomisk_forening", label: "Ekonomisk förening", entityType: "company" },
];

const FORM_ALIASES = {
  aktiebolag: "aktiebolag",
  ab: "aktiebolag",
  enskild_firma: "enskild_firma",
  "enskild firma": "enskild_firma",
  enskild: "enskild_firma",
  individual: "enskild_firma",
  handelsbolag: "handelsbolag",
  hb: "handelsbolag",
  kommanditbolag: "kommanditbolag",
  kb: "kommanditbolag",
  ekonomisk_forening: "ekonomisk_forening",
  "ekonomisk förening": "ekonomisk_forening",
  "ekonomisk forening": "ekonomisk_forening",
};

/** 10-digit org/person number. A 12-digit value drops the century or the 16-prefix. */
export function orgCore(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length >= 12) return digits.slice(0, 12).slice(2);
  return digits.slice(0, 10);
}

export function canonicalCompanyForm(value) {
  const key = String(value || "").trim().toLowerCase();
  return FORM_ALIASES[key] || "";
}

export function isLegalEntityOrgNumber(orgNumber) {
  const core = orgCore(orgNumber);
  if (core.length !== 10) return false;
  return Number(core[2]) >= 2;
}

/** Personnummer-shaped organisationsnummer (enskild firma). Not a 55-prefix check. */
export function isPersonnummerShaped(orgNumber) {
  const core = orgCore(orgNumber);
  if (core.length !== 10) return false;
  return Number(core[2]) <= 1;
}

/**
 * Stripe identity.entity_type. A personnummer-shaped org number is always an
 * individual, even if the seller also picked aktiebolag by mistake. An explicit
 * enskild firma is an individual even before the number is saved.
 */
export function entityTypeFor(user) {
  if (!user) return "individual";
  if (isLegalEntityOrgNumber(user.orgNumber)) return "company";
  if (isPersonnummerShaped(user.orgNumber)) return "individual";
  const form = canonicalCompanyForm(user.companyForm);
  if (form === "enskild_firma") return "individual";
  if (form) return "company";
  const type = String(user.accountType || user.sellerKind || "").toLowerCase();
  const declaredCompany = type === "business" || type === "company";
  if (declaredCompany && !String(user.orgNumber || "").trim()) return "company";
  return "individual";
}
