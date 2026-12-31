import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { INSTANT_FEE_LABEL, WITHDRAW_LOCK_NOTE, normalizeWallet, payoutFee, unlockInLabel, walletSaldo, type PayoutSpeed } from "@/lib/velio/wallet";
import { refreshWalletBalance } from "@/lib/velio/wallet-sync";
import { useVelio } from "@/lib/velio/store";
import { PayoutAccountCard } from "@/components/velio/payout-account";
import { ScreenHeader } from "@/components/velio/ui";
import { openSupportChat, SupportBadge } from "@/components/velio/support-sheet";
import { cn } from "@/lib/cn";
import { safeError } from "@/lib/velio/safe-error";

function kr(value: number) {
  return `${value.toLocaleString("sv-SE")} kr`;
}

const SPEEDS: { id: PayoutSpeed; title: string; note: string }[] = [
  { id: "standard", title: "Standard", note: "Ingen avgift · minst 3 bankdagar + bankens tid" },
  { id: "instant", title: "Direkt", note: `Avgift ${INSTANT_FEE_LABEL}` },
];

type Done = { amount: number; fee: number; net: number; speed: PayoutSpeed };

export function WalletScreen() {
  const go = useVelio((state) => state.go);
  const stored = useVelio((state) => state.wallet);
  const showToast = useVelio((state) => state.showToast);
  const wallet = normalizeWallet(stored);
  const [speed, setSpeed] = useState<PayoutSpeed>("standard");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const requestId = useRef("");

  useEffect(() => {
    void refreshWalletBalance();
  }, []);

  const connected = wallet.account.state === "connected";
  const numeric = Number(amount) || 0;
  const fee = payoutFee(speed, numeric);
  const net = Math.max(0, numeric - fee);
  const tooHigh = numeric > wallet.available;
  const tooLow = speed === "instant" && numeric > 0 && numeric <= fee;
  const canConfirm = connected && !busy && numeric > 0 && !tooHigh && !tooLow;
  const total = walletSaldo(wallet);
  const unlockIn = wallet.locked > 0 ? unlockInLabel(wallet.lockedUntil) : "";

  const confirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    // One id per attempt, so a retry after a network error cannot pay out twice.
    if (!requestId.current) requestId.current = crypto.randomUUID();
    try {
      const { withdraw } = await import("@/lib/stripe/api");
      const result = await withdraw(numeric, speed, requestId.current);
      requestId.current = "";
      setDone({ amount: result.amount, fee: result.fee, net: result.net, speed });
      setAmount("");
      await refreshWalletBalance();
    } catch (reason) {
      showToast(safeError(reason, "Uttaget gick inte att genomföra", "payout"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-5 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))]">
      <ScreenHeader title="Utbetalningar" />

      <section className="rounded-[1.5rem] bg-[#111111] px-5 py-5 text-white shadow-[0_12px_30px_rgba(17,17,17,0.18)]">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <p className="text-[0.8125rem] font-semibold text-white/65">Saldo</p>
            <p className="mt-1 text-[2rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums">{kr(total)}</p>
          </div>
          <div>
            <p className="text-[0.8125rem] font-semibold text-white/65">Tillgängligt att ta ut</p>
            <p className="mt-1 text-[2rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums">{kr(wallet.available)}</p>
          </div>
        </div>
        {wallet.locked > 0 ? (
          <p className="mt-4 border-t border-white/15 pt-3 text-[0.8125rem] font-medium text-white/65 tabular-nums">
            {WITHDRAW_LOCK_NOTE}{unlockIn ? " · " + unlockIn : ""}
          </p>
        ) : null}
      </section>

      <PayoutAccountCard account={wallet.account} />

      <section className="mt-4 rounded-[1.3rem] border border-line bg-paper p-4">
        {done ? (
          <div>
            <p className="flex items-center gap-2 font-semibold">
              <span className="grid size-6 place-items-center rounded-full bg-[#EEF7F0] text-[#166534]">
                <Check className="size-4" />
              </span>
              Uttaget är på väg
            </p>
            <dl className="mt-3 space-y-2 text-[1rem]">
              <div className="flex justify-between"><dt className="text-muted">Belopp</dt><dd className="tabular-nums">{kr(done.amount)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Avgift</dt><dd className="tabular-nums">{kr(done.fee)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Du får</dt><dd className="font-semibold tabular-nums">{kr(done.net)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Tid</dt><dd>{done.speed === "instant" ? "Direkt" : "Standard"}</dd></div>
            </dl>
            <button type="button" onClick={() => setDone(null)} className="mt-4 h-12 w-full rounded-full border border-line bg-paper font-semibold">
              Klart
            </button>
          </div>
        ) : (
          <>
            <h3 className="text-[1rem] font-semibold tracking-wide text-muted">Ta ut</h3>
            <div className="mt-3 space-y-2" role="radiogroup" aria-label="Utbetalningstid">
              {SPEEDS.map((option) => {
                const active = speed === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setSpeed(option.id);
                      requestId.current = "";
                    }}
                    className={cn("flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left", active ? "border-brown bg-soft" : "border-line bg-paper")}
                  >
                    <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border-2", active ? "border-brown" : "border-line")}>
                      {active ? <span className="size-2.5 rounded-full bg-brown" /> : null}
                    </span>
                    <span className="font-semibold">{option.title}</span>
                    <span className="text-muted">·</span>
                    <span className="text-[1rem] text-muted">{option.note}</span>
                  </button>
                );
              })}
            </div>

            <label className="mt-4 block text-[1rem] font-medium" htmlFor="payout-amount">
              Belopp
            </label>
            <div className="mt-1 flex items-center gap-2">
              <div className="flex h-14 min-w-0 flex-1 items-center rounded-2xl border border-line px-4">
                <input
                  id="payout-amount"
                  value={amount}
                  inputMode="numeric"
                  placeholder="0"
                  aria-label="Belopp att ta ut"
                  onChange={(event) => {
                    setAmount(event.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 7));
                    requestId.current = "";
                  }}
                  className="min-w-0 flex-1 bg-transparent text-lg tabular-nums outline-none"
                />
                <span className="text-muted">kr</span>
              </div>
              <button
                type="button"
                disabled={wallet.available <= 0}
                onClick={() => {
                  setAmount(String(Math.floor(wallet.available)));
                  requestId.current = "";
                }}
                className="h-14 shrink-0 rounded-2xl border border-line bg-paper px-4 text-[1rem] font-semibold disabled:opacity-40"
              >
                Ta ut allt
              </button>
            </div>
            {tooHigh ? <p className="mt-2 text-[1rem] text-[#9B2C2C]">Högre än tillgängligt belopp.</p> : null}
            {tooLow ? <p className="mt-2 text-[1rem] text-[#9B2C2C]">Beloppet måste vara högre än avgiften.</p> : null}

            <dl className="mt-4 space-y-2 text-[1rem]">
              <div className="flex justify-between"><dt className="text-muted">Belopp</dt><dd className="tabular-nums">{kr(numeric)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Avgift</dt><dd className="tabular-nums">{kr(fee)}</dd></div>
              <div className="flex justify-between border-t border-line pt-2"><dt className="font-semibold">Du får</dt><dd className="font-semibold tabular-nums">{kr(net)}</dd></div>
            </dl>

            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => void confirm()}
              className="mt-4 h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-paper disabled:opacity-40"
            >
              {busy ? "Skickar…" : "Bekräfta uttag"}
            </button>
            {!connected ? <p className="mt-2 text-center text-[1rem] text-muted">Lägg till ett utbetalningskonto för att ta ut pengar.</p> : null}
          </>
        )}
      </section>

      <button
        type="button"
        onClick={() => openSupportChat({ entry: "wallet" })}
        className="mt-4 flex min-h-14 w-full items-center gap-3 rounded-[1.3rem] border border-line bg-paper px-4 py-3 text-left transition active:scale-[0.99]"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#FEF3C7] text-[1.25rem]">💸</span>
        <span className="min-w-0 flex-1 text-[1rem] font-semibold">Saknar du en betalning?</span>
        <SupportBadge />
        <span aria-hidden className="text-muted">›</span>
      </button>

      <h2 className="mt-6 text-[1rem] font-semibold tracking-wide text-muted">HISTORIK</h2>
      <ul className="mt-2 divide-y divide-line overflow-hidden rounded-[1.2rem] border border-line bg-paper">
        {wallet.txs.length ? (
          wallet.txs.map((tx) => (
            <li key={tx.id} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-semibold">{tx.title}</p>
                <p className={cn("font-semibold tabular-nums", tx.amount < 0 ? "text-ink" : "text-ok")}>
                  {tx.amount > 0 ? "+" : ""}
                  {kr(tx.amount)}
                </p>
              </div>
              <p className="text-[0.8125rem] text-muted">{tx.at}{tx.note ? ` · ${tx.note}` : ""}</p>
            </li>
          ))
        ) : (
          <li className="px-4 py-4 text-[1rem] text-muted">Inga utbetalningar ännu.</li>
        )}
      </ul>
    </div>
  );
}
