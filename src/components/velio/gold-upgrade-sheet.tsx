"use client";

import { useState } from "react";
import { Check, Sparkles, X } from "lucide-react";
import { GOLD_PRICE_WEEK_KR } from "@/lib/velio/activity";
import { GoldBadge, GOLD_CARD_CLASS } from "@/components/velio/ui";
import { useVelio } from "@/lib/velio/store";

export function GoldUpgradeSheet({
  open,
  onClose,
  onStartPurchase,
}: {
  open: boolean;
  onClose: () => void;
  /** Future hook for Apple In-App Purchase or Stripe Checkout once payment method is decided. */
  onStartPurchase?: () => void;
}) {
  const showToast = useVelio((s) => s.showToast);
  const [interested, setInterested] = useState(() => {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem("velio_gold_interest") === "1";
  });

  if (!open) return null;

  const handleAction = () => {
    if (onStartPurchase) {
      onStartPurchase();
      return;
    }
    try {
      localStorage.setItem("velio_gold_interest", "1");
    } catch {
      // ignore storage errors
    }
    setInterested(true);
    showToast("Tack! Vi meddelar dig så fort Guldram lanseras.");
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
          Stick ut med Guldram
        </h2>
        <p className="mt-1 text-[0.9375rem] text-[#4B5563]">
          {GOLD_PRICE_WEEK_KR} kr / vecka · Ingen bindningstid
        </p>

        <div className={`mt-4 rounded-2xl bg-white p-3.5 ${GOLD_CARD_CLASS}`}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[0.9375rem] font-bold text-[#111111]">Din profil med Guldram</p>
              <p className="text-[0.8125rem] text-[#6B7280]">Syns högre upp i sök & kategorier</p>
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

        <button
          type="button"
          onClick={handleAction}
          className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-5 text-[1rem] font-bold text-white active:opacity-90"
        >
          <Sparkles className="size-4 text-[#FACC15]" />
          <span>{interested ? "Intresseanmäld · Kommer snart" : "Kommer snart · Anmäl intresse"}</span>
        </button>
      </div>
    </div>
  );
}
