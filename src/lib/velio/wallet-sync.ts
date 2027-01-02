import { useVelio } from "@/lib/velio/store";
import { normalizeWallet, type PayoutAccountState } from "@/lib/velio/wallet";
import { paymentsMode } from "@/lib/stripe/config";

/** Pulls the withdrawable balance and payout account from velio-api into the wallet. Silent when Stripe is not wired or the user is signed out. */
export async function refreshWalletBalance() {
  if (paymentsMode() === "demo") return;
  try {
    const { walletBalance } = await import("@/lib/stripe/api");
    const balance = await walletBalance();
    const state: PayoutAccountState = balance.connected ? "connected" : balance.accountId ? "pending" : "none";
    const current = normalizeWallet(useVelio.getState().wallet);
    useVelio.setState({
      wallet: {
        ...current,
        available: balance.available,
        pending: balance.pending,
        credited: typeof balance.credited === "number" ? balance.credited : 0,
        locked: typeof balance.locked === "number" ? balance.locked : 0,
        lockedUntil: typeof balance.lockedUntil === "number" ? balance.lockedUntil : null,
        account: {
          state,
          last4: balance.last4,
          kind: balance.accountKind === "card" ? "card" : balance.accountKind === "bank" ? "bank" : "",
          bankName: typeof balance.bankName === "string" ? balance.bankName : "",
        },
      },
    });
  } catch {
    // Not signed in yet or the API is unreachable. The last known balance stays.
  }
}
