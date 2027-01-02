"use client";

import { useEffect, useRef, useState } from "react";
import { Briefcase, Check, Clock, Home, Loader2, MapPin, MoreHorizontal, Search, Star, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { searchAddresses, type AddressHit } from "@/lib/velio/geo";
import { normalizeAddressLine } from "@/lib/velio/recent-addresses";
import { useVelio } from "@/lib/velio/store";
import { LocationProblem } from "@/components/velio/location-status";
import { useVisibleRecentAddresses } from "@/components/velio/recent-addresses";

const GREEN = "#1F3D2B";

/** Compact Uber-style "Välj plats" sheet for customers. */
export function PlaceSheet() {
  const closeSheet = useVelio((state) => state.closeAddressSheet);
  const allowLocation = useVelio((state) => state.allowLocation);
  const locationBusy = useVelio((state) => state.locationBusy);
  const locationError = useVelio((state) => state.locationError);
  const locationFailure = useVelio((state) => state.locationFailure);
  const addresses = useVelio((state) => state.addresses);
  const activeAddressId = useVelio((state) => state.activeAddressId);
  const selectAddress = useVelio((state) => state.selectAddress);
  const locationOn = useVelio((state) => state.locationOn);
  const userLocation = useVelio((state) => state.userLocation);
  const go = useVelio((state) => state.go);
  const recents = useVisibleRecentAddresses();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<AddressHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      searchAddresses(q, controller.signal)
        .then((list) => {
          if (!controller.signal.aborted) setHits(list);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 280);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const pickHit = (hit: AddressHit) => {
    const apply = (lat: number, lng: number) =>
      useVelio.setState({
        locationOn: true,
        locationError: null,
        activeAddressId: null,
        placeChoice: "free",
        addressOpen: false,
        userLocation: { lat, lng, label: hit.label, accuracy: null },
      });
    useVelio.getState().rememberAddress({ line: hit.label, lat: hit.lat, lng: hit.lng });
    if (hit.lat != null && hit.lng != null) {
      apply(hit.lat, hit.lng);
      useVelio.getState().showToast(`Plats: ${hit.label}`);
      return;
    }
    void import("@/lib/velio/geo").then(({ locateAddress }) =>
      locateAddress(hit.label).then((point) => {
        if (point) {
          apply(point.lat, point.lng);
          useVelio.getState().showToast(`Plats: ${hit.label}`);
        } else useVelio.getState().showToast("Hittade inte adressen. Prova gata och ort.");
      }),
    );
  };

  const useCurrent = () => {
    void allowLocation().then(() => {
      if (useVelio.getState().locationOn) useVelio.setState({ activeAddressId: null, placeChoice: "free" });
    });
  };

  const currentKey = !activeAddressId && locationOn && userLocation ? normalizeAddressLine(userLocation.label) : null;
  const currentIsRecent = currentKey != null && recents.some((item) => normalizeAddressLine(item.line) === currentKey);
  const currentIsGps = currentKey != null && !currentIsRecent;
  const searchingNow = query.trim().length >= 2;

  const chipIcon = (label: string) => {
    if (/^hem$/i.test(label)) return <Home className="size-4" />;
    if (/^jobb/i.test(label)) return <Briefcase className="size-4" />;
    return <Star className="size-4" />;
  };

  return (
    <div className="velio-backdrop-in absolute inset-0 z-40 flex flex-col justify-end bg-black/35" onClick={closeSheet}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Välj plats"
        onClick={(event) => event.stopPropagation()}
        className="velio-sheet-up max-h-[80%] w-full overflow-y-auto overflow-x-hidden rounded-t-[1.5rem] bg-white px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,0.18)]"
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-[#E5E7EB]" />
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-[1.125rem] font-extrabold leading-[1.3] tracking-[-0.01em] text-[#111111]">Välj plats</h2>
          <button type="button" aria-label="Stäng" onClick={closeSheet} className="velio-tap grid size-8 place-items-center rounded-full bg-[#F3F4F6] text-[#111111]">
            <X className="size-4" />
          </button>
        </div>

        <label className="flex h-11 items-center gap-2 rounded-full bg-[#F3F4F6] px-3.5">
          <Search className="size-4 shrink-0 text-[#6B7280]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Sök adress"
            aria-label="Sök adress"
            className="min-w-0 flex-1 bg-transparent text-[1rem] leading-[1.35] outline-none placeholder:text-[#6B7280]"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          {searching ? <Loader2 className="size-4 animate-spin text-[#6B7280]" /> : null}
          {query ? (
            <button type="button" aria-label="Rensa" onClick={() => setQuery("")} className="grid size-6 place-items-center rounded-full bg-[#E5E7EB] text-[#4B5563]">
              <X className="size-3.5" />
            </button>
          ) : null}
        </label>

        {searchingNow ? (
          <ul className="mt-1.5 divide-y divide-[#F0F1F3]" data-testid="place-search-results">
            {hits.map((hit) => (
              <li key={hit.id}>
                <button type="button" onClick={() => pickHit(hit)} className="velio-tap flex w-full items-center gap-3 px-1 py-2.5 text-left">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#F3F4F6] text-[#1F3D2B]">
                    <MapPin className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="velio-clip-safe block truncate text-[0.9375rem] font-semibold leading-[1.35] text-[#111111]">{hit.label}</span>
                    {hit.detail ? <span className="velio-clip-safe block truncate text-[0.8125rem] leading-[1.35] text-[#6B7280]">{hit.detail.replace(/\b(\p{L}+) County\b/gu, "$1 län")}</span> : null}
                  </span>
                </button>
              </li>
            ))}
            {!searching && hits.length === 0 ? <li className="px-1 py-3 text-[0.875rem] leading-[1.35] text-[#6B7280]">Inga träffar. Prova gata och ort.</li> : null}
          </ul>
        ) : (
          <>
            <button
              type="button"
              disabled={locationBusy}
              onClick={useCurrent}
              data-testid="place-current"
              className="velio-tap mt-1 flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left disabled:opacity-70"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#EAF2EC] text-[1rem]" aria-hidden="true">
                {locationBusy ? <Loader2 className="size-4 animate-spin text-[#1F3D2B]" /> : "📍"}
              </span>
              <span className="velio-clip-safe min-w-0 flex-1 truncate text-[1rem] font-semibold leading-[1.35]" style={{ color: GREEN }}>
                {locationBusy ? "Hämtar din plats…" : "Nuvarande plats"}
              </span>
              {currentIsGps && !locationBusy ? <Check className="size-5 shrink-0" style={{ color: GREEN }} aria-label="Vald" /> : null}
            </button>
            {locationError ? (
              <LocationProblem
                failure={locationFailure}
                message={locationError}
                busy={locationBusy}
                onRetry={useCurrent}
                onSearch={() => inputRef.current?.focus()}
              />
            ) : null}

            {addresses.length ? (
              <div className="mt-1.5 flex flex-wrap gap-2" data-testid="place-saved-chips">
                {addresses.map((item) => {
                  const active = item.id === activeAddressId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      title={item.line}
                      onClick={() => {
                        selectAddress(item.id);
                        closeSheet();
                      }}
                      className={cn(
                        "velio-tap inline-flex h-9 max-w-full items-center gap-1.5 rounded-full border px-3 text-[0.875rem] font-semibold leading-[1.35]",
                        active ? "border-[#1F3D2B] bg-[#1F3D2B] text-white" : "border-[#E5E7EB] bg-white text-[#111111]",
                      )}
                    >
                      {chipIcon(item.label)}
                      <span className="velio-clip-safe truncate">{item.label}</span>
                      {active ? <Check className="size-4 shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {recents.length ? (
              <div className="mt-3" data-testid="recent-addresses">
                <p className="mb-0.5 px-1 text-[0.8125rem] font-semibold leading-[1.35] text-[#6B7280]">Senaste</p>
                <ul className="divide-y divide-[#F0F1F3]">
                  {recents.map((item) => {
                    const active = currentKey != null && normalizeAddressLine(item.line) === currentKey;
                    const open = menuId === item.id;
                    return (
                      <li key={item.id} className="relative">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              useVelio.getState().useRecentAddress(item.id);
                              closeSheet();
                            }}
                            className="velio-tap flex min-w-0 flex-1 items-center gap-3 px-1 py-2.5 text-left"
                          >
                            <Clock className="size-4 shrink-0 text-[#6B7280]" />
                            <span className="velio-clip-safe min-w-0 flex-1 truncate text-[0.9375rem] leading-[1.35] text-[#111111]">{item.line}</span>
                            {active ? <Check className="size-5 shrink-0" style={{ color: GREEN }} aria-label="Vald" /> : null}
                          </button>
                          <button
                            type="button"
                            aria-label={`Fler val för ${item.line}`}
                            aria-expanded={open}
                            onClick={() => setMenuId(open ? null : item.id)}
                            className="velio-tap grid size-9 shrink-0 place-items-center rounded-full text-[#4B5563]"
                          >
                            <MoreHorizontal className="size-5" />
                          </button>
                        </div>
                        {open ? (
                          <div role="menu" className="velio-scale-in mb-2 ml-8 overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_6px_20px_rgba(0,0,0,0.08)]">
                            {([
                              ["Hem", "🏠", "Spara som Hem"],
                              ["Jobb", "💼", "Spara som Jobb"],
                              ["Annan", "⭐", "Spara"],
                            ] as const).map(([label, emoji, text]) => (
                              <button
                                key={label}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  useVelio.getState().saveRecentAddressAs(item.id, label);
                                  setMenuId(null);
                                }}
                                className="velio-tap flex w-full items-center gap-2.5 border-b border-[#F0F1F3] px-3 py-2.5 text-left text-[0.9375rem] leading-[1.35] text-[#111111]"
                              >
                                <span aria-hidden="true">{emoji}</span> {text}
                              </button>
                            ))}
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                useVelio.getState().removeRecentAddress(item.id);
                                setMenuId(null);
                              }}
                              className="velio-tap flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[0.9375rem] leading-[1.35] text-[#B42318]"
                            >
                              <span aria-hidden="true">🗑</span> Ta bort
                            </button>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </>
        )}

        <div className="mt-2 flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            className="velio-tap py-1 text-[0.8125rem] font-semibold leading-[1.35]"
            style={{ color: GREEN }}
            onClick={() => {
              closeSheet();
              go("addresses");
            }}
          >
            Hantera sparade adresser
          </button>
          <span className="text-[0.625rem] leading-[1.35] text-[#9CA3AF]">© OpenStreetMap</span>
        </div>
      </div>
    </div>
  );
}
