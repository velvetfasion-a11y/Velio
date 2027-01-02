import { useEffect, useState } from "react";
import { Loader2, MapPin, Navigation, Search } from "lucide-react";
import { locationErrorSv, locationFailure, resolveCurrentLocation, searchAddresses, type AddressHit, type LocationFailure } from "@/lib/velio/geo";
import { LocationProblem } from "@/components/velio/location-status";
import { useVelio } from "@/lib/velio/store";

export function AddressSearch({
  picked,
  onPick,
  onClear,
  hideLocate = false,
  placeholder = "Sök gata, ort eller plats",
}: {
  picked: AddressHit | null;
  onPick: (hit: AddressHit) => void;
  onClear: () => void;
  /** Hide the built-in "Använd min plats" button when the parent already offers current location. */
  hideLocate?: boolean;
  placeholder?: string;
}) {
  const [query, setQuery] = useState(picked?.label ?? "");
  const [hits, setHits] = useState<AddressHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState("");
  const [failure, setFailure] = useState<LocationFailure | null>(null);

  useEffect(() => {
    setQuery(picked?.label ?? "");
  }, [picked]);

  useEffect(() => {
    if (picked || query.trim().length < 2) {
      setHits([]);
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setBusy(true);
      void searchAddresses(query.trim(), controller.signal)
        .then((next) => {
          if (!controller.signal.aborted) setHits(next);
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          if (!controller.signal.aborted) setHits([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setBusy(false);
        });
    }, 320);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [picked, query]);

  const useMine = () => {
    setLocating(true);
    setError("");
    setFailure(null);
    void resolveCurrentLocation()
      .then((place) => {
        useVelio.setState({
          locationOn: true,
          userLocation: place,
          locationError: null,
          locationBusy: false,
          activeAddressId: null,
          placeChoice: "free",
        });
        useVelio.getState().showToast(`Plats: ${place.label}`);
        useVelio.getState().rememberAddress({ line: place.label, lat: place.lat, lng: place.lng });
        onPick({ id: "gps", label: place.label, detail: "Din plats just nu", lat: place.lat, lng: place.lng });
        setHits([]);
      })
      .catch((error: unknown) => {
        setError(locationErrorSv(error));
        setFailure(locationFailure(error));
      })
      .finally(() => setLocating(false));
  };

  return (
    <div>
      {picked ? (
        <div className="flex items-start gap-3 rounded-2xl bg-sand px-3 py-3">
          <MapPin className="mt-0.5 size-5 shrink-0 text-brown" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{picked.label}</p>
            <p className="text-[1rem] text-muted">{picked.detail}</p>
          </div>
          <button type="button" onClick={onClear} className="text-[1rem] font-semibold text-brown">
            Ändra
          </button>
        </div>
      ) : (
        <>
          <label className="flex items-center gap-2 rounded-full border border-line px-3">
            <Search className="size-4 shrink-0 text-muted" />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setError("");
              }}
              placeholder={placeholder}
              aria-label="Adress"
              className="min-w-0 flex-1 bg-transparent py-3 text-[1.0625rem] outline-none"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
            />
          </label>
          {busy ? <p className="mt-2 text-[1rem] text-muted">Söker adresser…</p> : null}
          {hits.length ? (
            <ul className="relative z-30 mt-2 overflow-hidden rounded-2xl border border-line bg-paper">
              {hits.map((hit) => (
                <li key={hit.id} className="border-b border-line last:border-b-0">
                  <button type="button" onClick={() => onPick(hit)} className="flex w-full items-start gap-2 px-3 py-3 text-left">
                    <MapPin className="mt-0.5 size-4 shrink-0 text-brown" />
                    <span>
                      <span className="block font-semibold">{hit.label}</span>
                      <span className="block text-[1rem] text-muted">{hit.detail}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {!busy && query.trim().length >= 2 && hits.length === 0 ? (
            <p className="mt-2 text-[1rem] text-muted">Inga adresser i Sverige. Prova gata och ort.</p>
          ) : null}
        </>
      )}
      {hideLocate ? null : (
        <button
          type="button"
          onClick={useMine}
          disabled={locating}
          className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full border border-line bg-paper text-[1rem] font-semibold disabled:opacity-60"
        >
          {locating ? <Loader2 className="size-4 animate-spin" /> : <Navigation className="size-4" />}
          {locating ? "Hämtar plats…" : "Använd min plats"}
        </button>
      )}
      {error ? <LocationProblem failure={failure} message={error} busy={locating} onRetry={useMine} /> : null}
      <p className="mt-2 text-[0.8125rem] text-muted">Adresser från OpenStreetMap.</p>
    </div>
  );
}
