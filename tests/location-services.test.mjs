import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanPlaceName, photonTown, nominatimTown, reverseGeocode, reverseGeocodePlace, capturePosition, locationFailure } from "../src/lib/velio/geo.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("place names drop administrative 'District'/'distrikt'/'kommun'", () => {
  assert.equal(cleanPlaceName("Gudmundrå District"), "Gudmundrå");
  assert.equal(cleanPlaceName("Gudmundrå distrikt"), "Gudmundrå");
  assert.equal(cleanPlaceName("Kramfors kommun"), "Kramfors");
  assert.equal(cleanPlaceName("Västernorrlands län"), "");
  assert.equal(cleanPlaceName("Lidingö"), "Lidingö");
});

test("Photon: distrikt in `city` yields the town instead", () => {
  assert.equal(photonTown({ city: "Gudmundrå District", district: "Kramfors" }), "Kramfors");
  assert.equal(photonTown({ city: "Lidingö", district: "Torsvik" }), "Lidingö");
  assert.equal(photonTown({ city: "Stockholm", locality: "Klara", district: "Norrmalm" }), "Stockholm");
});

test("Nominatim: town wins over a 'District' city", () => {
  assert.equal(nominatimTown({ town: "Kramfors", city: "Gudmundrå District", municipality: "Kramfors kommun" }), "Kramfors");
  assert.equal(nominatimTown({ town: "Lidingö", suburb: "Torsvik" }), "Lidingö");
  assert.equal(nominatimTown({ city: "Gudmundrå District" }), "Gudmundrå");
});

test("saved job area 'Gudmundrå District' shows a clean name", () => {
  const data = read("src/lib/velio/data.ts");
  const fn = data.slice(data.indexOf("export function publicAreaLabel"), data.indexOf("export function publicServiceArea"));
  assert.equal((fn.match(/district\|distrikt/g) ?? []).length, 2);
});

function mockFetch(routes) {
  globalThis.fetch = async (url) => {
    const key = Object.keys(routes).find((part) => String(url).includes(part));
    if (!key || routes[key] === null) return { ok: false, json: async () => ({}) };
    return { ok: true, json: async () => routes[key] };
  };
}

test("reverse geocode: street + town label, town for job areas", async () => {
  mockFetch({
    "photon.komoot.io/reverse": {
      features: [{ properties: { countrycode: "SE", street: "Lejonvägen", housenumber: "3", postcode: "181 32", district: "Torsvik", city: "Lidingö" } }],
    },
    "bigdatacloud": null,
  });
  assert.equal(await reverseGeocode(59.3667, 18.135), "Lejonvägen 3, 181 32 Lidingö");
  assert.equal(await reverseGeocodePlace(59.3667, 18.135), "Lidingö");
});

test("reverse geocode: Kramfors is not 'Gudmundrå District'", async () => {
  mockFetch({
    "photon.komoot.io/reverse": {
      features: [{ properties: { countrycode: "SE", name: "DollarStore", street: "Industrivägen", housenumber: "2", postcode: "872 30", district: "Kramfors", city: "Gudmundrå District" } }],
    },
    "bigdatacloud": null,
  });
  assert.equal(await reverseGeocodePlace(62.9333, 17.7833), "Kramfors");
  assert.equal(await reverseGeocode(62.9333, 17.7833), "Industrivägen 2, 872 30 Kramfors");
});

test("reverse geocode failure keeps a sensible label, never coordinates", async () => {
  mockFetch({ "photon.komoot.io": null, bigdatacloud: null, nominatim: null });
  assert.equal(await reverseGeocode(59.3, 18.1), "Din plats");
  assert.equal(await reverseGeocodePlace(59.3, 18.1), "");
});

function mockGeo({ deny = false, fixes = true } = {}) {
  const calls = [];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    geolocation: {
      watchPosition(success, error, options) {
        calls.push(options);
        setTimeout(() => {
          if (deny) error({ code: 1, message: "denied" });
          else if (fixes) success({ coords: { latitude: 59.3667, longitude: 18.135, accuracy: 12 } });
        }, 5);
        return calls.length;
      },
      clearWatch() {},
      getCurrentPosition() {},
    },
  } });
  globalThis.window = { isSecureContext: true };
  return calls;
}

test("current position resolves from the watch and uses a cached fix first", async () => {
  const calls = mockGeo();
  const point = await capturePosition(12_000);
  assert.equal(point.lat, 59.3667);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].maximumAge >= 60_000);
});

test("denied permission rejects with code 1 and reason 'denied'", async () => {
  const calls = mockGeo({ deny: true });
  await assert.rejects(capturePosition(12_000), (error) => {
    assert.equal(error.code, 1);
    assert.equal(locationFailure(error), "denied");
    return true;
  });
  assert.equal(calls.length, 1, "no retries after a denial");
});

test("location state: a chosen GPS/Senaste place is not reset to Hem by the address sync", () => {
  const cloud = read("src/lib/firebase/cloud.ts");
  assert.match(cloud, /const chosenFree =/);
  assert.match(cloud, /chosenFree\s*\?\s*null/);
  const store = read("src/lib/velio/store.ts");
  assert.match(store, /placeChoice: "free"/);
  assert.match(store, /placeChoice: "saved"/);
});

test("Jobbområde: current location sets the area immediately and the confirm button is black", () => {
  const area = read("src/components/velio/work-area.tsx");
  const locate = area.slice(area.indexOf("const locateMe = async"), area.indexOf("const save = async"));
  assert.match(locate, /await setWorkArea\(/);
  assert.match(locate, /radiusKm: km/);
  assert.doesNotMatch(area, /#0052FF/);
  assert.match(area, /<LocationProblem/);
});

test("every 'nuvarande plats' button shows progress and a failure explanation", () => {
  for (const file of ["src/components/velio/flows.tsx", "src/components/velio/profile.tsx", "src/components/velio/address-search.tsx", "src/components/velio/work-area.tsx"]) {
    const src = read(file);
    assert.match(src, /animate-spin/, file);
    assert.match(src, /LocationProblem/, file);
  }
  const feedback = read("src/components/velio/location-status.tsx");
  assert.match(feedback, /app-settings:/);
  assert.match(feedback, /Försök igen/);
});

test("Välj plats sheet is compact: search on top, current location row, chips, one-line Senaste with menu", () => {
  const sheet = read("src/components/velio/place-sheet.tsx");
  assert.match(sheet, /placeholder="Sök adress"/);
  assert.match(sheet, /Nuvarande plats/);
  assert.match(sheet, /place-saved-chips/);
  assert.match(sheet, /MoreHorizontal/);
  assert.match(sheet, /Spara som Hem/);
  assert.match(sheet, /Spara som Jobb/);
  assert.match(sheet, /Ta bort/);
  assert.doesNotMatch(sheet, /Välj en annan plats/);
  assert.doesNotMatch(sheet, /Adresser från OpenStreetMap/);
  assert.doesNotMatch(sheet, /bg-ink|bg-black(?!\/)|#0052FF/);
  assert.match(read("src/components/velio/VelioApp.tsx"), /place-sheet/);
});

test("header pill: short address label, town for GPS, always one line", async () => {
  const { shortPlaceLabel } = await import("../src/lib/velio/geo.ts");
  assert.equal(shortPlaceLabel("Norrmalmstorg 2, 111 46 Stockholm"), "Norrmalmstorg 2");
  assert.equal(shortPlaceLabel("Lejonvägen, 181 32 Lidingö", true), "Lidingö");
  assert.equal(shortPlaceLabel("Upplands Väsby"), "Upplands Väsby");
  assert.equal(shortPlaceLabel("Gudmundrå District", true), "Gudmundrå");
  assert.equal(shortPlaceLabel("Industrivägen 2, 872 30 Gudmundrå District", true), "Gudmundrå");
  assert.equal(shortPlaceLabel("Din plats", true), "Din plats");
  assert.equal(shortPlaceLabel("59.3667, 18.1350", true), "Din plats");
  assert.equal(shortPlaceLabel("111 46 Stockholm"), "Stockholm");
  const css = read("src/components/velio/customer-home.css");
  const pill = css.slice(css.indexOf(".vh-home .vh-home-place > span"));
  assert.match(pill, /white-space: nowrap/);
  assert.match(pill, /text-overflow: ellipsis/);
  for (const file of ["src/components/velio/header.tsx", "src/components/velio/business-home.tsx", "src/components/velio/work-area.tsx"]) {
    assert.match(read(file), /velio-place-oneline/);
  }
});
