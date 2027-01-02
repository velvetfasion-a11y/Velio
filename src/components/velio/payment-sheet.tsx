"use client";

import { friendlyFailure, reportError } from "@/lib/velio/error-dialog";
import { FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { Elements, ExpressCheckoutElement, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js/pure";
import type { Appearance, StripeElementsOptions } from "@stripe/stripe-js";
import { Check, ChevronRight, Wallet, X } from "lucide-react";
import { createPaymentIntent, getSaldoQuote, payExtraCharge, payTip, payWithSaldo } from "@/lib/stripe/api";
import type { SaldoQuote } from "@/components/velio/saldo-payment";
import {
  checkNativeApplePay,
  hasNativeStripePay,
  payWithNativeApplePay,
  presentNativePaymentSheet,
} from "@/lib/stripe/native-pay";
import { downloadInvoicePdf } from "@/lib/invoices";
import {
  AUTO_RELEASE_NOTE,
  paymentReturnUrl,
  paymentsMode,
  quoteBreakdown,
  sek,
  showTestBadge,
  stripePublishableKey,
  type CheckoutOrder,
} from "@/lib/stripe/config";
import { safeError } from "@/lib/velio/safe-error";
import { formatPublicName } from "@/lib/velio/person-name";
import { firstNameOf } from "@/lib/velio/identity";
import { useVelio } from "@/lib/velio/store";
import { isHelperPayoutPendingMessage } from "@/lib/velio/payout-cta";
import { PayoutSetupNotice } from "@/components/velio/payout-setup-notice";
import { EmployerHeadsUp } from "@/components/velio/fskatt";

type Method = "apple" | "google" | "card" | "klarna" | "saldo";
type Phase = "form" | "processing" | "failed" | "success";

const appearance: Appearance = {
  theme: "stripe",
  variables: {
    colorPrimary: "#1F3D2B",
    colorBackground: "#ffffff",
    colorText: "#1A1A1A",
    colorDanger: "#9B2C2C",
    borderRadius: "12px",
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif",
    spacingUnit: "4px",
  },
  rules: {
    ".Input": { border: "1px solid #E6E1DB", boxShadow: "none" },
    ".Input:focus": { border: "1px solid #111111", boxShadow: "none" },
    ".Label": { color: "#1A1A1A", fontWeight: "400" },
  },
};

const methodLabel: Record<Method, string> = {
  apple: "Apple Pay",
  google: "Google Pay",
  card: "Kort",
  klarna: "Klarna",
  saldo: "VELIO Saldo",
};

export function PaymentSheet({
  open,
  order,
  onClose,
  onPaid,
  initialPhase = "form",
  contained = false,
}: {
  open: boolean;
  order: CheckoutOrder;
  onClose: () => void;
  onPaid?: () => void;
  initialPhase?: Phase;
  contained?: boolean;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>(initialPhase);
  const [method, setMethod] = useState<Method>("card");
  const [chooserOpen, setChooserOpen] = useState(false);
  const [webMethod, setWebMethod] = useState<"card" | "klarna" | null>(null);
  const [saldoQuote, setSaldoQuote] = useState<SaldoQuote | null>(null);
  const [saldoBusy, setSaldoBusy] = useState(false);
  const saldoLock = useRef(false);
  const [applePayReady, setApplePayReady] = useState(false);
  const [nativeBusy, setNativeBusy] = useState<"" | "apple" | "sheet">("");
  const [howOpen, setHowOpen] = useState(false);
  const [error, setError] = useState("");
  const [pdfNote, setPdfNote] = useState("");
  const [drag, setDrag] = useState(0);
  const [clientSecret, setClientSecret] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [customerSessionClientSecret, setCustomerSessionClientSecret] = useState("");
  const [paymentIntentId, setPaymentIntentId] = useState("");
  const [chargedOre, setChargedOre] = useState(0);
  const [checkoutRetry, setCheckoutRetry] = useState(0);
  const dragOrigin = useRef<number | null>(null);
  const checkout = useVelio((state) => state.checkout);
  const jobOffers = useVelio((state) => state.jobOffers);
  const directory = useVelio((state) => state.directory);
  const peers = useVelio((state) => state.peers);
  const checkoutWorkerId =
    (checkout && checkout.offerId === order.offerId ? checkout.workerId : "") ||
    jobOffers.find((item) => item.id === order.offerId)?.ownerId ||
    "";
  const payoutBlocked = isHelperPayoutPendingMessage(error);
  const mode = paymentsMode();
  const live = (mode === "test" || mode === "live") && order.offerId !== "demo";

  useEffect(() => {
    if (!open) return;
    setPhase(initialPhase);
    setChooserOpen(false);
    setWebMethod(null);
    setSaldoQuote(null);
    setError("");
    setDrag(0);
  }, [open, initialPhase, order.offerId]);

  useEffect(() => {
    if (!open || !live) return;
    let cancelled = false;
    setClientSecret("");
    setCustomerId("");
    setCustomerSessionClientSecret("");
    const start = order.tipRequestId
      ? payTip(order.jobId, Math.round(order.priceSek), order.tipRequestId)
      : order.extraChargeId
        ? payExtraCharge(order.jobId, order.extraChargeId)
        : createPaymentIntent(order.offerId);
    void start
      .then((result) => {
        if (!cancelled) {
          setClientSecret(result.clientSecret);
          setCustomerId(result.customerId || "");
          setCustomerSessionClientSecret(result.customerSessionClientSecret || "");
          setPaymentIntentId(result.paymentIntentId);
          if (typeof result.amount === "number" && result.amount > 0) setChargedOre(result.amount);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(friendlyFailure(reason, safeError(reason, "Betalningen kunde inte startas"), { source: "payment-start" }));
      });
    return () => {
      cancelled = true;
    };
  }, [open, live, order.offerId, order.jobId, order.extraChargeId, order.tipRequestId, order.priceSek, checkoutRetry]);

  useEffect(() => {
    if (!open || !live || !hasNativeStripePay()) return;
    let active = true;
    void checkNativeApplePay().then((res) => {
      if (active) setApplePayReady(Boolean(res.supported));
    });
    return () => {
      active = false;
    };
  }, [open, live]);

  useEffect(() => {
    if (!open || !live || !clientSecret || order.extraChargeId || order.tipRequestId) return;
    let cancelled = false;
    void getSaldoQuote(order.offerId)
      .then((q) => {
        if (!cancelled) setSaldoQuote(q);
      })
      .catch(() => {
        if (!cancelled) setSaldoQuote(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, live, clientSecret, order.offerId, order.extraChargeId, order.tipRequestId, checkoutRetry]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const body = document.body;
    const overflow = body.style.overflow;
    body.style.overflow = "hidden";
    const root = panelRef.current;
    const focusable = () =>
      Array.from(root?.querySelectorAll<HTMLElement>("button, [href], input, [tabindex]:not([tabindex='-1'])") ?? []).filter(
        (node) => !node.hasAttribute("disabled"),
      );
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (webMethod) { setWebMethod(null); setChooserOpen(true); }
        else if (chooserOpen) setChooserOpen(false);
        else onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const nodes = focusable();
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [open, chooserOpen, webMethod, onClose]);

  const onPaidRef = useRef(onPaid);
  const onCloseRef = useRef(onClose);
  onPaidRef.current = onPaid;
  onCloseRef.current = onClose;
  useEffect(() => {
    if (phase !== "success") return;
    onPaidRef.current?.();
  }, [phase]);

  const succeed = () => {
    setPhase("success");
  };

  /** Local demo success only when Stripe is not connected. With Stripe on, nothing is marked paid without a real PaymentIntent. */
  const payDemo = () => {
    if (live) {
      if (!clientSecret) {
        setError(error || "Betalningen förbereds. Försök igen om ett ögonblick.");
        return;
      }
      return;
    }
    setError("");
    setPhase("processing");
    window.setTimeout(() => succeed(), 650);
  };

  if (!open) return null;

  const detail = [order.jobTitle, order.workerName, order.whenLabel].filter(Boolean).join(" · ");
  // One exact total everywhere: job price + 10 % VELIO fee, and the server's own amount once it has answered.
  // A tip has no service fee: the whole amount goes to the helper.
  const isTip = Boolean(order.tipRequestId);
  const parts = isTip ? { work: Math.round(order.priceSek), fee: 0, total: Math.round(order.priceSek) } : quoteBreakdown(order.priceSek);
  const totalSek = chargedOre > 0 ? Math.round(chargedOre) / 100 : parts.total;
  const workerName = order.workerName || directory.find((person) => person.id === checkoutWorkerId)?.name || peers[checkoutWorkerId]?.name || "";
  const workerFirst = firstNameOf(workerName);
  const payLabel = workerFirst ? "Betala " + workerFirst : "Betala";

  const handleConfirmFail = (message: string) => {
    // Card problems (declined, wrong CVC) stay inline so the customer can fix them; anything else gets the popup.
    reportError(new Error(message), "payment-confirm");
    const inline = friendlyFailure(message, message, { source: "payment-confirm" });
    setError(inline || "Betalningen gick inte igenom. Försök igen.");
    setPhase("failed");
  };

  const amountOre = chargedOre > 0 ? chargedOre : Math.round(totalSek * 100);
  const publishableKey = stripePublishableKey();

  const handleNativeApplePay = async () => {
    if (nativeBusy || !publishableKey || !clientSecret) return;
    setMethod("apple");
    setNativeBusy("apple");
    setError("");
    try {
      const res = await payWithNativeApplePay({
        publishableKey,
        clientSecret,
        amountOre,
        label: "VELIO",
      });
      if (res.status === "succeeded") succeed();
      else if (res.status === "failed") handleConfirmFail(safeError(res.message, "Betalningen gick inte igenom"));
    } catch (reason) {
      handleConfirmFail(safeError(reason, "Betalningen gick inte igenom"));
    } finally {
      setNativeBusy("");
    }
  };

  const handleNativePaymentSheet = async (picked: "card" | "klarna") => {
    if (nativeBusy || !publishableKey || !clientSecret) return;
    setMethod(picked);
    setNativeBusy("sheet");
    setError("");
    try {
      const res = await presentNativePaymentSheet({
        publishableKey,
        clientSecret,
        customerId,
        customerSessionClientSecret,
        applePay: applePayReady,
      });
      if (res.status === "succeeded") succeed();
      else if (res.status === "failed") handleConfirmFail(safeError(res.message, "Betalningen gick inte igenom"));
    } catch (reason) {
      handleConfirmFail(safeError(reason, "Betalningen gick inte igenom"));
    } finally {
      setNativeBusy("");
    }
  };

  const handleSaldoPay = async () => {
    if (saldoLock.current || !saldoQuote?.available || !saldoQuote.totalOre) return;
    saldoLock.current = true;
    setSaldoBusy(true);
    setError("");
    try {
      const result = await payWithSaldo(order.offerId, saldoQuote.totalOre);
      setPaymentIntentId(result.paymentIntentId);
      setChargedOre(result.amount);
      setMethod("saldo");
      succeed();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Betalningen med Saldo gick inte igenom. Försök igen.");
      setCheckoutRetry((v) => v + 1);
    } finally {
      saldoLock.current = false;
      setSaldoBusy(false);
    }
  };

  const formatKr = (ore: number) => (ore / 100).toLocaleString("sv-SE", { maximumFractionDigits: 2 }) + " kr";
  const showApplePayOption = !live || (hasNativeStripePay() && applePayReady);
  const showSaldoOption = live && Boolean(saldoQuote?.available && saldoQuote.totalOre);

  return (
    <div className={`${contained ? "absolute" : "fixed"} inset-0 z-[80] flex items-end justify-center md:items-center md:p-8`}>
      <button type="button" aria-label="Stäng" className="absolute inset-0 bg-[#1A1A1A]/40" onClick={onClose} />
      <style>{`
        @keyframes velio-sheet { from { transform: translateY(110%); } to { transform: translateY(0); } }
        @keyframes velio-fade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes velio-pop { 0% { transform: scale(0.7); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
        @keyframes velio-draw { to { stroke-dashoffset: 0; } }
        .velio-sheet { animation: velio-sheet 0.46s cubic-bezier(0.22, 1.15, 0.36, 1) forwards; }
        .velio-fade { animation: velio-fade 0.28s ease; }
        @media (prefers-reduced-motion: reduce) {
          .velio-sheet, .velio-fade, .velio-pop { animation: none !important; }
        }
      `}</style>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="velio-sheet relative max-h-[90dvh] w-full max-w-[420px] overflow-y-auto rounded-t-[24px] bg-white pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(26,26,26,0.12)] md:rounded-[24px]"
        style={{ transform: drag ? `translateY(${drag}px)` : undefined }}
      >
        <div
          className="flex justify-center pt-2.5 pb-1"
          onPointerDown={(event) => {
            dragOrigin.current = event.clientY;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (dragOrigin.current == null) return;
            setDrag(Math.max(0, event.clientY - dragOrigin.current));
          }}
          onPointerUp={() => {
            if (drag > 72) onClose();
            setDrag(0);
            dragOrigin.current = null;
          }}
        >
          <span className="h-1 w-9 rounded-full bg-[#E4DDD6]" />
        </div>
        {phase !== "success" ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Stäng betalningen"
            className="absolute top-2 right-3 z-10 flex h-11 items-center gap-1 rounded-full px-3 text-[1rem] font-semibold text-[#1A1A1A] active:bg-[#F6F3EF]"
          >
            <X className="size-5" /> Stäng
          </button>
        ) : null}

        {phase === "success" ? (
          <Success
            order={order}
            total={totalSek}
            method={methodLabel[method]}
            note={pdfNote}
            onPdf={() => {
              if (order.extraChargeId) {
                setPdfNote("Tillägget syns i din bokning.");
                return;
              }
              if (order.tipRequestId) {
                setPdfNote("Dricksen syns i din bokning.");
                return;
              }
              if (!paymentIntentId) {
                setPdfNote("PDF:en skapas när betalningen är registrerad.");
                return;
              }
              void downloadInvoicePdf(paymentIntentId, "kvitto.pdf").catch((reason: unknown) => {
                setPdfNote(safeError(reason, "Kvittot kunde inte hämtas"));
              });
            }}
            onClose={onClose}
          />
        ) : phase === "processing" ? (
          <div className="px-6 py-16 text-center">
            <p className="text-[1.125rem] font-semibold text-[#1A1A1A]">Betalningen behandlas</p>

            <button type="button" onClick={onClose} className="mt-6 h-12 rounded-full bg-[#111111] px-6 text-[1rem] font-semibold text-white">Stäng</button>
          </div>
        ) : chooserOpen ? (
          <div className="px-6 pt-2 pb-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setChooserOpen(false)}
                className="h-11 px-1 text-[1rem] font-semibold text-[#111111]"
              >
                Tillbaka
              </button>
              <p className="text-[1rem] font-semibold text-[#1A1A1A]">Välj betalsätt</p>
              <span className="w-16" />
            </div>
            <div className="mt-4 overflow-hidden rounded-[16px] border border-[#EFEBE6]">
              {showApplePayOption ? (
                <button
                  type="button"
                  disabled={nativeBusy !== "" || saldoBusy}
                  onClick={() => {
                    if (!live) {
                      setMethod("apple");
                      setChooserOpen(false);
                      payDemo();
                      return;
                    }
                    void handleNativeApplePay();
                  }}
                  className="flex min-h-[56px] w-full items-center gap-3 border-t border-[#EFEBE6] px-3.5 py-3.5 text-left first:border-t-0 active:bg-[#F6F3EF] disabled:opacity-50"
                >
                  <MethodMark method="apple" />
                  <span className="flex-1 text-[1rem] font-medium text-[#1A1A1A]">
                    {nativeBusy === "apple" ? "Behandlar…" : "Apple Pay"}
                  </span>
                  <ChevronRight className="size-4 text-[#6E6560]" />
                </button>
              ) : null}
              <button
                type="button"
                disabled={nativeBusy !== "" || saldoBusy}
                onClick={() => {
                  if (!live) {
                    setMethod("card");
                    setChooserOpen(false);
                    payDemo();
                    return;
                  }
                  if (hasNativeStripePay()) {
                    void handleNativePaymentSheet("card");
                  } else {
                    setMethod("card");
                    setChooserOpen(false);
                    setWebMethod("card");
                  }
                }}
                className="flex min-h-[56px] w-full items-center gap-3 border-t border-[#EFEBE6] px-3.5 py-3.5 text-left first:border-t-0 active:bg-[#F6F3EF] disabled:opacity-50"
              >
                <MethodMark method="card" />
                <span className="flex-1 text-[1rem] font-medium text-[#1A1A1A]">
                  {nativeBusy === "sheet" && method === "card" ? "Öppnar…" : "Kort"}
                </span>
                <ChevronRight className="size-4 text-[#6E6560]" />
              </button>
              <button
                type="button"
                disabled={nativeBusy !== "" || saldoBusy}
                onClick={() => {
                  if (!live) {
                    setMethod("klarna");
                    setChooserOpen(false);
                    payDemo();
                    return;
                  }
                  if (hasNativeStripePay()) {
                    void handleNativePaymentSheet("klarna");
                  } else {
                    setMethod("klarna");
                    setChooserOpen(false);
                    setWebMethod("klarna");
                  }
                }}
                className="flex min-h-[56px] w-full items-center gap-3 border-t border-[#EFEBE6] px-3.5 py-3.5 text-left first:border-t-0 active:bg-[#F6F3EF] disabled:opacity-50"
              >
                <MethodMark method="klarna" />
                <span className="flex-1 text-[1rem] font-medium text-[#1A1A1A]">
                  {nativeBusy === "sheet" && method === "klarna" ? "Öppnar…" : "Klarna"}
                </span>
                <ChevronRight className="size-4 text-[#6E6560]" />
              </button>
              {showSaldoOption && saldoQuote ? (
                <button
                  type="button"
                  disabled={nativeBusy !== "" || saldoBusy}
                  onClick={() => void handleSaldoPay()}
                  className="flex min-h-[56px] w-full items-center gap-3 border-t border-[#EFEBE6] px-3.5 py-3.5 text-left first:border-t-0 active:bg-[#F6F3EF] disabled:opacity-50"
                >
                  <span className="grid h-7 w-10 place-items-center rounded-md bg-[#111111] text-white">
                    <Wallet className="size-4" aria-hidden />
                  </span>
                  <span className="flex-1 text-[1rem] font-medium text-[#1A1A1A]">
                    {saldoBusy ? "Betalningen behandlas…" : "VELIO Saldo (" + formatKr(saldoQuote.availableOre ?? 0) + ")"}
                  </span>
                  <ChevronRight className="size-4 text-[#6E6560]" />
                </button>
              ) : null}
            </div>
            {payoutBlocked ? (
              <PayoutSetupNotice workerId={checkoutWorkerId} helperName={order.workerName} />
            ) : phase === "failed" || error ? (
              <p role="alert" className="mt-3 text-[1rem] font-medium text-[#9B2C2C]">{error || "Betalningen gick inte igenom. Försök igen."}</p>
            ) : null}
          </div>
        ) : live && webMethod && clientSecret ? (
          <div className="px-6 pt-2 pb-2">
            <div className="mb-4 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setWebMethod(null);
                  setChooserOpen(true);
                }}
                className="h-11 px-1 text-[1rem] font-semibold text-[#111111]"
              >
                Tillbaka
              </button>
              <p className="text-[1rem] font-semibold text-[#1A1A1A]">{sek(totalSek)}</p>
              <span className="w-16" />
            </div>
            <LiveCheckout
              payLabel={payLabel}
              preferredMethod={webMethod}
              clientSecret={clientSecret}
              customerSessionClientSecret={customerSessionClientSecret}
              total={totalSek}
              onMethodChange={setMethod}
              onPaid={succeed}
              onFail={handleConfirmFail}
              onProcessing={() => setPhase("processing")}
            />
            {phase === "failed" || error ? (
              <p role="alert" className="mt-3 text-[1rem] font-medium text-[#9B2C2C]">{error || "Betalningen gick inte igenom. Försök igen."}</p>
            ) : null}
          </div>
        ) : (
          <div className="px-6 pt-3 pb-2">
            <p className="text-[1rem] font-semibold text-[#4A4038]">Att betala</p>
            <p id={titleId} className="mt-1 text-[2.5rem] leading-none font-semibold tracking-[-0.03em] text-[#1A1A1A]">
              {sek(totalSek)}
            </p>
            {showTestBadge() ? (
              <p className="mt-2 text-[0.8125rem] text-[#6E6560]">Testläge – inga riktiga kort debiteras ännu</p>
            ) : null}
            <p className="mt-3 text-[1rem] text-[#4A4038]">{detail}</p>
            {isTip ? null : (
              <EmployerHeadsUp
                helperId={checkoutWorkerId}
                helperName={workerName}
                jobId={order.jobId}
                amountKr={parts.work}
                extra={Boolean(order.extraChargeId)}
                onLeave={onClose}
              />
            )}
            <div className="mt-3 space-y-1 text-[1rem] text-[#4A4038]">
              <p className="flex justify-between"><span>{isTip ? "Dricks" : order.extraChargeId ? "Tillägg" : "Jobbpris"}</span><span>{sek(parts.work)}</span></p>
              {isTip ? null : <p className="flex justify-between"><span>Serviceavgift</span><span>{sek(parts.fee)}</span></p>}
              <p className="flex justify-between border-t border-[#EFEBE6] pt-1 font-semibold text-[#1A1A1A]"><span>Totalt</span><span>{sek(totalSek)}</span></p>
            </div>

            {payoutBlocked ? (
              <PayoutSetupNotice workerId={checkoutWorkerId} helperName={order.workerName} />
            ) : (
              <button
                type="button"
                disabled={live && !clientSecret && !error}
                onClick={() => {
                  setError("");
                  setChooserOpen(true);
                }}
                className="mt-5 h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-paper disabled:opacity-50"
              >
                {live && !clientSecret && !error ? "Förbereder…" : payLabel}
              </button>
            )}

            {!payoutBlocked && (phase === "failed" || error) ? (
              <p role="alert" className="mt-3 text-[1rem] font-medium text-[#9B2C2C]">{error || "Betalningen gick inte igenom. Försök igen."}</p>
            ) : null}
            {isTip ? null : (
              <div className="mt-2 px-2 text-center text-[12px] leading-snug font-normal text-[#777777]">
                <button type="button" onClick={() => setHowOpen((open) => !open)} aria-expanded={howOpen} className="min-h-8 font-normal text-[#777777]">Så funkar betalningen</button>
                {howOpen ? <p>{AUTO_RELEASE_NOTE}</p> : null}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Native iOS checkout using Stripe iOS SDK (VelioStripePayPlugin):
 * - Apple Pay primary button when provisioned and available on the device.
 * - Native Stripe PaymentSheet for saved cards, new cards, and Klarna (velio://stripe-redirect).
 */
function NativeIosCheckout({
  payLabel,
  clientSecret,
  customerId,
  customerSessionClientSecret,
  amountOre,
  onMethodChange,
  onPaid,
  onFail,
}: {
  payLabel: string;
  clientSecret: string;
  customerId?: string;
  customerSessionClientSecret?: string;
  amountOre: number;
  onMethodChange: (method: Method) => void;
  onPaid: () => void;
  onFail: (message: string) => void;
}) {
  const [applePayReady, setApplePayReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<"" | "apple" | "sheet">("");
  const publishableKey = stripePublishableKey();

  useEffect(() => {
    let active = true;
    void checkNativeApplePay().then((res) => {
      if (active) setApplePayReady(Boolean(res.supported));
    });
    return () => {
      active = false;
    };
  }, []);

  const handleApplePay = async () => {
    if (busy || !publishableKey) return;
    onMethodChange("apple");
    setBusy("apple");
    try {
      const res = await payWithNativeApplePay({
        publishableKey,
        clientSecret,
        amountOre,
        label: "VELIO",
      });
      if (res.status === "succeeded") onPaid();
      else if (res.status === "failed") onFail(safeError(res.message, "Betalningen gick inte igenom"));
    } catch (reason) {
      onFail(safeError(reason, "Betalningen gick inte igenom"));
    } finally {
      setBusy("");
    }
  };

  const handlePaymentSheet = async () => {
    if (busy || !publishableKey) return;
    onMethodChange("card");
    setBusy("sheet");
    try {
      const res = await presentNativePaymentSheet({
        publishableKey,
        clientSecret,
        customerId,
        customerSessionClientSecret,
        applePay: applePayReady === true,
      });
      if (res.status === "succeeded") onPaid();
      else if (res.status === "failed") onFail(safeError(res.message, "Betalningen gick inte igenom"));
    } catch (reason) {
      onFail(safeError(reason, "Betalningen gick inte igenom"));
    } finally {
      setBusy("");
    }
  };

  if (applePayReady === null) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="h-[52px] w-full animate-pulse rounded-[14px] bg-[#F3EFEA]" />
        <div className="h-[52px] w-full animate-pulse rounded-[14px] bg-[#F6F3EF]" />
      </div>
    );
  }

  return (
    <div>
      {applePayReady ? (
        <>
          <button
            type="button"
            disabled={busy !== ""}
            onClick={() => void handleApplePay()}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#0A0A0A] text-[1rem] font-semibold text-white active:scale-[0.98] disabled:opacity-60"
          >
            <svg viewBox="0 0 18 22" className="h-[18px] w-auto fill-current" aria-hidden="true">
              <path d="M14.7 11.6c0-2.1 1.7-3.2 1.8-3.3-1-1.5-2.5-1.7-3.1-1.7-1.3-.1-2.6.8-3.2.8-.7 0-1.7-.8-2.8-.8-1.4 0-2.8.8-3.5 2.1-1.5 2.6-.4 6.5 1.1 8.6.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7 1.3 0 1.7.7 2.8.7 1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.3 1.2-2.4-.1 0-2.4-.9-2.4-3.3zM12.5 5.1c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2z" />
            </svg>
            <span>{busy === "apple" ? "Behandlar…" : "Betala med Apple Pay"}</span>
          </button>
          <div className="my-3.5 flex items-center gap-3 text-[0.8125rem] text-[#6E6560]">
            <span className="h-px flex-1 bg-[#EFEBE6]" />
            <span>eller kort &amp; Klarna</span>
            <span className="h-px flex-1 bg-[#EFEBE6]" />
          </div>
          <button
            type="button"
            disabled={busy !== ""}
            onClick={() => void handlePaymentSheet()}
            className="h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-paper disabled:opacity-50"
          >
            {busy === "sheet" ? "Öppnar…" : payLabel}
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={busy !== ""}
          onClick={() => void handlePaymentSheet()}
          className="h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-paper disabled:opacity-50"
        >
          {busy === "sheet" ? "Öppnar…" : payLabel}
        </button>
      )}
    </div>
  );
}

/**
 * Single Stripe Elements host for Apple Pay (ExpressCheckoutElement) + saved cards,
 * Visa/Mastercard and Klarna (PaymentElement with CustomerSession).
 */
function LiveCheckout({
  payLabel,
  preferredMethod = "card",
  clientSecret,
  customerSessionClientSecret,
  total,
  onMethodChange,
  onPaid,
  onProcessing,
  onFail,
}: {
  payLabel: string;
  preferredMethod?: "card" | "klarna";
  clientSecret: string;
  customerSessionClientSecret?: string;
  total: number;
  onMethodChange: (method: Method) => void;
  onPaid: () => void;
  onProcessing: () => void;
  onFail: (message: string) => void;
}) {
  const stripePromise = useMemo(() => loadStripe(stripePublishableKey()), []);
  const options: StripeElementsOptions = useMemo(
    () => ({
      clientSecret,
      ...(customerSessionClientSecret ? { customerSessionClientSecret } : {}),
      appearance,
      locale: "sv",
    }),
    [clientSecret, customerSessionClientSecret],
  );
  return (
    <Elements key={`${clientSecret}:${customerSessionClientSecret || ""}`} stripe={stripePromise} options={options}>
      <LiveCheckoutForm
        payLabel={payLabel}
        preferredMethod={preferredMethod}
        total={total}
        onMethodChange={onMethodChange}
        onPaid={onPaid}
        onProcessing={onProcessing}
        onFail={onFail}
      />
    </Elements>
  );
}

function LiveCheckoutForm({
  payLabel,
  preferredMethod = "card",
  total,
  onMethodChange,
  onPaid,
  onProcessing,
  onFail,
}: {
  payLabel: string;
  preferredMethod?: "card" | "klarna";
  total: number;
  onMethodChange: (method: Method) => void;
  onPaid: () => void;
  onProcessing: () => void;
  onFail: (message: string) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [hasExpress, setHasExpress] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const confirm = async (expressMethod?: Method) => {
    if (!stripe || !elements || submitting) return;
    if (expressMethod) onMethodChange(expressMethod);
    setSubmitting(true);
    try {
      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: paymentReturnUrl() },
        redirect: "if_required",
      });
      if (error) {
        onFail(safeError(error.message, "Betalningen gick inte igenom"));
        return;
      }
      if (paymentIntent?.status === "succeeded") onPaid();
      else if (paymentIntent?.status === "processing") onProcessing();
    } finally {
      setSubmitting(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void confirm();
  };

  return (
    <div>
      <div className={hasExpress ? "mb-4" : ""}>
        <ExpressCheckoutElement
          onReady={({ availablePaymentMethods }) => {
            setHasExpress(Boolean(availablePaymentMethods?.applePay || availablePaymentMethods?.googlePay));
          }}
          onConfirm={(event) => {
            const picked: Method = event.expressPaymentType === "google_pay" ? "google" : "apple";
            void confirm(picked);
          }}
          options={{
            buttonHeight: 52,
            layout: { maxColumns: 2, maxRows: 1 },
            paymentMethods: { applePay: "auto", googlePay: "auto", link: "never", paypal: "never", amazonPay: "never" },
          }}
        />
      </div>
      {hasExpress ? (
        <div className="mb-4 flex items-center gap-3 text-[0.8125rem] text-[#6E6560]">
          <span className="h-px flex-1 bg-[#EFEBE6]" />
          <span>eller kort &amp; Klarna</span>
          <span className="h-px flex-1 bg-[#EFEBE6]" />
        </div>
      ) : null}
      <form onSubmit={submit}>
        <PaymentElement
          onChange={(event) => {
            if (event.value.type === "klarna") onMethodChange("klarna");
            else if (event.value.type === "card") onMethodChange("card");
          }}
          options={{
            layout: { type: "accordion", defaultCollapsed: false, spacedAccordionItems: true },
            paymentMethodOrder: preferredMethod === "klarna" ? ["klarna", "card"] : ["card", "klarna"],
            wallets: { applePay: "never", googlePay: "never", link: "never" },
            defaultValues: { billingDetails: { address: { country: "SE" } } },
          }}
        />
        <button
          type="submit"
          disabled={!stripe || submitting}
          className="mt-4 h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-paper disabled:opacity-50"
        >
          {submitting ? "Behandlar…" : payLabel}
        </button>
      </form>
    </div>
  );
}

function DemoMethodPicker({
  payLabel,
  method,
  total,
  onSelect,
  onBack,
  onPaid,
}: {
  payLabel: string;
  method: Method;
  total: number;
  onSelect: (method: Method) => void;
  onBack: () => void;
  onPaid: () => void;
}) {
  const options: Method[] = ["apple", "card", "klarna"];
  return (
    <div className="px-6 pt-2 pb-2">
      <div className="flex items-center justify-between">
        <button type="button" onClick={onBack} className="h-11 px-1 text-[1rem] font-semibold text-[#111111]">
          Tillbaka
        </button>
        <p className="text-[1rem] font-semibold text-[#1A1A1A]">Betalningssätt</p>
        <span className="w-24" />
      </div>
      <div className="mt-4 overflow-hidden rounded-[16px] border border-[#EFEBE6]">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => onSelect(option)}
            className="flex min-h-[52px] w-full items-center gap-3 border-t border-[#EFEBE6] px-3 py-3.5 text-left first:border-t-0"
          >
            <MethodMark method={option} />
            <span className="flex-1 text-[1rem]">{methodLabel[option]}</span>
            <span className={`size-4 rounded-full border ${method === option ? "border-[#111111] bg-[#111111]" : "border-[#D5CEC6]"}`} />
          </button>
        ))}
      </div>
      {method === "card" || method === "klarna" ? (
        <form
          className="mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            onPaid();
          }}
        >
          <button type="submit" className="mt-4 h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-paper disabled:opacity-50">
            {payLabel}
          </button>
        </form>
      ) : null}
    </div>
  );
}

function WalletButton({ brand, onClick }: { brand: "apple" | "google"; onClick: () => void }) {
  const apple = brand === "apple";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={apple ? "Apple Pay" : "Google Pay"}
      className={
        apple
          ? "flex h-[52px] items-center justify-center gap-1.5 velio-keep-black rounded-[14px] bg-black text-[1rem] font-semibold text-white active:scale-[0.98]"
          : "flex h-[52px] items-center justify-center gap-1.5 rounded-[14px] border border-[#E6E1DB] bg-white text-[1rem] font-semibold text-[#1A1A1A] active:scale-[0.98]"
      }
    >
      Betala med {apple ? <AppleMark /> : <GoogleMark />} {apple ? "Apple Pay" : "Google Pay"}
    </button>
  );
}

function MethodMark({ method }: { method: Method }) {
  if (method === "apple") {
    return (
      <span className="grid h-7 w-10 place-items-center velio-keep-black rounded-md bg-black text-white">
        <AppleMark />
      </span>
    );
  }
  if (method === "google") {
    return (
      <span className="grid h-7 w-10 place-items-center rounded-md border border-[#E6E1DB] bg-white">
        <GoogleMark />
      </span>
    );
  }
  if (method === "klarna") {
    return <span className="grid h-7 w-10 place-items-center rounded-md bg-[#FFB3C7] text-[0.8125rem] font-semibold text-[#1A1A1A]">K</span>;
  }
  return <span className="grid h-7 w-10 place-items-center rounded-md bg-[#F6F3EF] text-[0.8125rem] font-semibold text-[#1A1A1A]">Kort</span>;
}

function AppleMark() {
  return (
    <svg viewBox="0 0 14 16" className="h-4 w-3.5" aria-hidden="true">
      <path fill="currentColor" d="M11.2 8.4c0-1.7 1.4-2.5 1.5-2.6-.8-1.2-2.1-1.3-2.5-1.4-1.1-.1-2.1.6-2.6.6s-1.4-.6-2.3-.6c-1.2 0-2.3.7-2.9 1.7-1.2 2.1-.3 5.3.9 7 .6.8 1.3 1.8 2.2 1.7.9 0 1.2-.6 2.3-.6s1.4.6 2.3.6 1.5-.8 2.1-1.7c.7-1 1-1.9 1-2 .1 0-1.9-.7-1.9-2.7zM9.4 3.6c.5-.6.8-1.4.7-2.2-.7 0-1.5.5-2 .1C7.6 2.1 7.2 3 7.3 3.8c.8.1 1.6-.3 2.1-.8z" />
    </svg>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
      <path fill="#4285F4" d="M14.4 8.2c0-.5-.1-.9-.2-1.3H8.2v2.5h3.5c-.2.8-.7 1.5-1.4 2v1.6h2.2c1.3-1.2 2-2.9 2-4.8z" />
      <path fill="#34A853" d="M8.2 15c1.8 0 3.3-.6 4.4-1.6l-2.2-1.6c-.6.4-1.3.6-2.2.6-1.7 0-3.2-1.2-3.7-2.7H2.2v1.7A6.8 6.8 0 0 0 8.2 15z" />
      <path fill="#FBBC05" d="M4.5 9.7a4 4 0 0 1 0-2.6V5.4H2.2a6.8 6.8 0 0 0 0 6.1l2.3-1.8z" />
      <path fill="#EA4335" d="M8.2 4.4c1 0 1.8.3 2.5 1l1.9-1.9A6.6 6.6 0 0 0 2.2 5.4l2.3 1.7c.5-1.5 2-2.7 3.7-2.7z" />
    </svg>
  );
}

function Success({
  order,
  total,
  method,
  note,
  onPdf,
  onClose,
}: {
  order: CheckoutOrder;
  total: number;
  method: string;
  note: string;
  onPdf: () => void;
  onClose: () => void;
}) {
  const isTip = Boolean(order.tipRequestId);
  const { work, fee } = isTip ? { work: Math.round(order.priceSek), fee: 0 } : quoteBreakdown(order.priceSek);
  const first = formatPublicName(order.workerName || "") || "hjälparen";
  return (
    <div className="velio-fade flex flex-col items-center px-6 pt-6 pb-2">
      <span
        className="grid size-16 place-items-center rounded-full bg-ok-soft text-ok"
        style={{ animation: "velio-pop 0.45s cubic-bezier(0.22, 1.35, 0.36, 1) forwards" }}
      >
        <Check className="size-8 stroke-[2.5]" />
      </span>
      <p className="mt-5 text-center text-[1.75rem] font-semibold tracking-[-0.03em]">{isTip ? "Dricksen är skickad till " + first : "Betalt!"}</p>
      <div className="mt-6 w-full rounded-2xl border border-[#EFEBE6] px-4 py-3">
        <p className="text-[1rem] text-[#5C534C]">Kvitto</p>
        <p className="mt-1 text-[1rem]">{order.jobTitle}</p>
        {isTip ? (
          <div className="mt-3 flex justify-between text-[1rem]">
            <span>Dricks till {first}</span>
            <span>{sek(work)}</span>
          </div>
        ) : (
          <>
            <div className="mt-3 flex justify-between text-[1rem]">
              <span>{order.workerName}</span>
              <span>{sek(work)}</span>
            </div>
            <div className="mt-1 flex justify-between text-[1rem] text-[#5C534C]">
              <span>Serviceavgift</span>
              <span>{sek(fee)}</span>
            </div>
          </>
        )}
        <div className="mt-3 flex justify-between border-t border-[#EFEBE6] pt-3 text-[1rem] font-semibold">
          <span>Totalt</span>
          <span>{sek(total)}</span>
        </div>
        <div className="mt-3 flex justify-between text-[1rem] text-[#5C534C]">
          <span>Betalsätt</span>
          <span>{method}</span>
        </div>
      </div>
      <button type="button" onClick={onPdf} className="mt-4 h-[52px] w-full rounded-[14px] bg-[#1A1A1A] text-[1rem] font-semibold text-white active:scale-[0.98]">
        Ladda ner kvitto
      </button>
      {note ? <p className="mt-3 text-center text-[1rem] text-[#4A4038]">{note}</p> : null}
      <button type="button" onClick={onClose} className="mt-3 h-12 w-full rounded-[14px] border border-[#1A1A1A] text-[1rem] font-semibold text-[#1A1A1A]">
        Stäng
      </button>
    </div>
  );
}
