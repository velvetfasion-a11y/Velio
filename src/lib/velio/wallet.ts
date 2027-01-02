export type PayoutSpeed = "instant" | "standard";

export type WalletTx = {
  id: string;
  title: string;
  amount: number;
  bucket: "available" | "pending" | "sent";
  at: string;
  note: string;
};

/** none: no payout account, pending: onboarding started, connected: ready to receive withdrawals. */
export type PayoutAccountState = "none" | "pending" | "connected";

export type WalletState = {
  available: number;
  pending: number;
  account: { state: PayoutAccountState; last4: string; kind: "bank" | "card" | ""; bankName?: string };
  txs: WalletTx[];
  /** Paid jobs credited to the worker but not yet moved to the connected account (kr). */
  credited: number;
  /** Part of the balance still inside its 30 minutes and not withdrawable yet (kr). */
  locked: number;
  /** When the next locked amount unlocks (ms), or null. */
  lockedUntil: number | null;
};

/**
 * Direkt (instant) payout fee: 15 kr + 1,5 % of the amount, rounded-up to whole kr.
 * Taken from the amount, so the worker receives amount minus fee.
 * Same formula as velio-api (stripe-api/lib/wallet.js instantFeeSek), which is what gets deducted.
 */
export const INSTANT_FEE_BASE = 15;
export const INSTANT_FEE_PERCENT = 1.5;
export const INSTANT_FEE_LABEL = "15 kr + 1,5 %";

export function instantPayoutFee(amountSek: number) {
  if (!Number.isFinite(amountSek) || amountSek <= 0) return 0;
  // öre, doubled to stay in integers: 2 x (1500 + 1,5 x amount)
  const twiceOre = INSTANT_FEE_BASE * 200 + 3 * Math.floor(amountSek);
  return Math.ceil(twiceOre / 200);
}

export function emptyWallet(): WalletState {
  return { available: 0, pending: 0, credited: 0, locked: 0, lockedUntil: null, account: { state: "none", last4: "", kind: "" }, txs: [] };
}

/** Older saved wallets have no payout account yet. */
export function normalizeWallet(value: Partial<WalletState> | null | undefined): WalletState {
  const base = emptyWallet();
  if (!value) return base;
  return {
    available: typeof value.available === "number" ? value.available : 0,
    pending: typeof value.pending === "number" ? value.pending : 0,
    credited: typeof value.credited === "number" ? value.credited : 0,
    locked: typeof value.locked === "number" ? value.locked : 0,
    lockedUntil: typeof value.lockedUntil === "number" ? value.lockedUntil : null,
    account: { ...base.account, ...(value.account ?? {}), bankName: String(value.account?.bankName ?? "") },
    txs: Array.isArray(value.txs) ? value.txs : [],
  };
}

export function payoutFee(speed: PayoutSpeed, amountSek = 0) {
  return speed === "instant" ? instantPayoutFee(amountSek) : 0;
}

/** Everything the worker has earned: withdrawable + Stripe pending + paid jobs not yet transferred. */
export function walletSaldo(wallet: Pick<WalletState, "available" | "pending" | "credited">) {
  return wallet.available + wallet.pending + wallet.credited;
}

/** The only explanation shown for the withdrawal lock. */
export const WITHDRAW_LOCK_NOTE = "Av säkerhetsskäl kan beloppet tas ut efter 30 minuter.";

/** "om 12 min" until the next unlock, or "" when nothing is locked. */
export function unlockInLabel(lockedUntil: number | null, now = Date.now()) {
  if (!lockedUntil || lockedUntil <= now) return "";
  return `om ${Math.max(1, Math.ceil((lockedUntil - now) / 60000))} min`;
}
