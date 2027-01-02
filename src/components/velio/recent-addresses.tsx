"use client";

import { useState } from "react";
import { Clock } from "lucide-react";
import { cn } from "@/lib/cn";
import { useVelio } from "@/lib/velio/store";
import { normalizeAddressLine, type RecentAddress } from "@/lib/velio/recent-addresses";

const SAVE_AS = ["Hem", "Jobb", "Annan"];

/** Senaste addresses that are not already saved as Hem / Jobb / Annan. */
export function useVisibleRecentAddresses(): RecentAddress[] {
  const recents = useVelio((state) => state.recentAddresses);
  const saved = useVelio((state) => state.addresses);
  const savedKeys = new Set(saved.map((item) => normalizeAddressLine(item.line)));
  return recents.filter((item) => !savedKeys.has(normalizeAddressLine(item.line)));
}

function SaveAsButtons({ onPick }: { onPick: (label: string) => void }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Spara som">
      <span className="text-[1rem] text-muted">Spara som</span>
      {SAVE_AS.map((name) => (
        <button key={name} type="button" onClick={() => onPick(name)} className="h-9 rounded-full border border-line px-3 text-[1rem] font-semibold">
          {name}
        </button>
      ))}
    </div>
  );
}

/**
 * "Senaste" list. `variant="cards"` for the Adresser page, `variant="rows"` for address pickers in sheets.
 * onUse lets a sheet pick the address for itself; otherwise the address becomes the current place.
 */
export function RecentAddressList({
  variant = "cards",
  onUse,
  activeLine,
}: {
  variant?: "cards" | "rows";
  onUse?: (item: RecentAddress) => void;
  activeLine?: string | null;
}) {
  const recents = useVisibleRecentAddresses();
  const applyRecentAddress = useVelio((state) => state.useRecentAddress);
  const removeRecentAddress = useVelio((state) => state.removeRecentAddress);
  const saveRecentAddressAs = useVelio((state) => state.saveRecentAddressAs);
  const [savingId, setSavingId] = useState<string | null>(null);
  if (!recents.length) return null;
  const activeKey = activeLine ? normalizeAddressLine(activeLine) : null;
  const use = (item: RecentAddress) => (onUse ? onUse(item) : applyRecentAddress(item.id));
  const saveAs = (item: RecentAddress, label: string) => {
    saveRecentAddressAs(item.id, label);
    setSavingId(null);
  };

  if (variant === "rows") {
    return (
      <div className="mt-3" data-testid="recent-addresses">
        <p className="mb-2 px-1 text-[0.9375rem] font-semibold text-muted">Senaste</p>
        <div className="overflow-hidden rounded-2xl border border-line bg-paper">
          {recents.map((item) => {
            const active = activeKey != null && normalizeAddressLine(item.line) === activeKey;
            return (
              <div key={item.id} className={cn("border-b border-line px-3 py-2.5 last:border-b-0", active && "bg-sand")}>
                <div className="flex items-center gap-3">
                  <Clock className="size-4 shrink-0 text-ink" />
                  <span className="min-w-0 flex-1 truncate text-[1rem]">{item.line}</span>
                  <button type="button" onClick={() => use(item)} className="h-9 shrink-0 rounded-full bg-brown px-3 text-[0.9375rem] font-semibold text-paper">
                    Använd
                  </button>
                </div>
                <div className="mt-1.5 flex gap-4 pl-7 text-[0.9375rem] font-semibold text-muted">
                  <button type="button" aria-expanded={savingId === item.id} onClick={() => setSavingId(savingId === item.id ? null : item.id)}>
                    Spara som…
                  </button>
                  <button type="button" onClick={() => removeRecentAddress(item.id)}>
                    Ta bort
                  </button>
                </div>
                {savingId === item.id ? <SaveAsButtons onPick={(label) => saveAs(item, label)} /> : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="mt-5" data-testid="recent-addresses">
      <p className="mb-2 px-1 text-[0.9375rem] font-semibold text-muted">Senaste</p>
      <div className="space-y-3">
        {recents.map((item) => {
          const active = activeKey != null && normalizeAddressLine(item.line) === activeKey;
          return (
            <article key={item.id} className="rounded-[1.3rem] border border-line bg-paper/80 p-4 backdrop-blur-xl">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 text-[1rem]">{item.line}</p>
                {active ? <span className="shrink-0 rounded-full bg-brown px-2 py-0.5 text-[0.8125rem] text-paper">Aktiv</span> : null}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {active ? null : (
                  <button type="button" onClick={() => use(item)} className="h-9 rounded-full bg-brown px-3 text-[1rem] font-semibold text-paper">
                    Använd
                  </button>
                )}
                <button
                  type="button"
                  aria-expanded={savingId === item.id}
                  onClick={() => setSavingId(savingId === item.id ? null : item.id)}
                  className="h-9 rounded-full border border-line px-3 text-[1rem] font-semibold"
                >
                  Spara som…
                </button>
                <button type="button" onClick={() => removeRecentAddress(item.id)} className="h-9 rounded-full border border-line px-3 text-[1rem] font-semibold">
                  Ta bort
                </button>
              </div>
              {savingId === item.id ? <SaveAsButtons onPick={(label) => saveAs(item, label)} /> : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
