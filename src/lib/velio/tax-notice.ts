/**
 * Tax notice for helpers (Julia, 2 Jan 2027): when a helper's earnings from VELIO in a calendar year reach
 * 1 000 kr, Business home shows a notice that the income may need to be declared, with a short visual guide.
 *
 * Research (skatteverket.se, "Sälja tjänster"):
 *  - Gigs done now and then without a company are income of employment (inkomst av tjänst), not hobby.
 *  - Under 1 000 kr from one payer in a year: point 1.5. 1 000–9 999 kr from a private person: bilaga T1 + point 1.6.
 *    10 000 kr or more from one private person, or 1 000 kr or more from a business: point 1.1.
 *  - You must declare when your total income for the year reaches the declaration limit (25 042 kr for 2026,
 *    25 211 kr for 2027), or when Skatteverket has sent you a declaration.
 *  - Platforms report sellers' income to Skatteverket (DAC7, KU90 for personal services), visible in "Mina inkomstuppgifter".
 *  - Platforms do not withhold preliminary tax.
 * 1 000 kr is therefore the point where the reporting rules change (egenavgifter, T1), so it is the first reminder.
 */

export const TAX_NOTICE_THRESHOLD_KR = 1000;

export type HelperEarning = {
  id: string;
  /** Amount credited to the helper, in kr (after VELIO's fee). */
  amountKr: number;
  /** ms since epoch. */
  atMs: number;
};

export const TAX_GUIDE_ROUTE = "tax-guide";
export const TAX_NOTE_PREFIX = "tax-notice-";

export function taxNoteId(year: number) {
  return TAX_NOTE_PREFIX + year;
}

export function isTaxNoteId(id: string | undefined | null) {
  return typeof id === "string" && id.startsWith(TAX_NOTE_PREFIX);
}

/** Sum of the helper's credited earnings in a calendar year (local time). */
export function earningsInYear(earnings: readonly HelperEarning[] | undefined, year: number) {
  if (!Array.isArray(earnings)) return 0;
  let sum = 0;
  for (const item of earnings) {
    if (!item || !(item.amountKr > 0) || !(item.atMs > 0)) continue;
    if (new Date(item.atMs).getFullYear() === year) sum += item.amountKr;
  }
  return Math.round(sum * 100) / 100;
}

/**
 * Last day to file the income declaration for an income year: 2 May the year after, moved to the next weekday
 * when 2 May is a Saturday or Sunday (2027: Sunday, so 3 May 2027).
 */
export function declarationDeadline(incomeYear: number) {
  const year = incomeYear + 1;
  const date = new Date(year, 4, 2);
  const day = date.getDay();
  if (day === 6) date.setDate(4);
  else if (day === 0) date.setDate(3);
  return { date, label: date.getDate() + " maj " + year };
}

export type TaxNoticeTarget = {
  /** Income year the notice is about. */
  year: number;
  totalKr: number;
};

/**
 * Which income year the notice should talk about, or null when nothing is due.
 * From January until the filing deadline, last year's income comes first (that is the declaration due now).
 * Otherwise this year's income, once it reaches the threshold.
 */
export function taxNoticeTarget(earnings: readonly HelperEarning[] | undefined, now = new Date()): TaxNoticeTarget | null {
  const year = now.getFullYear();
  const previous = year - 1;
  const previousTotal = earningsInYear(earnings, previous);
  if (previousTotal >= TAX_NOTICE_THRESHOLD_KR) {
    const end = declarationDeadline(previous).date;
    const endOfDay = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999);
    if (now.getTime() <= endOfDay.getTime()) return { year: previous, totalKr: previousTotal };
  }
  const total = earningsInYear(earnings, year);
  if (total >= TAX_NOTICE_THRESHOLD_KR) return { year, totalKr: total };
  return null;
}

const dismissKey = (uid: string, year: number) => "velio-tax-notice:" + uid + ":" + year;

export function isTaxNoticeDismissed(uid: string | null | undefined, year: number) {
  if (!uid || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(dismissKey(uid, year)) === "1";
  } catch {
    return false;
  }
}

export function dismissTaxNotice(uid: string | null | undefined, year: number) {
  if (!uid || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(dismissKey(uid, year), "1");
  } catch {
    // Storage blocked: the notice may show again next time.
  }
  window.dispatchEvent(new Event("velio-tax-notice-change"));
}

export function formatKr(value: number) {
  return Math.round(value).toLocaleString("sv-SE") + " kr";
}

export const TAX_LINKS = {
  skatteverket: "https://www.skatteverket.se",
  guide: "https://www.skatteverket.se/privat/skatter/arbeteochinkomst/inkomster/tjansteruppdragochgigs/guidedeklarerafortjansterochgig.4.6bef7d451695d90def4495c.html",
  sellServices: "https://www.skatteverket.se/privat/skatter/arbeteochinkomst/inkomster/tjansteruppdragochgigs/saljatjanster.4.6bef7d451695d90def448f6.html",
  incomeInfo: "https://www.skatteverket.se/privat/skatter/arbeteochinkomst/loggainochsedinainkomstuppgifter.4.35c34f651660af3747c4df0.html",
  whoDeclares: "https://www.skatteverket.se/privat/deklaration/vemskadeklarera.4.2b543913a42158acf800013571.html",
  platforms: "https://www.skatteverket.se/privat/skatter/arbeteochinkomst/inkomster/saljaochhyrautpanatet.4.48cfd212185efbb440b62ba.html",
} as const;

export const TAX_TEXT = {
  title: "Dags att tänka på skatten",
  body: "Du har tjänat över 1 000 kr via VELIO i år. Du kan behöva deklarera inkomsten.",
  bodyPrevious: (year: number) => "Du tjänade över 1 000 kr via VELIO under " + year + ". Du kan behöva deklarera inkomsten.",
  ok: "Okej",
  guide: "Visa hur jag deklarerar",
  noteTitle: "Dags att tänka på skatten",
  noteBody: (year: number, total: string) => "Dina intäkter från VELIO " + year + ": " + total + ". Se hur du deklarerar.",
} as const;
