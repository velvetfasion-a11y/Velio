/** Profile completeness card: which missing item a tap should open. */

export type ProfileItemKey = "name" | "avatar" | "phone" | "email" | "identity";

export type ProfileCheck = { key: ProfileItemKey; label: string; ok: boolean; note?: string };

/** The first item that is still missing, in the order shown on the card. */
export function firstMissing(checks: ProfileCheck[]): ProfileItemKey | null {
  return checks.find((item) => !item.ok)?.key ?? null;
}

/**
 * Swedish mobile number, written reasonably: 07X XXX XX XX, +46 7X…, 0046 7X… or 46 7X….
 * Spaces, dashes and parentheses are ignored. Swedish mobile numbers start with 070, 072, 073, 076 or 079.
 */
export function isSwedishMobile(input: string): boolean {
  const compact = input.replace(/[\s\-().]/g, "");
  let national: string | null = null;
  if (/^07\d{8}$/.test(compact)) national = compact;
  else if (/^(?:\+46|0046|46)7\d{8}$/.test(compact)) national = "0" + compact.replace(/^(?:\+46|0046|46)/, "");
  if (!national) return false;
  return /^07[02369]/.test(national);
}

export const SWEDISH_MOBILE_ERROR = "Skriv ett svenskt mobilnummer, till exempel 070 123 45 67";

/** Where the user came from when a completeness row opened Inställningar or the photo picker. */
export type ProfileIntent = { field: "name" | "phone" | "email" | null; returnToProfile: boolean };
let intent: ProfileIntent = { field: null, returnToProfile: false };

export function setProfileIntent(next: Partial<ProfileIntent>) {
  intent = { ...intent, ...next };
}

export function takeProfileIntent(): ProfileIntent {
  const current = intent;
  intent = { field: null, returnToProfile: false };
  return current;
}

/** Read without clearing, so a repeated effect run (React Strict Mode) still sees it. */
export function peekProfileIntent(): ProfileIntent {
  return intent;
}
