/**
 * The legal entity behind VELIO, in ONE place. Used by the terms and privacy pages and the in-app legal text.
 * Rensé Advisory is an enskild firma, so the org number is the owner's personnummer-based number.
 * TODO(Julia): fill in ORG_NR (never show it publicly if it is the personnummer). Empty values are left out of the text, nothing else needs to change.
 */
export const COMPANY_NAME = "Rensé Advisory";
export const COMPANY_FORM = "enskild firma";
/** Organisationsnummer, for example "XXXXXX-XXXX". Leave empty until it is confirmed. */
export const ORG_NR = "";
/** Postal address, for example "Gatan 1, 123 45 Staden". Leave empty until it is confirmed. */
export const ADDRESS = "Brommagatan 8, 872 30 Kramfors";
/** VELIO's own support address (Zoho mail on velio.nu). If emptied, no email is shown anywhere and the in-app Hjälp & support route is used. */
export const SUPPORT_EMAIL = "contact@velio.nu";
export const SUPPORT_IN_APP = "Hjälp & support i appen (Profil)";
/** Version recorded on the user's account when they accept at sign-up. */
export const TERMS_VERSION = "2026-12-17";
export const LEGAL_UPDATED = "17 december 2026";

/** The email as a plain string, or "" when not set. */
export function supportEmail() {
  return SUPPORT_EMAIL.trim();
}

/** "Hjälp & support i appen (Profil)" plus " eller x@velio.nu" when the email is set. */
export function supportText() {
  return supportEmail() ? `${SUPPORT_IN_APP} eller ${supportEmail()}` : SUPPORT_IN_APP;
}

/** "Rensé Advisory (enskild firma), org.nr 000000-0000, Adress 1". Only the filled parts are shown. */
export function companyLine() {
  const parts = [`${COMPANY_NAME} (${COMPANY_FORM})`];
  if (ORG_NR.trim()) parts.push(`org.nr ${ORG_NR.trim()}`);
  if (ADDRESS.trim()) parts.push(ADDRESS.trim());
  return parts.join(", ");
}
