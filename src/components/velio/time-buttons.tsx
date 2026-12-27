"use client";

import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/cn";
import { QUARTERS } from "@/lib/velio/quarter";

export { nearestQuarter } from "@/lib/velio/quarter";

/**
 * Time picker made of large buttons instead of a scroll wheel: easy to hit, easy to read,
 * and it works the same with VoiceOver and with large iOS text.
 */
export function TimeButtons({
  hour,
  minute,
  onHour,
  onMinute,
  minHour = 0,
  maxHour = 23,
}: {
  hour: number;
  minute: number;
  onHour: (value: number) => void;
  onMinute: (value: number) => void;
  minHour?: number;
  maxHour?: number;
}) {
  const shown = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return (
    <div className="rounded-2xl bg-sand p-3" role="group" aria-label={`Vald tid ${shown}`}>
      <p className="text-center text-[1.75rem] font-bold tabular-nums" aria-live="polite">
        kl. {shown}
      </p>
      <p className="mt-2 text-[1rem] font-semibold">Timme</p>
      <div className="mt-1 flex items-center gap-3">
        <button
          type="button"
          aria-label="En timme tidigare"
          disabled={hour <= minHour}
          onClick={() => onHour(Math.max(minHour, hour - 1))}
          className="grid size-14 shrink-0 place-items-center rounded-full border-2 border-ink bg-white disabled:opacity-40"
        >
          <Minus className="size-6" />
        </button>
        <span className="flex-1 text-center text-[1.5rem] font-bold tabular-nums">{String(hour).padStart(2, "0")}</span>
        <button
          type="button"
          aria-label="En timme senare"
          disabled={hour >= maxHour}
          onClick={() => onHour(Math.min(maxHour, hour + 1))}
          className="grid size-14 shrink-0 place-items-center rounded-full border-2 border-ink bg-white disabled:opacity-40"
        >
          <Plus className="size-6" />
        </button>
      </div>
      <p className="mt-3 text-[1rem] font-semibold">Minut</p>
      <div className="mt-1 grid grid-cols-4 gap-2">
        {QUARTERS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={minute === value}
            onClick={() => onMinute(value)}
            className={cn(
              "h-12 rounded-full border-2 text-[1.0625rem] font-bold tabular-nums",
              minute === value ? "border-[#0052FF] bg-[#0052FF] text-white" : "border-[#B8AEA4] bg-white text-ink",
            )}
          >
            :{String(value).padStart(2, "0")}
          </button>
        ))}
      </div>
    </div>
  );
}
