/**
 * Worker wallet: what can be withdrawn from the Connect account and the withdrawal itself.
 * - walletBalance: available/pending (kr) on the worker's connected account plus the payout account (last 4).
 * - planWithdrawal: amount + method -> öre math. Direkt costs 15 kr + 1,5 % of the amount (rounded-up to whole kr), taken from the amount sent.
 * - createWithdrawal: one Stripe payout (standard or instant) on the connected account, recorded in payouts/.
 *   Direkt: after the payout, the fee is pulled to the platform with a Stripe Account Debit
 *   (charges.create with source = the connected account). Supported because VELIO is the
 *   losses_collector for its Express accounts and both sides are in SE (SEPA region).
 * Payouts are manual, so the worker decides when money leaves VELIO.
 */
import { FieldValue } from "firebase-admin/firestore";
import { refreshConnectStatus } from "./connect-account.js";
import { upsertAlert } from "./alerts.js";
import { releaseDuePayoutsForWorker, creditedPendingForWorker, WITHDRAW_LOCK_MESSAGE } from "./payouts.js";
import { assertAdult } from "./adult-only.js";
import { randomUUID } from "node:crypto";

// Direkt fee: 15 kr + 1,5 % of the withdrawal, rounded-up to whole kr. Covers Stripe's cost for an
// instant payout to a connected account (0,25 % + 5 kr per payout + 1 % Instant Payouts = 1,25 % + 5 kr).
// The app shows the same formula (src/lib/velio/wallet.ts); this server value is what gets deducted.
export const INSTANT_FEE_BASE_SEK = 15;
export const INSTANT_FEE_PERCENT = 1.5;
export function instantFeeSek(amountSek) {
  // Integer math in half-öre so 1,5 % never hits floating-point rounding.
  // öre, doubled to stay in integers: 2 x (1500 + 1,5 x amount)
  const twiceOre = INSTANT_FEE_BASE_SEK * 200 + 3 * amountSek;
  return Math.ceil(twiceOre / 200);
}
export const MAX_WITHDRAWAL_SEK = 1_000_000;

function httpError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function sumSek(rows) {
  return (rows || []).filter((row) => String(row.currency || "").toLowerCase() === "sek").reduce((total, row) => total + (Number(row.amount) || 0), 0);
}

/** Payout account shown to the worker. Prefers the default for SEK. */
export function pickPayoutAccount(list) {
  const rows = Array.isArray(list) ? list : [];
  const best = rows.find((row) => row.default_for_currency) || rows[0];
  if (!best) return { last4: "", kind: "", bankName: "" };
  return {
    last4: String(best.last4 || ""),
    kind: best.object === "card" ? "card" : "bank",
    bankName: String(best.bank_name || best.brand || ""),
  };
}

export function planWithdrawal({ amountSek, method }) {
  const amount = Number(amountSek);
  if (!Number.isInteger(amount) || amount <= 0) throw httpError("Ange ett belopp i hela kronor");
  if (amount > MAX_WITHDRAWAL_SEK) throw httpError("Beloppet är för stort");
  if (method !== "standard" && method !== "instant") throw httpError("Välj hur du vill ta ut pengarna");
  const grossOre = amount * 100;
  const feeOre = method === "instant" ? instantFeeSek(amount) * 100 : 0;
  const netOre = grossOre - feeOre;
  if (netOre <= 0) throw httpError("Beloppet måste vara högre än avgiften");
  return { method, grossOre, feeOre, netOre };
}

/**
 * Account Debit: moves the Direkt fee from the worker's Stripe balance to the platform.
 * Idempotent per withdrawal request, so a retried request never takes the fee twice.
 * Never throws: the payout already left, so a failure is recorded and raised as an alert.
 */
export async function collectInstantFee({ db, stripe, uid, accountId, payoutId, feeOre, key }) {
  if (!feeOre) return { feeStatus: "none", feePaymentId: "" };
  try {
    const debit = await stripe.charges.create(
      {
        amount: feeOre,
        currency: "sek",
        source: accountId,
        description: "VELIO avgift direktutbetalning",
        metadata: { velioUid: uid, payoutId, kind: "instant_payout_fee" },
      },
      { idempotencyKey: "instant-fee:" + uid + ":" + key },
    );
    return { feeStatus: "collected", feePaymentId: String(debit?.id || "") };
  } catch (error) {
    await upsertAlert(db, {
      key: "instant_fee_failed:" + payoutId,
      type: "instant_fee_failed",
      severity: "warning",
      title: "Avgift för direktutbetalning kunde inte dras",
      body: feeOre / 100 + " kr från " + accountId + " (" + payoutId + "): " + (error?.message || "okänt fel"),
    }).catch(() => undefined);
    return { feeStatus: "failed", feePaymentId: "" };
  }
}

export async function walletBalance({ db, stripe, uid, now = Date.now() }) {
  const status = await refreshConnectStatus({ db, stripe, uid });
  const base = {
    accountId: status.accountId,
    connected: false,
    onboardingStatus: status.missing ? "none" : status.stripeOnboardingStatus,
    accountState: status.stripeAccountState,
    available: 0,
    pending: 0,
    last4: "",
    accountKind: "",
    bankName: "",
    credited: 0,
    balance: 0,
    locked: 0,
    lockedUntil: null,
  };
  if (status.missing || status.stripeOnboardingStatus !== "complete") {
    // Not connected yet: paid jobs still show in Saldo (they transfer once the account is ready and 30 minutes have passed).
    const credit = await creditedPendingForWorker(db, uid, now).catch(() => ({ creditedOre: 0, lockedOre: 0, nextUnlockAt: null }));
    const credited = Math.floor(credit.creditedOre / 100);
    return { ...base, credited, balance: credited, locked: Math.floor(credit.lockedOre / 100), lockedUntil: credit.nextUnlockAt };
  }
  // Release any of this worker's paid jobs whose 30-minute hold has elapsed before reading their balance.
  await releaseDuePayoutsForWorker(uid, now, { db, stripe }).catch(() => []);
  const opts = { stripeAccount: status.accountId };
  const [balance, account, externals] = await Promise.all([
    stripe.balance.retrieve(opts),
    stripe.accounts.retrieve(status.accountId),
    stripe.accounts.listExternalAccounts(status.accountId, { limit: 5 }).catch(() => ({ data: [] })),
  ]);
  // The worker withdraws when they choose to, so money must not leave on Stripe's own schedule.
  if (account?.settings?.payouts?.schedule?.interval && account.settings.payouts.schedule.interval !== "manual") {
    await stripe.accounts
      .update(status.accountId, { settings: { payouts: { schedule: { interval: "manual" } } } })
      .catch(() => undefined);
  }
  const payoutAccount = pickPayoutAccount(externals?.data?.length ? externals.data : account?.external_accounts?.data);
  // Paid jobs not transferred yet count toward Saldo immediately; withdrawal stays locked for 30 minutes after each payment.
  const credit = await creditedPendingForWorker(db, uid, now).catch(() => ({ creditedOre: 0, lockedOre: 0, nextUnlockAt: null }));
  const availableKr = Math.floor(sumSek(balance.available) / 100);
  const pendingKr = Math.floor(sumSek(balance.pending) / 100);
  const creditedKr = Math.floor(credit.creditedOre / 100);
  return {
    ...base,
    connected: true,
    available: availableKr,
    pending: pendingKr,
    credited: creditedKr,
    balance: availableKr + pendingKr + creditedKr,
    locked: Math.floor(credit.lockedOre / 100),
    lockedUntil: credit.nextUnlockAt,
    last4: payoutAccount.last4,
    accountKind: payoutAccount.kind,
    bankName: payoutAccount.bankName,
  };
}

/** Stripe Express dashboard, where the worker changes bank account or card. */
export async function manageLink({ db, stripe, uid }) {
  const status = await refreshConnectStatus({ db, stripe, uid });
  if (status.missing || !status.accountId) throw httpError("Koppla ett utbetalningskonto först", 409);
  const link = await stripe.accounts.createLoginLink(status.accountId);
  return { url: link.url };
}

export async function createWithdrawal(args) {
  const { db, uid } = args;
  // Same lock as paying with Saldo, so one balance cannot be spent twice.
  const { saldoPayEnabled, acquireWalletLock, releaseWalletLock } = await import("./saldo-pay.js");
  const lock = await db.collection("walletLocks").doc(uid).get();
  if (!saldoPayEnabled() && !(lock.exists && lock.data().token)) return createWithdrawalUnlocked(args);
  const token = "withdraw:" + randomUUID();
  await acquireWalletLock(db, uid, token, "withdrawal");
  try {
    return await createWithdrawalUnlocked(args);
  } finally {
    await releaseWalletLock(db, uid, token);
  }
}

async function createWithdrawalUnlocked({ db, stripe, uid, amountSek, method, requestId, now = Date.now() }) {
  await assertAdult(db, uid);
  const plan = planWithdrawal({ amountSek, method });
  const key = String(requestId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
  if (!key) throw httpError("requestId saknas");
  const status = await refreshConnectStatus({ db, stripe, uid });
  if (status.missing || status.stripeOnboardingStatus !== "complete") {
    throw httpError("Koppla ett utbetalningskonto först", 409);
  }
  // Release any of this worker's paid jobs whose 30-minute hold has elapsed so they can withdraw right at t+30m.
  await releaseDuePayoutsForWorker(uid, now, { db, stripe }).catch(() => []);
  const opts = { stripeAccount: status.accountId };
  const balance = await stripe.balance.retrieve(opts);
  const availableOre = sumSek(balance.available);
  if (plan.grossOre > availableOre) {
    // Still inside a payment's 30 minutes: the amount is in Saldo but cannot go to the bank yet.
    const credit = await creditedPendingForWorker(db, uid, now).catch(() => ({ creditedOre: 0, lockedOre: 0 }));
    if (credit.lockedOre > 0 && plan.grossOre <= availableOre + credit.creditedOre) throw httpError(WITHDRAW_LOCK_MESSAGE, 409);
    throw httpError("Beloppet är högre än det du kan ta ut", 409);
  }
  let payout;
  try {
    payout = await stripe.payouts.create(
      {
        amount: plan.netOre,
        currency: "sek",
        method: plan.method,
        metadata: { velioUid: uid, grossOre: String(plan.grossOre), feeOre: String(plan.feeOre) },
      },
      { stripeAccount: status.accountId, idempotencyKey: `withdraw:${uid}:${key}` },
    );
  } catch (error) {
    if (plan.method === "instant" && /instant/i.test(String(error?.message || ""))) {
      throw httpError("Direktutbetalning kräver ett betalkort på kontot. Välj 24 timmar eller ändra kontot.", 409);
    }
    throw error;
  }
  const fee = await collectInstantFee({ db, stripe, uid, accountId: status.accountId, payoutId: payout.id, feeOre: plan.feeOre, key });
  await db.collection("payouts").doc(payout.id).set({
    ownerId: uid,
    kind: "withdrawal",
    payoutId: payout.id,
    method: plan.method,
    amount: plan.grossOre,
    feeOre: plan.feeOre,
    netOre: plan.netOre,
    feeStatus: fee.feeStatus,
    feePaymentId: fee.feePaymentId,
    status: payout.status || "pending",
    arrivalDate: payout.arrival_date || null,
    createdAt: FieldValue.serverTimestamp(),
  });
  return {
    payoutId: payout.id,
    method: plan.method,
    amount: plan.grossOre / 100,
    fee: plan.feeOre / 100,
    net: plan.netOre / 100,
    feeStatus: fee.feeStatus,
    status: payout.status || "pending",
  };
}
