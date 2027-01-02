"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, Clock } from "lucide-react";
import { cn } from "@/lib/cn";

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, n: number) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function sameDay(a: Date | null, b: Date | null) {
  return Boolean(a && b && a.toDateString() === b.toDateString());
}

function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function cap(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Torsdag 17 december" */
export function longDateLabel(d: Date) {
  return cap(d.toLocaleDateString("sv-SE", { weekday: "long", day: "numeric", month: "long" }));
}

const TIME_SLOTS = Array.from({ length: (21 - 7) * 2 + 1 }, (_, i) => {
  const minutes = 7 * 60 + i * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
});

/**
 * Light date + time choice for "Ändra bokning": one date line with "Ändra datum" chips,
 * and one scrollable row of 30-minute time chips. Replaces the month grid and Timme/Minut controls.
 */
export function LightWhenPicker({
  date,
  time,
  onDate,
  onTime,
}: {
  date: Date | null;
  time: string;
  onDate: (date: Date) => void;
  onTime: (time: string) => void;
}) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const [dateOpen, setDateOpen] = useState(false);
  const [customTime, setCustomTime] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const customRef = useRef<HTMLInputElement>(null);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(today, i)), [today]);
  const selected = date ? startOfDay(date) : null;
  const outsideChips = selected != null && !days.some((d) => sameDay(d, selected));
  const oddTime = Boolean(time) && !TIME_SLOTS.includes(time);

  // Keep the chosen time chip in view.
  useEffect(() => {
    const row = rowRef.current;
    if (!row || !time) return;
    const chip = row.querySelector<HTMLElement>(`[data-time="${time}"]`);
    if (!chip) return;
    row.scrollTo({ left: chip.offsetLeft - row.clientWidth / 2 + chip.clientWidth / 2, behavior: "smooth" });
  }, [time, customTime]);

  useEffect(() => {
    if (customTime) customRef.current?.focus();
  }, [customTime]);

  const chip = (active: boolean) =>
    cn(
      "h-10 shrink-0 rounded-full border px-4 text-[0.9375rem] font-semibold tabular-nums transition-colors",
      active ? "border-[#0B0B0C] bg-[#0B0B0C] text-white" : "border-[#E5E7EB] bg-white text-[#0B0B0C] active:bg-[#F3F4F6]",
    );

  return (
    <div className="mt-1">
      <p className="mb-1.5 text-[0.8125rem] font-semibold text-[#5B6168]">Datum</p>
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#ECEEF1] bg-white px-3.5 py-3">
        <span className="flex min-w-0 items-center gap-2">
          <Calendar className="size-4 shrink-0 text-[#0B0B0C]" />
          <span className="truncate text-[1.0625rem] font-semibold text-[#0B0B0C]" data-testid="change-date-label">
            {selected ? longDateLabel(selected) : "Välj datum"}
          </span>
        </span>
        <button
          type="button"
          onClick={() => setDateOpen((open) => !open)}
          aria-expanded={dateOpen}
          className="shrink-0 rounded-full border border-[#E5E7EB] px-3 py-1.5 text-[0.875rem] font-semibold text-[#0B0B0C] active:bg-[#F3F4F6]"
        >
          Ändra datum
        </button>
      </div>
      {dateOpen ? (
        <div className="mt-2 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="Välj datum">
          {outsideChips && selected ? (
            <button type="button" className={chip(true)} aria-pressed>
              {cap(selected.toLocaleDateString("sv-SE", { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, ""))}
            </button>
          ) : null}
          {days.map((day, index) => {
            const label =
              index === 0
                ? "Idag"
                : index === 1
                  ? "Imorgon"
                  : cap(day.toLocaleDateString("sv-SE", { weekday: "short" }).replace(/\./g, "")) + " " + day.getDate();
            const active = sameDay(day, selected);
            return (
              <button
                key={day.toISOString()}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  onDate(day);
                  setDateOpen(false);
                }}
                className={chip(active)}
              >
                {label}
              </button>
            );
          })}
          <label className={cn(chip(false), "relative grid place-items-center")}>
            Fler datum
            <input
              type="date"
              aria-label="Fler datum"
              min={isoDay(today)}
              value={selected ? isoDay(selected) : ""}
              onChange={(event) => {
                const [y, m, d] = event.target.value.split("-").map(Number);
                if (!y || !m || !d) return;
                const next = new Date(y, m - 1, d);
                if (next < today) return;
                onDate(next);
                setDateOpen(false);
              }}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
        </div>
      ) : null}

      <div className="mt-4 mb-1.5 flex items-baseline justify-between">
        <p className="text-[0.8125rem] font-semibold text-[#5B6168]">Tid</p>
        {time ? <p className="text-[0.9375rem] font-semibold tabular-nums text-[#0B0B0C]">kl. {time}</p> : null}
      </div>
      <div ref={rowRef} className="relative flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="Välj tid">
        {oddTime ? (
          <button type="button" data-time={time} aria-pressed className={chip(true)}>
            {time}
          </button>
        ) : null}
        {TIME_SLOTS.map((slot) => {
          const active = slot === time;
          return (
            <button
              key={slot}
              type="button"
              data-time={slot}
              aria-pressed={active}
              onClick={() => {
                onTime(slot);
                setCustomTime(false);
              }}
              className={chip(active)}
            >
              {slot}
            </button>
          );
        })}
        <button type="button" onClick={() => setCustomTime((open) => !open)} aria-expanded={customTime} className={cn(chip(false), "inline-flex items-center gap-1.5")}>
          <Clock className="size-4" /> Annan tid
        </button>
      </div>
      {customTime ? (
        <input
          ref={customRef}
          type="time"
          aria-label="Annan tid"
          value={time}
          onChange={(event) => {
            if (/^\d{2}:\d{2}$/.test(event.target.value)) onTime(event.target.value);
          }}
          className="mt-2 h-11 w-full rounded-2xl border border-[#E5E7EB] bg-white px-3.5 text-[1.0625rem] tabular-nums text-[#0B0B0C] outline-none"
        />
      ) : null}
    </div>
  );
}
