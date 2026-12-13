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
  account: { state: PayoutAccountState; last4: string; kind: "bank" | "card" | "" };
  txs: WalletTx[];
};

/** Direkt (instant) payout fee in kr. Taken from the amount, so the worker receives amount minus fee. */
export const INSTANT_PAYOUT_FEE = 15;

export function emptyWallet(): WalletState {
  return { available: 0, pending: 0, account: { state: "none", last4: "", kind: "" }, txs: [] };
}

/** Older saved wallets have no payout account yet. */
export function normalizeWallet(value: Partial<WalletState> | null | undefined): WalletState {
  const base = emptyWallet();
  if (!value) return base;
  return {
    available: typeof value.available === "number" ? value.available : 0,
    pending: typeof value.pending === "number" ? value.pending : 0,
    account: { ...base.account, ...(value.account ?? {}) },
    txs: Array.isArray(value.txs) ? value.txs : [],
  };
}

export function payoutFee(speed: PayoutSpeed) {
  return speed === "instant" ? INSTANT_PAYOUT_FEE : 0;
}
