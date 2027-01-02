"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2, LocateFixed, MapPin, Search, X } from "lucide-react";
import { distanceKm, publicAreaLabel } from "@/lib/velio/data";
import { capturePosition, locationErrorSv, locationFailure, reverseGeocode, reverseGeocodePlace, searchAddresses, cleanPlaceName, shortPlaceLabel, type AddressHit, type LocationFailure } from "@/lib/velio/geo";
import { LocationProblem } from "@/components/velio/location-status";
import { useVelio } from "@/lib/velio/store";
import { cn } from "@/lib/cn";

/** Session flags: "Inte nu" and a refused location prompt are remembered until the app/tab is closed. */
const DISMISS_KEY = "velio-workarea-dismissed";
const GEO_DENIED_KEY = "velio-workarea-geo-denied";
/** How far outside the radius (km) before we ask. Absorbs GPS error and the ~500 m public grid. */
const SLACK_KM = 2;
const RECHECK_MS = 5 * 60_000;
export const RADIUS_CHOICES = [5, 10, 15, 25, 50, 100];

function session(key: string) {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function setSession(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* private mode: the prompt may come back on the next open, nothing breaks */
  }
}

async function locationDenied() {
  if (session(GEO_DENIED_KEY)) return true;
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" });
    return status?.state === "denied";
  } catch {
    return false;
  }
}

/** City or district for a point (Photon / BigDataCloud / Nominatim, no API key). Empty when unknown. */
export async function placeNameFor(lat: number, lng: number) {
  const place = await reverseGeocodePlace(lat, lng);
  if (place) return place;
  try {
    const label = await reverseGeocode(lat, lng);
    if (!label || label === "Din plats") return "";
    return cleanPlaceName(publicAreaLabel(label) || (/\d/.test(label) ? "" : label.split(",")[0]?.trim() || ""));
  } catch {
    return "";
  }
}

export type OutsideArea = { lat: number; lng: number; place: string; km: number };

/**
 * Checks once per open (and when the app comes back to the foreground, at most every 5 min)
 * whether the worker is outside their saved job area. Location errors or a denied permission end silently.
 */
export function useOutsideWorkArea(input: { enabled: boolean; center: { lat: number; lng: number } | null; radiusKm: number }) {
  const [outside, setOutside] = useState<OutsideArea | null>(null);
  const lastCheck = useRef(0);
  const running = useRef(false);
  const { enabled, center, radiusKm } = input;
  const lat = center?.lat;
  const lng = center?.lng;

  const check = useCallback(async () => {
    if (!enabled || lat == null || lng == null || radiusKm <= 0) return;
    if (session(DISMISS_KEY) || running.current) return;
    if (Date.now() - lastCheck.current < RECHECK_MS) return;
    running.current = true;
    lastCheck.current = Date.now();
    try {
      if (await locationDenied()) return;
      let here: { lat: number; lng: number };
      try {
        here = await capturePosition(12_000);
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && Number((error as { code: number }).code) === 1) {
          setSession(GEO_DENIED_KEY, "1");
        }
        return;
      }
      const km = distanceKm({ lat, lng }, here);
      if (km <= radiusKm + SLACK_KM) {
        setOutside(null);
        return;
      }
      const place = await placeNameFor(here.lat, here.lng);
      if (!session(DISMISS_KEY)) setOutside({ lat: here.lat, lng: here.lng, place, km });
    } finally {
      running.current = false;
    }
  }, [enabled, lat, lng, radiusKm]);

  useEffect(() => {
    lastCheck.current = 0;
    void check();
    const onShow = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [check]);

  const dismiss = useCallback(() => {
    setSession(DISMISS_KEY, "1");
    setOutside(null);
  }, []);
  const clear = useCallback(() => setOutside(null), []);
  return { outside, dismiss, clear };
}

/** "Du är utanför ditt jobbområde" banner on the worker home. */
export function OutsideAreaBanner({ areaLabel, outside, radiusKm, onDismiss, onSwitched }: {
  areaLabel: string;
  outside: OutsideArea;
  radiusKm: number;
  onDismiss: () => void;
  onSwitched: () => void;
}) {
  const setWorkArea = useVelio((state) => state.setWorkArea);
  const showToast = useVelio((state) => state.showToast);
  const [busy, setBusy] = useState(false);
  const target = outside.place || "min plats";
  const switchArea = async () => {
    setBusy(true);
    const ok = await setWorkArea({ place: outside.place, lat: outside.lat, lng: outside.lng, radiusKm });
    setBusy(false);
    if (!ok) return;
    showToast("Jobbområdet är nu " + (outside.place || "din plats") + " · " + radiusKm + " km");
    onSwitched();
  };
  return (
    <div role="status" className="velio-scale-in mt-4 rounded-[1.4rem] border border-[#E5E7EB] bg-[#F7F7F8] p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-[#111111] shadow-sm">
          <MapPin className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[1rem] leading-snug font-extrabold text-[#111111]">
            Du är utanför ditt jobbområde{areaLabel ? " (" + areaLabel + ")" : ""}.
          </p>
          <p className="mt-0.5 text-[1rem] leading-snug text-[#4B5563]">Vill du se uppdrag där du är nu?</p>
        </div>
      </div>
      <div className="mt-3.5 flex gap-2">
        <button type="button" disabled={busy} onClick={() => void switchArea()} className="velio-tap inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#111111] px-4 text-[1rem] font-bold text-white disabled:opacity-70">
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          <span className="truncate">{busy ? "Byter…" : "Byt till " + target}</span>
        </button>
        <button type="button" disabled={busy} onClick={onDismiss} className="velio-tap h-11 shrink-0 rounded-full bg-white px-4 text-[1rem] font-bold text-[#111111] shadow-[0_1px_2px_rgba(17,17,17,0.06)]">
          Inte nu
        </button>
      </div>
    </div>
  );
}

/** Always-visible chip with the current job area; opens the area picker. */
export function WorkAreaChip({ label, radiusKm, onOpen, className }: { label: string; radiusKm: number; onOpen: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={"Jobbområde: " + (label || "inte valt") + ". Ändra"}
      className={cn(
        "velio-tap inline-flex h-8 max-w-full shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border border-[#111111] bg-white px-3 py-1 text-[0.8125rem] leading-[1.35] font-bold text-[#111111]",
        className,
      )}
    >
      <MapPin className="size-3.5 shrink-0" />
      {label ? (
        <span className="velio-business-area-label max-w-[11rem]">
          <span className="velio-clip-safe velio-place-oneline velio-business-area-town">{shortPlaceLabel(label, true)}</span>
          {radiusKm > 0 ? <span className="velio-clip-safe velio-business-area-radius">&nbsp;·&nbsp;{radiusKm}&nbsp;km</span> : null}
        </span>
      ) : <span className="velio-clip-safe velio-place-oneline max-w-[11rem] truncate">Välj jobbområde</span>}
      <ChevronDown className="size-3.5 shrink-0" />
    </button>
  );
}

type Pick = { lat: number; lng: number; place: string };

/** Bottom sheet: use my location, or search a town/address, plus the radius. */
export function WorkAreaSheet({ label, radiusKm, onClose }: { label: string; radiusKm: number; onClose: () => void }) {
  const setWorkArea = useVelio((state) => state.setWorkArea);
  const showToast = useVelio((state) => state.showToast);
  const [pick, setPick] = useState<Pick | null>(null);
  const [km, setKm] = useState(radiusKm > 0 ? radiusKm : 15);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<AddressHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const choices = RADIUS_CHOICES.includes(km) ? RADIUS_CHOICES : [...RADIUS_CHOICES, km].sort((a, b) => a - b);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      searchAddresses(q, controller.signal)
        .then((list) => setHits(list.filter((hit) => typeof hit.lat === "number" && typeof hit.lng === "number")))
        .catch(() => undefined)
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const [failure, setFailure] = useState<LocationFailure | null>(null);

  const locateMe = async () => {
    setLocating(true);
    setNote(null);
    setFailure(null);
    try {
      const here = await capturePosition(12_000);
      const place = (await placeNameFor(here.lat, here.lng)) || "Min plats";
      const next = { lat: here.lat, lng: here.lng, place };
      setPick(next);
      setQuery("");
      setHits([]);
      // Set the job area right away, keeping the chosen radius.
      setSaving(true);
      const ok = await setWorkArea({ place, lat: here.lat, lng: here.lng, radiusKm: km });
      setSaving(false);
      if (!ok) {
        setNote("Kunde inte spara. Tryck Spara jobbområde.");
        return;
      }
      showToast("Jobbområdet är nu " + (publicAreaLabel(place) || place) + " · " + km + " km");
      onClose();
    } catch (error) {
      setFailure(locationFailure(error));
      setNote(locationErrorSv(error));
    } finally {
      setLocating(false);
      setSaving(false);
    }
  };

  const save = async () => {
    if (!pick) return;
    setSaving(true);
    const ok = await setWorkArea({ place: pick.place, lat: pick.lat, lng: pick.lng, radiusKm: km });
    setSaving(false);
    if (!ok) return;
    showToast("Jobbområdet är nu " + (publicAreaLabel(pick.place) || pick.place) + " · " + km + " km");
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[1200] flex items-end justify-center bg-black/35" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Jobbområde"
        onClick={(event) => event.stopPropagation()}
        className="velio-sheet-up max-h-[88vh] w-full max-w-[32rem] overflow-y-auto rounded-t-[1.75rem] bg-white px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,0.18)]"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[1.25rem] font-extrabold tracking-[-0.02em]">Jobbområde</h2>
          <button type="button" aria-label="Stäng" onClick={onClose} className="velio-tap grid size-9 place-items-center rounded-full bg-[#F3F4F6]">
            <X className="size-4" />
          </button>
        </div>
        <p className="mt-1 text-[1rem] text-[#6B7280]">
          Nu: <span className="font-semibold text-[#111111]">{label ? label + (radiusKm > 0 ? " · " + radiusKm + " km" : "") : "inte valt"}</span>. Du ser uppdrag inom området.
        </p>

        <button type="button" disabled={locating} onClick={() => void locateMe()} className="velio-tap mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#111111] text-[1rem] font-bold text-white disabled:opacity-70">
          {locating ? <Loader2 className="size-4 animate-spin" /> : <LocateFixed className="size-4" />}
          {locating ? "Hämtar plats…" : "Använd min nuvarande plats"}
        </button>
        {note ? (
          failure ? (
            <LocationProblem
              failure={failure}
              message={note}
              busy={locating}
              onRetry={() => void locateMe()}
              onSearch={() => searchRef.current?.focus()}
            />
          ) : (
            <p className="mt-2 text-[0.8125rem] text-[#B91C1C]">{note}</p>
          )
        ) : null}

        <label className="mt-4 flex h-12 items-center gap-2 rounded-full bg-[#F3F4F6] px-4">
          <Search className="size-4 shrink-0 text-[#6B7280]" />
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Sök ort eller adress"
            className="min-w-0 flex-1 bg-transparent text-[1rem] outline-none"
            enterKeyHint="search"
            autoComplete="off"
          />
          {searching ? <Loader2 className="size-4 animate-spin text-[#6B7280]" /> : null}
        </label>
        {hits.length ? (
          <ul className="mt-2 overflow-hidden rounded-[1.1rem] border border-[#ECEEF1]">
            {hits.map((hit) => (
              <li key={hit.id} className="border-t border-[#ECEEF1] first:border-t-0">
                <button
                  type="button"
                  onClick={() => {
                    const place = publicAreaLabel(hit.label, hit.detail) || hit.label;
                    setPick({ lat: hit.lat as number, lng: hit.lng as number, place });
                    setQuery("");
                    setHits([]);
                  }}
                  className="velio-tap block w-full px-4 py-3 text-left"
                >
                  <span className="block truncate text-[1rem] font-semibold">{hit.label}</span>
                  <span className="block truncate text-[0.8125rem] text-[#6B7280]">{hit.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {pick ? (
          <div className="velio-scale-in mt-4 flex items-center gap-3 rounded-[1.1rem] bg-[#F3F4F6] px-4 py-3">
            <MapPin className="size-4 shrink-0 text-[#111111]" />
            <span className="min-w-0 flex-1 truncate text-[1rem] font-bold">{publicAreaLabel(pick.place) || pick.place}</span>
          </div>
        ) : null}

        <p className="mt-5 text-[0.8125rem] font-semibold text-[#6B7280]">Hur långt reser du?</p>
        <div className="biz-scroll -mx-5 mt-2 flex gap-2 overflow-x-auto px-5">
          {choices.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={km === value}
              onClick={() => setKm(value)}
              className={cn(
                "velio-tap h-10 shrink-0 rounded-full px-4 text-[1rem] font-bold",
                km === value ? "bg-[#111111] text-white" : "bg-[#F3F4F6] text-[#111111]",
              )}
            >
              {value} km
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={!pick || saving}
          onClick={() => void save()}
          className="velio-tap mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#111111] text-[1rem] font-bold text-white transition-colors disabled:bg-[#E5E7EB] disabled:text-[#6B7280]"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : null}
          {pick ? "Spara jobbområde" : "Välj en plats ovan"}
        </button>
      </div>
    </div>
  );
}
