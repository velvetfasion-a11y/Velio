"use client";

import { useMemo, useState } from "react";
import { Calendar, X } from "lucide-react";
import type { ChatMsg } from "@/lib/velio/store";
import { bookingDateLabel, currentBookingWhen, detectReschedule } from "@/lib/velio/reschedule-detect";
import { displayMessage } from "@/lib/velio/chat-codec";

export type RescheduleProposal = { date: Date; time: string | null; dateLabel: string };

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Suggests the existing "Ändrad bokning" proposal when the draft asks to change the time/date.
 * One tap sends it when both day and time are known; otherwise it opens the "Ändra bokning" sheet prefilled.
 */
export function RescheduleSuggestion({
  draft,
  messages,
  fallbackWhen,
  enabled,
  onSend,
  onOpen,
}: {
  draft: string;
  messages: ChatMsg[];
  /** Booking date/time text, used when the chat has no time card yet. */
  fallbackWhen?: string;
  enabled: boolean;
  onSend: (proposal: RescheduleProposal & { time: string }) => void;
  onOpen: (proposal: RescheduleProposal) => void;
}) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const proposal = useMemo<RescheduleProposal | null>(() => {
    if (!enabled) return null;
    const hint = detectReschedule(draft);
    if (!hint) return null;
    const now = new Date();
    const shown = messages.map(displayMessage);
    let current = currentBookingWhen(shown, now);
    if (!current.date && !current.time && fallbackWhen) {
      current = currentBookingWhen([{ card: { kind: "slot", when: fallbackWhen } }], now);
    }
    const date = hint.date ?? current.date ?? startOfDay(now);
    const time = hint.time ?? (hint.date ? current.time : null);
    return { date, time, dateLabel: bookingDateLabel(date) };
  }, [draft, messages, fallbackWhen, enabled]);

  if (!proposal || dismissed === draft) return null;
  const when = [proposal.dateLabel, proposal.time].filter(Boolean).join(", ");
  const canSend = Boolean(proposal.time);
  return (
    <div className="shrink-0 border-t border-[#ECEEF1] bg-white px-3 pt-2" data-testid="reschedule-suggestion">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => (canSend ? onSend({ ...proposal, time: proposal.time as string }) : onOpen(proposal))}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl border border-[#ECEEF1] bg-white px-3 py-2.5 text-left shadow-sm active:bg-[#F9FAFB]"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#F3F4F6] text-[#0B0B0C]">
            <Calendar className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[0.75rem] font-medium text-[#5B6168]">Ändrad bokning</span>
            <span className="block truncate text-[1rem] font-semibold text-[#0B0B0C]">{canSend ? when : `${proposal.dateLabel} · välj tid`}</span>
          </span>
          <span className="shrink-0 rounded-full bg-[#0B0B0C] px-3 py-1.5 text-[0.8125rem] font-semibold text-white">
            {canSend ? "Skicka förslag" : "Välj tid"}
          </span>
        </button>
        <button
          type="button"
          aria-label="Dölj förslag"
          onClick={() => setDismissed(draft)}
          className="grid size-9 shrink-0 place-items-center rounded-full text-[#5B6168] active:bg-[#F3F4F6]"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
