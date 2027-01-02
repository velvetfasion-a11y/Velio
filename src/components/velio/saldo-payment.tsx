"use client";

import { useEffect, useRef, useState } from "react";
import { Wallet } from "lucide-react";
import { getSaldoQuote, payWithSaldo } from "@/lib/stripe/api";

export type SaldoQuote = {
  enabled: boolean;
  available: boolean;
  pending?: boolean;
  availableOre?: number;
  totalOre?: number;
};

const kr = (ore: number) => (ore / 100).toLocaleString("sv-SE", { maximumFractionDigits: 2 }) + " kr";

export function SaldoPaymentOption({
  quote,
  busy,
  error,
  onPay,
}: {
  quote: SaldoQuote | null;
  busy: boolean;
  error?: string;
  onPay: () => void;
}) {
  if (!quote?.available || !quote.totalOre) return null;
  return (
    <div className="mt-5">
      <button
        type="button"
        disabled={busy}
        onClick={onPay}
        className="flex min-h-14 w-full items-center justify-center gap-2 rounded-full bg-brown px-4 text-[1.0625rem] font-semibold text-paper disabled:opacity-50"
      >
        <Wallet className="size-5" aria-hidden />
        {busy ? "Betalningen behandlas…" : "Betala med Saldo (" + kr(quote.availableOre ?? 0) + ")"}
      </button>
      {error ? <p role="alert" className="mt-2 text-[0.875rem] text-[#9B2C2C]">{error}</p> : null}
    </div>
  );
}

export function SaldoPayment({
  offerId,
  ready,
  onPaid,
  onChanged,
}: {
  offerId: string;
  ready: boolean;
  onPaid: (paymentId: string, amount: number) => void;
  onChanged: () => void;
}) {
  const [quote, setQuote] = useState<SaldoQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!ready) return;
    void getSaldoQuote(offerId)
      .then((q) => { if (!cancelled) setQuote(q); })
      .catch(() => { if (!cancelled) setQuote(null); });
    return () => { cancelled = true; };
  }, [offerId, ready, version]);

  if (!ready || (!quote && !error)) return null;
  return (
    <>
      <SaldoPaymentOption
        quote={quote}
        busy={busy}
        error={error}
        onPay={async () => {
          if (lock.current || !quote) return;
          lock.current = true;
          setBusy(true);
          setError("");
          try {
            const result = await payWithSaldo(offerId, quote.totalOre ?? 0);
            onPaid(result.paymentIntentId, result.amount);
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Betalningen med Saldo gick inte igenom. Försök igen.");
            setVersion((v) => v + 1);
            onChanged();
          } finally {
            lock.current = false;
            setBusy(false);
          }
        }}
      />
      {error && !quote?.available ? <p role="alert" className="mt-3 text-[0.875rem] text-[#9B2C2C]">{error}</p> : null}
    </>
  );
}
