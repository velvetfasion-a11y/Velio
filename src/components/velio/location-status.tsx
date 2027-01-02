"use client";

import { Loader2, LocateFixed, MapPinOff, RotateCw, Search, Settings } from "lucide-react";
import { isNativeApp, type LocationFailure } from "@/lib/velio/geo";

/**
 * Feedback under a "Använd min nuvarande plats" button: spinner while locating is on the button itself,
 * here the reason + next step when it fails (open Settings when denied, retry on timeout/unavailable).
 */
export function LocationProblem({
  failure,
  message,
  onRetry,
  onSearch,
  busy = false,
}: {
  failure: LocationFailure | null;
  message?: string | null;
  onRetry: () => void;
  onSearch?: () => void;
  busy?: boolean;
}) {
  if (!failure && !message) return null;
  const denied = failure === "denied";
  const native = isNativeApp();
  const openSettings = () => {
    // iOS opens the app's own Settings page (Plats) from this URL.
    try {
      window.location.href = "app-settings:";
    } catch {
      /* ignore */
    }
  };
  return (
    <div role="alert" className="velio-scale-in mt-2 rounded-[1.1rem] border border-[#F1D9D2] bg-[#FFF6F3] px-3.5 py-3" data-testid="location-problem">
      <div className="flex items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white text-[#B42318]">
          <MapPinOff className="size-4" />
        </span>
        <div className="min-w-0 flex-1 text-[0.9375rem] leading-snug text-[#111111]">
          {denied ? (
            <>
              <p className="font-bold">Plats är avstängd</p>
              <p className="mt-0.5 text-[#4B5563]">
                {native ? "Inställningar › VELIO › Plats › När appen används" : "Tillåt plats för velio.nu i webbläsarens inställningar"}
              </p>
            </>
          ) : (
            <p className="font-semibold">{message || "Platsen kunde inte hämtas."}</p>
          )}
        </div>
      </div>
      <div className="mt-2.5 flex gap-2">
        {denied && native ? (
          <button type="button" onClick={openSettings} className="velio-tap inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#111111] px-3 text-[0.9375rem] font-bold text-white">
            <Settings className="size-4" /> Öppna Inställningar
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={onRetry} className="velio-tap inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#111111] px-3 text-[0.9375rem] font-bold text-white disabled:opacity-60">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />} Försök igen
          </button>
        )}
        {denied && native ? (
          <button type="button" disabled={busy} onClick={onRetry} aria-label="Försök igen" className="velio-tap grid size-10 shrink-0 place-items-center rounded-full bg-white text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.08)]">
            <RotateCw className="size-4" />
          </button>
        ) : null}
        {onSearch ? (
          <button type="button" onClick={onSearch} className="velio-tap inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-3 text-[0.9375rem] font-bold text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.08)]">
            <Search className="size-4" /> Sök adress
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function LocatingSpinner({ className = "size-4" }: { className?: string }) {
  return <Loader2 className={className + " animate-spin"} />;
}

export { LocateFixed };
