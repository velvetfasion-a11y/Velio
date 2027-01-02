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
  const place = photonTown(props);
  const local = props.locality || props.district || "";
  const line = street || props.name || place;
  if (!line) return null;
  const cityLine = [props.postcode, place].filter(Boolean).join(" ");
  const label = street && cityLine && street !== place ? `${street}, ${cityLine}` : cityLine && line !== cityLine ? `${line}, ${cityLine}` : line;
  const districtRaw = local && !isAdminName(local) ? cleanPlaceName(local) : "";
  const district = districtRaw && districtRaw !== place ? districtRaw : "";
  const county = props.county || props.state || "";
  const detail = [district, county, "Sverige"].filter((part, index, list) => part && list.indexOf(part) === index).join(" · ");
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

const PLACE_FALLBACK = "Din plats";

/** "Gudmundrå District" / "Gudmundrå distrikt" / "Kramfors kommun" are administrative names, not the place people use. */
const ADMIN_NAME = /\s+(district|distrikt)$/i;
const COUNTY_NAME = /(län|county)$/i;

/** Clean, human place name: drops " District"/" distrikt"/" kommun" and rejects county names. */
export function cleanPlaceName(value: string | null | undefined): string {
  const name = (value ?? "").trim().replace(ADMIN_NAME, "").replace(/\s+kommun$/i, "").trim();
  if (!name || COUNTY_NAME.test(name) || /^sverige$|^sweden$/i.test(name)) return "";
  return name;
}

function isAdminName(value: string | null | undefined) {
  return ADMIN_NAME.test((value ?? "").trim());
}

/**
 * Town/city people recognise from Photon fields.
 * Photon puts the Swedish distrikt in `city` for some places (city "Gudmundrå District", district "Kramfors"),
 * so an administrative city is skipped in favour of district/locality.
 */
export function photonTown(props: PhotonProps): string {
  const city = props.city && !COUNTY_NAME.test(props.city) ? props.city : "";
  if (city && !isAdminName(city)) return cleanPlaceName(city);
  const candidates = [props.district, props.locality, city];
  for (const candidate of candidates) {
    if (candidate && !isAdminName(candidate)) {
      const cleaned = cleanPlaceName(candidate);
      if (cleaned) return cleaned;
    }
  }
  for (const candidate of candidates) {
    const cleaned = cleanPlaceName(candidate);
    if (cleaned) return cleaned;
  }
  return "";
}


/** One short header label: street + number for a chosen address, town only for GPS. */
export function shortPlaceLabel(label: string | null | undefined, gps = false): string {
  const text = (label ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (/^-?\d+(?:\.\d+)?[,\s]+\s*-?\d+(?:\.\d+)?$/.test(text) && /-?\d+\.\d+/.test(text)) return "Din plats";
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  // Nominatim sometimes splits the house number from the street: "2, Norrmalmstorg, ...".
  if (parts.length > 1 && /^\d+[A-Za-z]?(?:[-–]\d+[A-Za-z]?)?$/.test(parts[0])) {
    parts.splice(0, 2, `${parts[1]} ${parts[0]}`);
  }
  const postcode = /^(?:SE-?)?\d{3}\s?\d{2}(?:\s+|$)/i;
  const clean = (part: string) => {
    const value = part.replace(postcode, "").trim();
    return cleanPlaceName(value) || (/^(sverige|sweden)$/i.test(value) ? "" : value);
  };
  if (gps) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const value = parts[i].replace(postcode, "").trim();
      const town = cleanPlaceName(value);
      if (town) return town;
    }
  }
  for (const part of parts) {
    const value = clean(part);
    if (value) return value;
  }
  return text;
}
type BigDataCloud = {
  locality?: string;
  city?: string;
  principalSubdivision?: string;
  countryName?: string;
  localityInfo?: { administrative?: { name: string; adminLevel?: number }[] };
};

function fromBigDataCloud(data: BigDataCloud): string {
  const admins = data.localityInfo?.administrative ?? [];
  const byLevel = (level: number) => admins.filter((item) => item.adminLevel === level).map((item) => item.name).find(Boolean) || "";
  // Level 7 = kommun ("Kramfors kommun"), level 8 = distrikt ("Gudmundrå distrikt"). Prefer the kommun town.
  const candidates = [data.city, byLevel(7), data.locality, byLevel(8)];
  for (const candidate of candidates) {
    if (candidate && !isAdminName(candidate)) {
      const cleaned = cleanPlaceName(candidate);
      if (cleaned) return cleaned;
    }
  }
  for (const candidate of candidates) {
    const cleaned = cleanPlaceName(candidate);
    if (cleaned) return cleaned;
  }
  return "";
}

type NominatimAddress = Record<string, string>;

/** Town from Nominatim: town/village first, then city unless it is a "… District". */
export function nominatimTown(address: NominatimAddress): string {
  const order = [address.town, address.village, address.city, address.municipality, address.suburb, address.hamlet];
  for (const candidate of order) {
    if (candidate && !isAdminName(candidate)) {
      const cleaned = cleanPlaceName(candidate);
      if (cleaned) return cleaned;
    }
  }
  for (const candidate of order) {
    const cleaned = cleanPlaceName(candidate);
    if (cleaned) return cleaned;
  }
  return "";
}

export type ReverseLabel = {
  /** Street address when known, otherwise the place: "Lejonvägen, 181 32 Lidingö". */
  label: string;
  /** Town/city only, for job areas and chips: "Lidingö". */
  place: string;
};

function photonReverseLabel(data: unknown): ReverseLabel | null {
  const features = (data as { features?: { properties?: PhotonProps }[] } | null)?.features ?? [];
  for (const feature of features) {
    const props = feature.properties;
    if (!props || (props.countrycode && props.countrycode !== "SE")) continue;
    const place = photonTown(props);
    const street = [props.street, props.housenumber].filter(Boolean).join(" ");
    if (!place && !street) continue;
    const cityLine = [props.postcode, place].filter(Boolean).join(" ");
    const label = street ? [street, cityLine].filter(Boolean).join(", ") : place;
    return { label: label || place, place: place || label };
  }
  return null;
}

function nominatimReverseLabel(data: unknown): ReverseLabel | null {
  const row = data as { address?: NominatimAddress } | null;
  if (!row?.address) return null;
  const address = row.address;
  const street = [address.road || address.pedestrian || address.footway, address.house_number].filter(Boolean).join(" ");
  const place = nominatimTown(address);
  if (!street && !place) return null;
  const cityLine = [address.postcode, place].filter(Boolean).join(" ");
  const label = street ? [street, cityLine].filter(Boolean).join(", ") : place;
  return { label, place: place || label };
}

async function reverseLookup(lat: number, lng: number): Promise<ReverseLabel | null> {
  const photon = new URL("https://photon.komoot.io/reverse");
  photon.searchParams.set("lat", String(lat));
  photon.searchParams.set("lon", String(lng));
  // Photon only accepts lang=default|de|en|fr. `sv` is HTTP 400, so lang is omitted.
  const cloud = new URL("https://api.bigdatacloud.net/data/reverse-geocode-client");
  cloud.searchParams.set("latitude", String(lat));
  cloud.searchParams.set("longitude", String(lng));
  cloud.searchParams.set("localityLanguage", "sv");

  const [photonData, cloudData] = await Promise.all([fetchJson(photon.toString()), fetchJson(cloud.toString())]);
  const fromPhoton = photonReverseLabel(photonData);
  if (fromPhoton) return fromPhoton;
  const fromCloud = cloudData ? fromBigDataCloud(cloudData as BigDataCloud) : "";
  if (fromCloud) return { label: fromCloud, place: fromCloud };

  const nominatim = new URL("https://nominatim.openstreetmap.org/reverse");
  nominatim.searchParams.set("lat", String(lat));
  nominatim.searchParams.set("lon", String(lng));
  nominatim.searchParams.set("format", "json");
  nominatim.searchParams.set("accept-language", "sv");
  nominatim.searchParams.set("zoom", "18");
  return nominatimReverseLabel(await fetchJson(nominatim.toString()));
}

/**
 * Reverse-geocode from the browser on the static site.
 * Photon and BigDataCloud allow HTTPS calls without an API key. Nominatim is the last try.
 * A missing label never throws: the caller still keeps the coordinates and gets "Din plats".
 */
export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  const found = await reverseLookup(lat, lng).catch(() => null);
  return found?.label || PLACE_FALLBACK;
}

/** Town/city for a point ("Lidingö"), "" when unknown. Never throws. */
export async function reverseGeocodePlace(lat: number, lng: number): Promise<string> {
  const found = await reverseLookup(lat, lng).catch(() => null);
  return cleanPlaceName(found?.place) || "";
}

export type LocationFailure = "denied" | "timeout" | "unavailable" | "unsupported";

export class LocationError extends Error {
  code: number;
  reason: LocationFailure;
  constructor(reason: LocationFailure) {
    super(reason);
    this.reason = reason;
    this.code = reason === "denied" ? 1 : reason === "unavailable" ? 2 : reason === "timeout" ? 3 : 0;
  }
}

export function locationFailure(error: unknown): LocationFailure {
  const code = geoCode(error);
  if (typeof window !== "undefined" && window.isSecureContext === false) return "unsupported";
  if (code === 1) return "denied";
  if (code === 2) return "unavailable";
  if (code === 3) return "timeout";
  return "unsupported";
}

function geoCode(error: unknown) {
  if (error && typeof error === "object" && "code" in error) {
    const code = Number((error as { code: number }).code);
    if (Number.isFinite(code)) return code;
  }
  return 0;
}

export function locationErrorSv(error: unknown) {
  const reason = locationFailure(error);
  if (reason === "unsupported" && typeof window !== "undefined" && window.isSecureContext === false) {
    return "Platstjänster kräver en säker anslutning (https). Välj en adress i stället.";
  }
  if (reason === "denied") return "Plats är avstängd. Slå på den i inställningarna, eller välj en adress.";
  if (reason === "unavailable") return "Ingen plats hittades. Försök igen eller välj en adress.";
  if (reason === "timeout") return "Det tog för lång tid. Försök igen eller välj en adress.";
  return "Ingen platstjänst. Välj en adress.";
}

type NativeGeo = {
  getCurrentPosition: (options?: PositionOptions) => Promise<GeolocationPosition>;
};

/** Capacitor Geolocation plugin, only if the native app bundles it. Otherwise the web API is used. */
function nativeGeolocation(): NativeGeo | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> } }).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  const plugin = cap.Plugins?.Geolocation as NativeGeo | undefined;
  return plugin && typeof plugin.getCurrentPosition === "function" ? plugin : null;
}

export function isNativeApp() {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

/**
 * Reads the position with watchPosition so the time the user spends on the iOS permission prompt
 * does not eat the GPS timeout the way getCurrentPosition's timeout can, and so a late fix still arrives.
 * Resolves on the first fix; rejects with the GeolocationPositionError code.
 */
function requestPosition(options: { enableHighAccuracy: boolean; maximumAge: number; waitMs: number }): Promise<GeolocationPosition> {
  const native = nativeGeolocation();
  if (native) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new LocationError("timeout")), options.waitMs + 2000);
      native
        .getCurrentPosition({ enableHighAccuracy: options.enableHighAccuracy, maximumAge: options.maximumAge, timeout: options.waitMs })
        .then((position) => {
          clearTimeout(timer);
          resolve(position);
        })
        .catch((error: unknown) => {
          clearTimeout(timer);
          reject(error);
        });
    });
  }
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation || (typeof window !== "undefined" && window.isSecureContext === false)) {
      reject(new LocationError("unsupported"));
      return;
    }
    let watchId: number | null = null;
    let done = false;
    const timer = { id: undefined as ReturnType<typeof setTimeout> | undefined };
    const finish = (ok: boolean, value: GeolocationPosition | unknown) => {
      if (done) return;
      done = true;
      if (timer.id) clearTimeout(timer.id);
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      if (ok) resolve(value as GeolocationPosition);
      else reject(value);
    };
    timer.id = setTimeout(() => finish(false, new LocationError("timeout")), options.waitMs);
    try {
      watchId = navigator.geolocation.watchPosition(
        (position) => finish(true, position),
        (error) => {
          const code = geoCode(error);
          // A temporary "unavailable" can be followed by a fix; only denial ends the watch early.
          if (code === 1) finish(false, error);
          else if (code === 2) lastUnavailable = error;
        },
        { enableHighAccuracy: options.enableHighAccuracy, maximumAge: options.maximumAge, timeout: options.waitMs },
      );
    } catch {
      // Very old web views without watchPosition.
      navigator.geolocation.getCurrentPosition(
        (position) => finish(true, position),
        (error) => finish(false, error),
        { enableHighAccuracy: options.enableHighAccuracy, maximumAge: options.maximumAge, timeout: options.waitMs },
      );
    }
  });
}

let lastUnavailable: unknown = null;

/**
 * One watch with a generous wait: the iOS permission prompt can stay open for a while, and a cached
 * fix (maximumAge) answers instantly. If high accuracy gives nothing, one coarse try with an older cached fix.
 */
async function readBestPosition(waitMs: number): Promise<GeolocationPosition> {
  lastUnavailable = null;
  try {
    return await requestPosition({ enableHighAccuracy: true, maximumAge: 60_000, waitMs: Math.max(15_000, waitMs) });
  } catch (error) {
    const code = geoCode(error);
    if (code === 1 || code === 0) throw error;
  }
  try {
    return await requestPosition({ enableHighAccuracy: false, maximumAge: 300_000, waitMs: 8_000 });
  } catch (error) {
    if (geoCode(error) === 3 && lastUnavailable) throw lastUnavailable;
    throw error;
  }
}

function toPoint(position: GeolocationPosition) {
  return {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
  };
}

/** Current coordinates, with cached and coarse fallbacks. */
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