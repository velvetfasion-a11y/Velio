"use client";

import { useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, RotateCcw, Sparkles, X } from "lucide-react";
import { GOLD_PRICE_WEEK_KR, isGoldActive } from "@/lib/velio/activity";
import { GoldBadge, GOLD_CARD_CLASS } from "@/components/velio/ui";
import { ownBusiness, useVelio } from "@/lib/velio/store";
import {
  getGuldramProduct,
  isNativeIosIapAvailable,
  manageGuldramSubscription,
  purchaseGuldram,
  restoreGuldramPurchases,
  type StoreKitProduct,
} from "@/lib/velio/apple-iap";

export function GoldUpgradeSheet({
  open,
  onClose,
  onStartPurchase,
}: {
  open: boolean;
  onClose: () => void;
  onStartPurchase?: () => void;
}) {
  const showToast = useVelio((s) => s.showToast);
  const accountId = useVelio((s) => s.accountId);
  const directory = useVelio((s) => s.directory);
  const own = ownBusiness({ accountId, directory, loggedIn: Boolean(accountId) });
  const activeGold = isGoldActive(own);

  const [nativeIap, setNativeIap] = useState(false);
  const [product, setProduct] = useState<StoreKitProduct | null>(null);
  const [busy, setBusy] = useState<"buy" | "restore" | "manage" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    const available = isNativeIosIapAvailable();
    setNativeIap(available);
    if (!available) return;
    let alive = true;
    void getGuldramProduct().then((p) => {
      if (alive) setProduct(p);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  if (!open) return null;

  const priceLabel = product?.available && product.displayPrice
    ? `${product.displayPrice}/vecka`
    : `${GOLD_PRICE_WEEK_KR} kr/vecka`;

  const applyLocalGoldUntil = (goldUntil: number | null) => {
    if (!accountId) return;
    useVelio.setState((state) => ({
      directory: state.directory.map((item) =>
        item.id === accountId ? { ...item, goldUntil: goldUntil ?? undefined } : item,
      ),
    }));
  };

  const handleBuy = async () => {
    if (onStartPurchase) {
      onStartPurchase();
      return;
    }
    if (!accountId) {
      setErrorMsg("Logga in för att köpa Guldram.");
      return;
    }
    setErrorMsg(null);
    setBusy("buy");
    try {
      const outcome = await purchaseGuldram(accountId);
      if (outcome.outcome === "cancelled") return;
      if (outcome.outcome === "pending") {
        showToast("Köpet väntar på godkännande från Apple.");
        return;
      }
      applyLocalGoldUntil(outcome.result.goldUntil);
      showToast("Guldram är nu aktiv på din profil!");
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Kunde inte slutföra köpet just nu.";
      setErrorMsg(msg);
    } finally {
      setBusy(null);
    }
  };

  const handleRestore = async () => {
    if (!accountId) {
      setErrorMsg("Logga in för att återställa köp.");
      return;
    }
    setErrorMsg(null);
    setBusy("restore");
    try {
      const res = await restoreGuldramPurchases();
      if (res.found && res.result?.isGoldActive) {
        applyLocalGoldUntil(res.result.goldUntil);
        showToast("Ditt Guldram-köp har återställts!");
        onClose();
      } else {
        setErrorMsg("Ingen aktiv Guldram-prenumeration hittades på detta Apple-ID.");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Kunde inte återställa köp just nu.";
      setErrorMsg(msg);
    } finally {
      setBusy(null);
    }
  };

  const handleManage = async () => {
    setBusy("manage");
    try {
      await manageGuldramSubscription();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Uppgradera till Guldram"
        className="velio-sheet-up w-full max-w-md rounded-t-[1.6rem] bg-white px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-[1.6rem]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <GoldBadge />
          <button
            type="button"
            onClick={onClose}
            aria-label="Stäng"
            className="grid size-9 place-items-center rounded-full bg-[#F3F4F6] text-[#111111]"
          >
            <X className="size-4" />
          </button>
        </div>

        <h2 className="mt-3 text-[1.45rem] font-extrabold tracking-[-0.02em] text-[#111111]">
          {activeGold ? "Din Guldram är aktiv" : "Stick ut med Guldram"}
        </h2>
        <p className="mt-1 text-[0.9375rem] text-[#4B5563]">
          {GOLD_PRICE_WEEK_KR} kr / vecka · Ingen bindningstid
        </p>

        <div className={`mt-4 rounded-2xl bg-white p-3.5 ${GOLD_CARD_CLASS}`}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[0.9375rem] font-bold text-[#111111]">Din profil med Guldram</p>
              <p className="text-[0.8125rem] text-[#6B7280]">
                {activeGold && own?.goldUntil
                  ? `Aktiv till ${new Date(own.goldUntil).toLocaleDateString("sv-SE", { day: "numeric", month: "short", year: "numeric" })}`
                  : "Syns högre upp i sök & kategorier"}
              </p>
            </div>
            <GoldBadge compact />
          </div>
        </div>

        <ul className="mt-4 space-y-2.5 text-[0.9375rem] text-[#111111]">
          <li className="flex items-center gap-2.5">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#FEF3C7] text-[#92400E]">
              <Check className="size-3.5" />
            </span>
            <span>Tydlig guldram runt din profil i alla listor</span>
          </li>
          <li className="flex items-center gap-2.5">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#FEF3C7] text-[#92400E]">
              <Check className="size-3.5" />
            </span>
            <span>Prioriterad placering högre upp i din kategori</span>
          </li>
          <li className="flex items-center gap-2.5">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#FEF3C7] text-[#92400E]">
              <Check className="size-3.5" />
            </span>
            <span>Guld-märke på din profilsida</span>
          </li>
        </ul>

        {errorMsg ? (
          <p role="alert" className="mt-4 rounded-xl bg-[#FEF2F2] px-3.5 py-2.5 text-[0.8125rem] text-[#B91C1C]">
            {errorMsg}
          </p>
        ) : null}

        {activeGold ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleManage}
            className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-5 text-[1rem] font-bold text-white active:opacity-90 disabled:opacity-60"
          >
            {busy === "manage" ? <Loader2 className="size-4 animate-spin" /> : <ExternalLink className="size-4" />}
            <span>Hantera prenumeration</span>
          </button>
        ) : nativeIap ? (
          <>
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleBuy}
              className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-5 text-[1rem] font-bold text-white active:opacity-90 disabled:opacity-60"
            >
              {busy === "buy" ? (
                <Loader2 className="size-4 animate-spin text-[#FACC15]" />
              ) : (
                <Sparkles className="size-4 text-[#FACC15]" />
              )}
              <span>{busy === "buy" ? "Slutför köp…" : `Köp Guldram · ${priceLabel}`}</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={handleRestore}
              className="mt-2.5 flex h-10 w-full items-center justify-center gap-1.5 rounded-full text-[0.875rem] font-semibold text-[#4B5563] active:opacity-70 disabled:opacity-50"
            >
              {busy === "restore" ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
              <span>{busy === "restore" ? "Återställer…" : "Återställ köp"}</span>
            </button>
          </>
        ) : (
          <div className="mt-5 rounded-2xl border border-[#E5E7EB] bg-[#F9FAFB] px-4 py-3.5 text-center">
            <p className="flex items-center justify-center gap-2 text-[0.95rem] font-bold text-[#111111]">
              <Sparkles className="size-4 text-[#B78B2E]" />
              <span>Köp i VELIO-appen</span>
            </p>
            <p className="mt-1 text-[0.8125rem] text-[#6B7280]">
              Guldram ({GOLD_PRICE_WEEK_KR} kr/vecka) köps och hanteras via Apple i VELIO-appen på iPhone.
            </p>
          </div>
        )}

        <p className="mt-3.5 text-center text-[0.75rem] leading-relaxed text-[#6B7280]">
          Prenumerationen på {GOLD_PRICE_WEEK_KR} kr/vecka förnyas automatiskt varje vecka om den inte sägs upp minst 24 timmar innan perioden löper ut. Ingen bindningstid – hantera eller avsluta när som helst i ditt Apple-ID.{" "}
          <a href="/terms" target="_blank" rel="noopener noreferrer" className="underline">
            Användarvillkor
          </a>{" "}
          ·{" "}
          <a href="/privacy" target="_blank" rel="noopener noreferrer" className="underline">
            Integritetspolicy
          </a>
        </p>
      </div>
    </div>
  );
}
