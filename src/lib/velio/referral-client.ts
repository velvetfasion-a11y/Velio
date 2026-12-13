import { paymentsApiBase } from "@/lib/stripe/config";
import { firebaseAuth } from "@/lib/firebase/client";
import {
  clearReferralCode,
  emptyReferral,
  peekReferralCode,
  type ReferralSummary,
} from "@/lib/velio/referral";

type Listener = () => void;

let summary: ReferralSummary = emptyReferral();
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener();
}

export function referralSummary() {
  return summary;
}

export function subscribeReferral(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function applyReferralSummary(next: ReferralSummary) {
  summary = next;
  emit();
}

export function applyReferralUser(data: Record<string, unknown>, uid: string) {
  const num = (key: string, current: number) =>
    typeof data[key] === "number" && Number.isFinite(data[key] as number) ? (data[key] as number) : current;
  const code = typeof data.referralCode === "string" && data.referralCode ? data.referralCode : summary.code || uid;
  const earned = num("referralEarnedKr", summary.earnedKr);
  summary = {
    ...summary,
    code,
    balanceKr: num("referralBalanceKr", summary.balanceKr),
    reservedKr: num("referralReservedKr", summary.reservedKr),
    earnedKr: earned,
    paidCount: num("referralPaidCount", summary.paidCount),
    pendingCount: num("referralPendingCount", summary.pendingCount),
    withdrawnKr: num("referralWithdrawnKr", summary.withdrawnKr),
    remainingCapKr: Math.max(0, summary.capKr - earned),
  };
  emit();
}

export async function postReferral(body: Record<string, string>) {
  const base = paymentsApiBase();
  if (!base) throw new Error("Betaltjänsten är inte kopplad ännu");
  const token = await firebaseAuth().currentUser?.getIdToken();
  if (!token) throw new Error("Logga in igen");
  const response = await fetch(`${base}/api/support/referral`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as ReferralSummary & { error?: string; attached?: boolean; attachError?: string };
  if (!response.ok) throw new Error(data.error || "Något gick fel");
  return data;
}

export async function syncReferralAccount() {
  const code = peekReferralCode();
  try {
    const data = await postReferral({ action: "ensure", ...(code ? { code } : {}) });
    applyReferralSummary({
      code: data.code,
      balanceKr: data.balanceKr,
      reservedKr: data.reservedKr,
      earnedKr: data.earnedKr,
      paidCount: data.paidCount,
      pendingCount: data.pendingCount,
      withdrawnKr: data.withdrawnKr,
      rewardKr: data.rewardKr,
      capKr: data.capKr,
      remainingCapKr: data.remainingCapKr,
      minWithdrawalKr: data.minWithdrawalKr,
      potKr: data.potKr,
      remainingPotKr: data.remainingPotKr,
      startsAt: data.startsAt,
      endsAt: data.endsAt,
      open: data.open,
      withdrawals: Array.isArray(data.withdrawals) ? data.withdrawals : [],
    });
    if (data.attached || data.attachError) clearReferralCode();
    return summary;
  } catch {
    return summary;
  }
}

export async function markReferralNotificationRead(id: string) {
  if (!id.startsWith("ref_")) return;
  const { doc, updateDoc } = await import("firebase/firestore");
  const { firebaseDb } = await import("@/lib/firebase/client");
  await updateDoc(doc(firebaseDb(), "userNotifications", id), { read: true }).catch(() => undefined);
}

export async function requestReferralWithdrawal(phone: string) {
  const data = await postReferral({ action: "withdraw", phone });
  await syncReferralAccount();
  return data;
}
