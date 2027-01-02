"use client";

import { Clock, ShieldAlert, ShieldCheck } from "lucide-react";
import { MODERATION_NOTICE, type ModerationDecision } from "@/lib/velio/moderation";

export function ModerationNotice({ className = "" }: { className?: string }) {
  return (
    <div
      className={`mt-2.5 flex items-start gap-2 rounded-2xl border border-[#E5E7EB] bg-white px-3 py-2 text-[#374151] ${className}`}
      data-testid="moderation-notice"
    >
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#1F3D2B]" strokeWidth={2.2} aria-hidden />
      <p className="text-[0.8125rem] leading-[1.35] font-medium text-[#374151]">
        {MODERATION_NOTICE}
      </p>
    </div>
  );
}

export function ModerationResultSheet({
  decision,
  kind = "job",
  onClose,
}: {
  decision: Exclude<ModerationDecision, "allow"> | null;
  kind?: "job" | "photo";
  onClose: () => void;
}) {
  if (!decision) return null;
  const isBlock = decision === "block";

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/45 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      data-testid={isBlock ? "moderation-block-sheet" : "moderation-review-sheet"}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[366px] rounded-[1.5rem] bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col items-center text-center">
          <span
            className={
              isBlock
                ? "grid size-12 place-items-center rounded-full bg-[#FEF2F2] text-[#DC2626]"
                : "grid size-12 place-items-center rounded-full bg-[#ECF3EE] text-[#1F3D2B]"
            }
          >
            {isBlock ? (
              <ShieldAlert className="size-6" strokeWidth={2.2} aria-hidden />
            ) : (
              <Clock className="size-6" strokeWidth={2.2} aria-hidden />
            )}
          </span>

          <h2 className="mt-3 text-[1.125rem] leading-[1.3] font-bold text-[#111111]">
            {isBlock
              ? "Kan inte publiceras"
              : kind === "photo"
                ? "Vi granskar din bild"
                : "Vi granskar ditt uppdrag"}
          </h2>

          <p className="mt-2 text-[0.9375rem] leading-[1.4] text-[#4B5563]">
            {isBlock
              ? MODERATION_NOTICE
              : "Det syns för andra så snart granskningen är klar."}
          </p>

          <button
            type="button"
            onClick={onClose}
            className="velio-tap mt-5 flex h-12 w-full items-center justify-center rounded-full bg-[#1F3D2B] px-5 text-[1rem] leading-[1.3] font-bold text-white"
          >
            {isBlock ? "Förstått" : "Okej"}
          </button>
        </div>
      </div>
    </div>
  );
}
