/** Client-side campaign rules. The server in stripe-api/lib/referral.js is the source of truth for money. */

export const REFERRAL_REWARD_KR = 10;
export const REFERRAL_CAP_KR = 990;
export const REFERRAL_MIN_WITHDRAW_KR = 50;
export const REFERRAL_POT_KR = 10000;
export const REFERRAL_STARTS_AT = "2026-12-13T00:00:00.000+01:00";
export const REFERRAL_ENDS_AT = "2027-01-11T23:59:59.000+01:00";

const REF_KEY = "velio-ref";
const DISMISS_PREFIX = "velio-referral-dismissed:";

export type ReferralWithdrawal = {
  id: string;
  amountKr: number;
  swishPhone: string;
  status: "pending" | "paid" | "rejected";
  createdAt: string;
};

export type ReferralSummary = {
  code: string;
  balanceKr: number;
  reservedKr: number;
  earnedKr: number;
  paidCount: number;
  pendingCount: number;
  withdrawnKr: number;
  rewardKr: number;
  capKr: number;
  remainingCapKr: number;
  minWithdrawalKr: number;
  potKr: number;
  remainingPotKr: number;
  startsAt: string;
  endsAt: string;
  open: boolean;
  withdrawals: ReferralWithdrawal[];
};

export function emptyReferral(code = ""): ReferralSummary {
  return {
    code,
    balanceKr: 0,
    reservedKr: 0,
    earnedKr: 0,
    paidCount: 0,
    pendingCount: 0,
    withdrawnKr: 0,
    rewardKr: REFERRAL_REWARD_KR,
    capKr: REFERRAL_CAP_KR,
    remainingCapKr: REFERRAL_CAP_KR,
    minWithdrawalKr: REFERRAL_MIN_WITHDRAW_KR,
    potKr: REFERRAL_POT_KR,
    remainingPotKr: REFERRAL_POT_KR,
    startsAt: REFERRAL_STARTS_AT,
    endsAt: REFERRAL_ENDS_AT,
    open: campaignOpen(),
    withdrawals: [],
  };
}

export function campaignOpen(now = new Date(), startsAt = REFERRAL_STARTS_AT, endsAt = REFERRAL_ENDS_AT) {
  const time = now.getTime();
  return time >= Date.parse(startsAt) && time <= Date.parse(endsAt);
}

export function normalizeSwishPhone(input: string) {
  let raw = String(input || "").trim().replace(/[\s-]/g, "");
  if (raw.startsWith("00")) raw = `+${raw.slice(2)}`;
  if (raw.startsWith("0")) raw = `+46${raw.slice(1)}`;
  else if (/^46\d+$/.test(raw)) raw = `+${raw}`;
  if (!/^\+467\d{8}$/.test(raw)) return "";
  return raw;
}

export function formatSwishPhone(input: string) {
  const e164 = normalizeSwishPhone(input);
  if (!e164) return "";
  const local = `0${e164.slice(3)}`;
  return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6, 8)} ${local.slice(8)}`;
}

export function referralShareUrl(code: string) {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "https://velio.nu").replace(/\/$/, "");
  const base = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  const origin = typeof window === "undefined" ? site : window.location.origin;
  return `${origin}${base}/?ref=${encodeURIComponent(code)}`;
}

export function krLabel(value: number) {
  return `${new Intl.NumberFormat("sv-SE").format(Math.max(0, Math.round(value)))} kr`;
}

export function rememberReferralParam(raw: string) {
  const value = raw.trim();
  if (!/^[A-Za-z0-9]{4,128}$/.test(value)) return;
  try {
    sessionStorage.setItem(REF_KEY, value.length <= 12 ? value.toLowerCase() : value);
  } catch {
    /* Private mode. The link still works if it stays in the address bar. */
  }
}

export function peekReferralCode() {
  try {
    return sessionStorage.getItem(REF_KEY) || "";
  } catch {
    return "";
  }
}

export function clearReferralCode() {
  try {
    sessionStorage.removeItem(REF_KEY);
  } catch {
    /* Ignore. */
  }
}

export function referralPopupDismissed(uid: string) {
  try {
    return localStorage.getItem(DISMISS_PREFIX + uid) === "1";
  } catch {
    return false;
  }
}

export function dismissReferralPopup(uid: string) {
  try {
    localStorage.setItem(DISMISS_PREFIX + uid, "1");
  } catch {
    /* Ignore. The Saldo tab stays available. */
  }
}
