"use client";

import { useEffect } from "react";
import { asset } from "@/lib/velio/asset";

/**
 * Payments only happen inside a real booking in the app (offer accepted -> PaymentSheet).
 * This route used to show a public demo order. Old Stripe returns that still land here are
 * forwarded to the app with their query intact so the booking can show the payment result.
 */
export default function CheckoutPage() {
  useEffect(() => {
    const search = window.location.search;
    if (/[?&](redirect_status|payment_intent)=/.test(search)) window.location.replace(`${asset("/")}${search}`);
  }, []);
  return (
    <main className="velio-safe-pad grid min-h-dvh place-items-center bg-white px-6 text-center text-ink">
      <div className="max-w-sm">
        <p className="font-serif text-2xl tracking-[0.22em]">VELIO</p>
        <h1 className="mt-4 text-[1.625rem] font-semibold tracking-[-0.02em]">Betalning sker i din bokning</h1>
        <p className="mt-2 text-[1rem] leading-relaxed text-muted">
          Du betalar när du godkänner ett erbjudande i appen. Öppna Velio och gå till ditt uppdrag för att betala eller se kvittot.
        </p>
        <a href={asset("/?app=1")} className="mt-6 inline-flex h-11 items-center rounded-full bg-[#0052FF] px-5 text-[1rem] font-semibold text-white">
          Öppna Velio
        </a>
      </div>
    </main>
  );
}
