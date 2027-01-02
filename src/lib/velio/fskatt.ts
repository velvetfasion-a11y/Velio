/**
 * F-skatt badge and customer employer heads-up (Julia, 2 Jan 2027).
 *
 * Research (skatteverket.se):
 *  - "Anlita en privatperson": a private person who pays one private person with A-skatt 10 000 kr or more in a year
 *    must always withhold tax and pay arbetsgivaravgifter, and can use the förenklad arbetsgivardeklaration.
 *    From 1 000 to 9 999 kr the recipient pays their own tax and egenavgifter; the customer files a KU10.
 *  - "Belopp och procent 2027": arbetsgivaravgift 31,42 % (born 1960–2003 and 2009 or later), 10,21 % (born 1938–1959),
 *    20,81 % for born 2004–2008 on up to 25 000 kr/month (payments 1 Apr 2026 – 30 Sep 2027).
 *  - SKV 448: the förenklad arbetsgivardeklaration and the payment must reach Skatteverket by the 12th of the month
 *    after the month of payment. If the performer has F-skatt, the customer does nothing.
 *  - Rättslig vägledning "Villkor för rot- och rutavdrag": the fakturamodell requires the performer to have F-skatt.
 */
import { create } from "zustand";
import type { PostedJob } from "@/lib/velio/store";

export const EMPLOYER_THRESHOLD_KR = 10000;
/** Full arbetsgivaravgift 2027. */
export const EMPLOYER_FEE_RATE = 0.3142;

export const FSKATT_LINKS = {
  hirePrivate: "https://www.skatteverket.se/anlitaenprivatperson",
  simplified: "https://www.skatteverket.se/privat/etjansterochblanketter/blanketterbroschyrer/broschyrer/info/448.4.39f16f103821c58f680007845.html",
  check: "https://skatteverket.se/hamtaforetagsinfo",
  apply: "https://www.skatteverket.se/foretag/drivaforetag/startaochregistrera/fochfaskatt.4.58d555751259e4d661680006355.html",
  skatteverket: "https://www.skatteverket.se",
  ocr: "https://www.skatteverket.se/ocr",
} as const;

export const FSKATT_TEXT = {
  badge: "F-skatt",
  toggle: "Jag har F-skatt",
  toggleHint: "Kunder ser en grön F-skatt-märkning på din profil.",
  numberLabel: "Org.nr eller personnummer",
  numberHint: "Visas aldrig för kunder. Kunder kan själva kontrollera hos Skatteverket.",
  numberInvalid: "Skriv org.nr eller personnummer med 10 siffror",
  verify: "Kontrollera F-skatt hos Skatteverket",
  cardTitle: "Arbetsgivaravgift kan tillkomma",
  cardBody:
    "Betalar du en hjälpare utan F-skatt 10\u00a0000 kr eller mer per år blir du arbetsgivare och betalar ca 31 % i avgift till Skatteverket.",
  how: "Så gör du",
  showFskatt: "Visa hjälpare med F-skatt",
  guideTitle: "Så gör du som arbetsgivare",
  filterChip: "Bara hjälpare med F-skatt",
  helperTip: "Tips: med F-skatt blir du billigare att anlita",
  disclaimer: "Allmän information, inte personlig skatterådgivning.",
} as const;

/** Digits only, 12-digit form reduced to 10. */
export function normalizeTaxNumber(value: string) {
  const digits = (value || "").replace(/\D/g, "");
  if (digits.length === 12) return digits.slice(2);
  return digits;
}

export function isValidTaxNumber(value: string) {
  return /^\d{10}$/.test(normalizeTaxNumber(value));
}

export function formatTaxNumber(value: string) {
  const d = normalizeTaxNumber(value);
  return d.length === 10 ? d.slice(0, 6) + "-" + d.slice(6) : d;
}

type PaidLike = Pick<PostedJob, "id" | "ownerId" | "workerId" | "assignedWorkerId" | "price" | "paymentStatus" | "paidAt" | "updatedAt" | "completedAt" | "status">;

const PAID_STATUSES = new Set(["succeeded", "partially_refunded", "disputed"]);

function jobIsPaid(job: PaidLike) {
  if (job.paymentStatus) return PAID_STATUSES.has(job.paymentStatus);
  return Boolean(job.paidAt);
}

/**
 * What this customer has already paid this helper for work in the calendar year (job prices, kr).
 * Uses the customer's own jobs (jobs where ownerId is the customer), which the app already loads.
 */
export function paidToHelperInYear(
  jobs: readonly PaidLike[] | undefined,
  customerId: string | null | undefined,
  helperId: string | null | undefined,
  year: number,
  excludeJobId?: string,
) {
  if (!Array.isArray(jobs) || !customerId || !helperId) return 0;
  let sum = 0;
  for (const job of jobs) {
    if (!job || job.ownerId !== customerId) continue;
    const worker = job.workerId || job.assignedWorkerId;
    if (worker !== helperId) continue;
    if (excludeJobId && job.id === excludeJobId) continue;
    if (!jobIsPaid(job)) continue;
    const at = job.paidAt || job.completedAt || job.updatedAt || 0;
    if (!at || new Date(at).getFullYear() !== year) continue;
    if (job.price > 0) sum += job.price;
  }
  return Math.round(sum);
}

export function employerFeeKr(amountKr: number) {
  return Math.round(Math.max(0, amountKr) * EMPLOYER_FEE_RATE);
}

export function formatKr(value: number) {
  return Math.round(value).toLocaleString("sv-SE") + " kr";
}

/* ───────────── Shared UI state: employer guide + "only F-skatt" browse filter ───────────── */

type FskattUi = {
  guide: { totalKr: number; helperName: string } | null;
  onlyFskatt: boolean;
  openGuide: (totalKr: number, helperName: string) => void;
  closeGuide: () => void;
  setOnlyFskatt: (value: boolean) => void;
};

export const useFskattUi = create<FskattUi>((set) => ({
  guide: null,
  onlyFskatt: false,
  openGuide: (totalKr, helperName) => set({ guide: { totalKr, helperName } }),
  closeGuide: () => set({ guide: null }),
  setOnlyFskatt: (value) => set({ onlyFskatt: value }),
}));
