export type AddressHit = {
  id: string;
  label: string;
  detail: string;
  lat?: number;
  lng?: number;
};

const SWEDEN_BBOX = "10.5,55.2,24.2,69.1";

type PhotonProps = {
  osm_id?: number;
  name?: string;
  street?: string;
  housenumber?: string;
  postcode?: string;
  city?: string;
  locality?: string;
  district?: string;
  county?: string;
  state?: string;
  country?: string;
  countrycode?: string;
};

function formatPhoton(props: PhotonProps): { label: string; detail: string } | null {
  if (props.countrycode && props.countrycode !== "SE") return null;
  const street = [props.street, props.housenumber].filter(Boolean).join(" ");
  const municipality = props.city && !/län$/i.test(props.city) ? props.city : "";
  const local = props.locality || props.district || "";
  const place = municipality || local;
  const line = street || props.name || place;
  if (!line) return null;
  const cityLine = [props.postcode, place].filter(Boolean).join(" ");
  const label = street && cityLine && street !== place ? `${street}, ${cityLine}` : cityLine && line !== cityLine ? `${line}, ${cityLine}` : line;
  const detail = [props.district, props.county || props.state, "Sverige"].filter((part, index, list) => part && list.indexOf(part) === index).join(" · ");
  return { label, detail };
}

/** Address search for a static site: Photon, then Nominatim. Sweden only, no API key. */
export async function searchAddresses(query: string, signal?: AbortSignal): Promise<AddressHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  try {
    const url = new URL("https://photon.komoot.io/api/");
    url.searchParams.set("q", q);
    url.searchParams.set("limit", "6");
    url.searchParams.set("bbox", SWEDEN_BBOX);
    url.searchParams.set("lat", "59.33");
    url.searchParams.set("lon", "18.07");
    const response = await fetch(url.toString(), { signal });
    if (response.ok) {
      const data = (await response.json()) as {
        features?: { geometry?: { coordinates?: number[] }; properties?: PhotonProps }[];
      };
      const hits = (data.features ?? [])
        .map((feature) => {
          const formatted = feature.properties ? formatPhoton(feature.properties) : null;
          if (!formatted) return null;
          const [lng, lat] = feature.geometry?.coordinates ?? [];
          const id = String(feature.properties?.osm_id ?? formatted.label);
          const hit: AddressHit = { id, ...formatted };
          if (typeof lat === "number" && typeof lng === "number") {
            hit.lat = lat;
            hit.lng = lng;
          }
          return hit;
        })
        .filter((hit): hit is AddressHit => hit !== null);
      const unique = hits.filter((hit, index) => hits.findIndex((other) => other.label === hit.label) === index);
      if (unique.length) return unique.slice(0, 6);
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
  }

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", q);
  url.searchParams.set("countrycodes", "se");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "6");
  const response = await fetch(url.toString(), {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) return [];
  const rows = (await response.json()) as { place_id?: number; display_name?: string; lat?: string; lon?: string }[];
  return rows
    .map((row) => {
      const parts = (row.display_name ?? "").split(",").map((part) => part.trim()).filter(Boolean);
      if (!parts.length) return null;
      const label = parts.slice(0, 3).join(", ");
      const lat = Number(row.lat);
      const lng = Number(row.lon);
      const hit: AddressHit = { id: String(row.place_id ?? label), label, detail: "Sverige" };
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        hit.lat = lat;
        hit.lng = lng;
      }
      return hit;
    })
    .filter((hit): hit is AddressHit => hit !== null);
}

export type UserLocation = {
  lat: number;
  lng: number;
  label: string;
  accuracy: number | null;
};

const PLACE_FALLBACK = "Din plats";

function coordsFallback(lat: number, lng: number) {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/** First Swedish hit with coordinates. Used when a job or saved address has a label but no point. */
export async function locateAddress(query: string): Promise<{ lat: number; lng: number } | null> {
  const q = query.trim();
  if (q.length < 2) return null;
  try {
    const hits = await searchAddresses(q);
    const hit = hits.find((item) => typeof item.lat === "number" && typeof item.lng === "number");
    if (!hit || hit.lat == null || hit.lng == null) return null;
    return { lat: hit.lat, lng: hit.lng };
  } catch {
    return null;
  }
}

function fromBigDataCloud(data: {
  locality?: string;
  city?: string;
  principalSubdivision?: string;
  countryName?: string;
  localityInfo?: { administrative?: { name: string; adminLevel?: number }[] };
}): string {
  const admins = data.localityInfo?.administrative ?? [];
  const district =
    admins
      .filter((item) => (item.adminLevel ?? 0) >= 8)
      .map((item) => item.name)
      .find(Boolean) || "";
  return data.locality || district || data.city || data.principalSubdivision || data.countryName || "";
}

async function fetchJson(url: string, ms = 5000): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function fromPhotonReverse(data: unknown): string {
  const features = (data as { features?: { properties?: PhotonProps }[] } | null)?.features ?? [];
  for (const feature of features) {
    const formatted = feature.properties ? formatPhoton(feature.properties) : null;
    if (formatted?.label) return formatted.label;
  }
  return "";
}

function fromNominatim(data: unknown): string {
  const row = data as { address?: Record<string, string>; display_name?: string } | null;
  const address = row?.address ?? {};
  const street = [address.road || address.pedestrian || address.footway, address.house_number].filter(Boolean).join(" ");
  const town = (address.town || address.municipality || address.city || "").replace(/ kommun$/i, "");
  const local = address.quarter || address.suburb || address.village || address.hamlet || address.neighbourhood || "";
  if (street && town) return `${street}, ${town}`;
  if (local && town && local !== town) return `${local}, ${town}`;
  if (town) return town;
  return row?.display_name?.split(",")[0]?.trim() || "";
}

/**
 * Reverse-geocode from the browser on the static site.
 * Photon and BigDataCloud allow HTTPS calls without an API key. Nominatim is the last try.
 * A missing label never throws: the caller still keeps the coordinates.
 */
export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  const fallback = coordsFallback(lat, lng);
  const photon = new URL("https://photon.komoot.io/reverse");
  photon.searchParams.set("lat", String(lat));
  photon.searchParams.set("lon", String(lng));
  // Photon only accepts lang=default|de|en|fr. `sv` is HTTP 400, so lang is omitted
  // (same as lang=default) on this reverse call and on the search URL above.
  const cloud = new URL("https://api.bigdatacloud.net/data/reverse-geocode-client");
  cloud.searchParams.set("latitude", String(lat));
  cloud.searchParams.set("longitude", String(lng));
  cloud.searchParams.set("localityLanguage", "sv");

  const [photonData, cloudData] = await Promise.all([fetchJson(photon.toString()), fetchJson(cloud.toString())]);
  const fromPhoton = fromPhotonReverse(photonData);
  if (fromPhoton) return fromPhoton;
  const fromCloud = cloudData ? fromBigDataCloud(cloudData as Parameters<typeof fromBigDataCloud>[0]) : "";
  if (fromCloud) return fromCloud;

  const nominatim = new URL("https://nominatim.openstreetmap.org/reverse");
  nominatim.searchParams.set("lat", String(lat));
  nominatim.searchParams.set("lon", String(lng));
  nominatim.searchParams.set("format", "json");
  nominatim.searchParams.set("accept-language", "sv");
  nominatim.searchParams.set("zoom", "18");
  const named = fromNominatim(await fetchJson(nominatim.toString()));
  return named || fallback || PLACE_FALLBACK;
}

function geoCode(error: unknown) {
  if (error && typeof error === "object" && "code" in error) {
    const code = Number((error as { code: number }).code);
    if (Number.isFinite(code)) return code;
  }
  return 0;
}

export function locationErrorSv(error: unknown) {
  const code = geoCode(error);
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return "Platstjänster kräver en säker anslutning (https). Välj en adress i stället.";
  }
  if (code === 1) {
    return "Plats är blockerad för den här sidan. I Safari: tryck aA i adressfältet, välj Webbplatsinställningar och slå på Plats. Tryck sedan Använd min plats igen.";
  }
  if (code === 2) return "Telefonen hittade ingen plats. Slå på platstjänster och prova igen, eller välj en adress.";
  if (code === 3) return "Det tog för lång tid att hämta platsen. Försök igen, eller välj en adress.";
  if (code === 0) return "Den här enheten har ingen platstjänst. Välj en adress i stället.";
  return "Ingen plats kom fram. Slå på platstjänster för VELIO och försök igen.";
}

function requestPosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation || (typeof window !== "undefined" && window.isSecureContext === false)) {
      reject(Object.assign(new Error("unsupported"), { code: 0 }));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

async function permissionAlreadyDenied() {
  try {
    const permissions = navigator.permissions;
    if (!permissions?.query) return false;
    const status = await permissions.query({ name: "geolocation" });
    return status.state === "denied";
  } catch {
    return false;
  }
}

/** High accuracy first. If that times out or the GPS has no fix, a coarse cached position is used. */
async function readBestPosition(waitMs: number): Promise<GeolocationPosition> {
  if (await permissionAlreadyDenied()) {
    throw Object.assign(new Error("denied"), { code: 1 });
  }
  const highTimeout = Math.min(12_000, Math.max(8_000, waitMs));
  try {
    return await requestPosition({
      enableHighAccuracy: true,
      timeout: highTimeout,
      maximumAge: 20_000,
    });
  } catch (error) {
    const code = geoCode(error);
    if (code === 1 || code === 0) throw error;
    return await requestPosition({
      enableHighAccuracy: false,
      timeout: Math.max(12_000, waitMs),
      maximumAge: 300_000,
    });
  }
}

function toPoint(position: GeolocationPosition) {
  return {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
  };
}

/** Current coordinates via getCurrentPosition, with a coarse fallback when high accuracy times out. */
export async function capturePosition(waitMs = 15000): Promise<{ lat: number; lng: number; accuracy: number | null }> {
  return toPoint(await readBestPosition(waitMs));
}

export async function resolveCurrentLocation(): Promise<UserLocation> {
  const position = await readBestPosition(15_000);
  const point = toPoint(position);
  let label = PLACE_FALLBACK;
  try {
    const named = (await reverseGeocode(point.lat, point.lng)).trim();
    if (named) label = named;
  } catch {
    label = PLACE_FALLBACK;
  }
  return { ...point, label };
}
