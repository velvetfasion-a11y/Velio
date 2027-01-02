import data from "./sweden-counties.js";
import boundaries from "./sweden-county-boundaries.js";

export const CACHE_MS = 5 * 60 * 1000;
const norm = (s) => typeof s === "string" ? s.normalize("NFC").trim().toLowerCase() : "";
const countyByChar = (ch) => ch && /^[0-9A-Z]$/.test(ch) && ch !== "X" ? (data.order[parseInt(ch, 36)] || null) : null;
// The postcode index uses "x" for missing prefixes.
function postcodeCounty(value) {
  if (typeof value === "number" && Number.isInteger(value)) value = String(value);
  if (typeof value !== "string") return null;
  const pc = value.replace(/\s/g, "").replace(/^SE-?/i, "");
  if (!/^[1-9][0-9]{4}$/.test(pc)) return null;
  if (Object.hasOwn(data.exceptions, pc)) return countyByChar(data.exceptions[pc]);
  return countyByChar(data.posts[Number(pc.slice(0, 3)) - 100]);
}

const cities = new Map(Object.entries(data.cities));
function cityCounty(value) {
  const n = norm(value);
  if (!n) return null;
  for (const [id, c] of Object.entries(data.counties)) {
    if (n === norm(c.name)) return id;
  }
  // A county name used as a city means the city itself (Stockholm, Uppsala, ...).
  if (cities.has(n)) return countyByChar(cities.get(n));
  return null;
}

function coordinateCounty(address) {
  if (!address || typeof address !== "object") return null;
  const lat = address.lat ?? address.latitude ?? address.fuzzLat;
  const lng = address.lng ?? address.longitude ?? address.fuzzLng;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let nearest = null, distance = Infinity;
  for (const [id, polygons] of Object.entries(boundaries)) {
    for (const polygon of polygons) {
      let inside = false;
      for (const ring of polygon) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [ax, ay] = ring[j], [bx, by] = ring[i];
          if ((ay > lat) !== (by > lat) && lng < (bx - ax) * (lat - ay) / (by - ay) + ax) inside = !inside;
          // Only nearby coastal points need a fallback; the simplified coastline may omit small islands.
          const scale = Math.cos(lat * Math.PI / 180);
          const px = (lng - ax) * scale, py = lat - ay, dx = (bx - ax) * scale, dy = by - ay;
          const length = dx * dx + dy * dy;
          const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
          const dist = Math.hypot(px - t * dx, py - t * dy);
          if (dist < distance) { distance = dist; nearest = id; }
        }
      }
      if (inside) return id;
    }
  }
  return distance <= 0.2 ? nearest : null;
}

function first(...values) {
  for (const v of values) if (v) return v;
  return null;
}

function addressCounty(address) {
  if (typeof address === "string") address = { line: address };
  if (!address || typeof address !== "object") return null;
  const direct = postcodeCounty(address.zip) || postcodeCounty(address.postcode) || postcodeCounty(address.postalCode) || cityCounty(address.city);
  if (direct) return direct;
  return addressTextCounty(address) || coordinateCounty(address);
}

function addressTextCounty(address) {
  const text = [address.formattedAddress, address.line, address.areaLabel].find((v) => typeof v === "string" && v.trim()) || "";
  if (!text) return null;
  const segments = text.split(/[,·]/).map((s) => s.trim()).filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i--) {
    const m = segments[i].match(/(?:^|\s)([1-9][0-9]{2})\s?([0-9]{2})(?:\s|$)/);
    if (m) {
      const c = postcodeCounty(m[1] + m[2]);
      if (c) return c;
    }
    const c = cityCounty(segments[i]);
    if (c) return c;
  }
  return null;
}

function placeCounty(value) {
  if (typeof value !== "string") return null;
  return first(...value.split(/[,·/]/).map((s) => cityCounty(s)));
}

export function userCounty(user, { addresses = [], profile = null, business = null, fallbacks = [] } = {}) {
  const pre = user.preregistration;
  if (pre && typeof pre === "object") {
    const c = postcodeCounty(pre.zip) || cityCounty(pre.city) ||
      (typeof pre.area === "string" && /^[1-9][0-9]{2}$/.test(pre.area) ? postcodeCounty(pre.area + "00") : placeCounty(pre.area));
    if (c) return { county: c, source: "preregistration" };
  }
  const sorted = [...addresses].sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true));
  const c = first(
    postcodeCounty(user.zip), cityCounty(user.city),
    ...sorted.map(addressCounty),
    cityCounty(profile?.city),
    cityCounty(profile?.postalCity), addressCounty(profile?.address),
    cityCounty(business?.city), placeCounty(business?.serviceArea),
    ...fallbacks.map(addressCounty),
    coordinateCounty(profile), coordinateCounty(business),
  );
  return c ? { county: c, source: "account" } : { county: null, source: "unknown" };
}

function millis(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.seconds === "number") return v.seconds * 1000;
  if (v instanceof Date) return v.getTime();
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : 0;
}

const excluded = (user) => !user || user.reviewAccount === true || ["deleted", "blocked", "disabled"].includes(user.status);

export function aggregateRegistrations({ users, addresses = [], profiles = [], businesses = [], fallbacks = new Map() }, now = Date.now()) {
  const byAddress = new Map();
  for (const a of addresses) {
    if (!a.ownerId) continue;
    if (!byAddress.has(a.ownerId)) byAddress.set(a.ownerId, []);
    byAddress.get(a.ownerId).push(a);
  }
  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const businessMap = new Map(businesses.map((b) => [b.id, b]));
  const counties = Object.fromEntries(data.order.map((id) => [id, {
    id, name: data.counties[id].name, total: 0, preregistered: 0, full: 0,
    customers: 0, helpers: 0, both: 0, last7Days: 0, last30Days: 0,
  }]));
  const unknown = { id: "unknown", name: "Okänt område", total: 0, preregistered: 0, full: 0, customers: 0, helpers: 0, both: 0, last7Days: 0, last30Days: 0 };
  let total = 0;
  for (const user of users) {
    if (excluded(user)) continue;
    const business = businessMap.get(user.id) || null;
    const { county } = userCounty(user, { addresses: byAddress.get(user.id) || [], profile: profileMap.get(user.id) || null, business, fallbacks: fallbacks.get(user.id) || [] });
    const row = county ? counties[county] : unknown;
    const pre = user.preregistration && typeof user.preregistration === "object" ? user.preregistration : null;
    const helper = Boolean(business) || user.accountType === "company" || user.accountType === "business" ||
      user.accountType === "helper" || pre?.role === "helper";
    // An account holder can request help; count the chosen pre-registration role when present.
    const customer = pre ? pre.role === "customer" : !helper;
    row.total++;
    total++;
    if (pre) row.preregistered++; else row.full++;
    if (helper && customer) row.both++;
    else if (helper) row.helpers++;
    else row.customers++;
    const created = millis(user.createdAt);
    if (created && now - created <= 7 * 86400000) row.last7Days++;
    if (created && now - created <= 30 * 86400000) row.last30Days++;
  }
  return { total, counties: Object.values(counties), unknown };
}

// Julia decided that the public map shows exact aggregate counts, including small ones.
export function publicRegistrationMap(stats) {
  return {
    total: stats.total,
    counties: stats.counties.map((c) => ({ id: c.id, name: c.name, count: c.total })),
    unknown: stats.unknown.total,
  };
}

async function readAll(db, collection, fields) {
  const snap = await db.collection(collection).select(...fields).get();
  return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
}

async function readDocuments(db, refs, fieldMask) {
  const out = [];
  for (let i = 0; i < refs.length; i += 200) {
    const batch = refs.slice(i, i + 200);
    if (typeof db.getAll === "function") out.push(...await db.getAll(...batch, { fieldMask }));
    else out.push(...await Promise.all(batch.map((ref) => ref.get())));
  }
  return out;
}

function add(map, id, value) {
  if (!id || !value) return;
  if (!map.has(id)) map.set(id, []);
  map.get(id).push(value);
}

export async function loadRegistrationStats(db) {
  const [users, addresses, profiles, businesses] = await Promise.all([
    readAll(db, "users", ["preregistration.zip", "preregistration.city", "preregistration.area", "preregistration.role", "city", "zip", "accountType", "createdAt", "status", "reviewAccount"]),
    readAll(db, "addresses", ["ownerId", "formattedAddress", "line", "zip", "postcode", "postalCode", "city", "isDefault", "lat", "lng"]),
    readAll(db, "profiles", ["city", "lat", "lng"]),
    readAll(db, "businesses", ["city", "serviceArea", "lat", "lng"]),
  ]);
  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const businessMap = new Map(businesses.map((b) => [b.id, b]));
  const addressMap = new Map();
  for (const a of addresses) add(addressMap, a.ownerId, a);
  let missing = users.filter((u) => !excluded(u) && !userCounty(u, {
    addresses: addressMap.get(u.id) || [], profile: profileMap.get(u.id) || null, business: businessMap.get(u.id) || null,
  }).county);
  const fallbacks = new Map();

  // Private location history is used only to derive aggregate county counts.
  if (missing.length) {
    const refs = missing.map((u) => db.collection("users").doc(u.id).collection("private").doc("recentAddresses"));
    const recent = await readDocuments(db, refs, ["items"]);
    recent.forEach((snap, i) => {
      const items = snap.exists ? snap.data()?.items : null;
      if (!Array.isArray(items)) return;
      for (const item of [...items].sort((a, b) => Number(b?.usedAt || 0) - Number(a?.usedAt || 0))) add(fallbacks, missing[i].id, item);
    });
    missing = missing.filter((u) => !(fallbacks.get(u.id) || []).some(addressCounty));
  }

  if (missing.length) {
    const ids = new Set(missing.map((u) => u.id));
    const jobs = (await readAll(db, "jobs", ["ownerId", "createdAt", "areaLabel", "fuzzLat", "fuzzLng"]))
      .filter((j) => ids.has(j.ownerId))
      .sort((a, b) => millis(b.createdAt) - millis(a.createdAt));
    if (jobs.length) {
      const refs = jobs.map((j) => db.collection("jobs").doc(j.id).collection("private").doc("address"));
      const locations = await readDocuments(db, refs, ["formattedAddress", "lat", "lng"]);
      locations.forEach((snap, i) => {
        const job = jobs[i];
        if (snap.exists) add(fallbacks, job.ownerId, snap.data());
        add(fallbacks, job.ownerId, { areaLabel: job.areaLabel, fuzzLat: job.fuzzLat, fuzzLng: job.fuzzLng });
      });
    }
  }
  return aggregateRegistrations({ users, addresses, profiles, businesses, fallbacks });
}

let cached = null;
export function clearRegistrationMapCache() { cached = null; }

export async function getPublicRegistrationMap(db, now = Date.now()) {
  if (cached && cached.db === db && now - cached.at < CACHE_MS) return cached.promise;
  const entry = { db, at: now, promise: null };
  entry.promise = loadRegistrationStats(db).then(publicRegistrationMap).catch((error) => {
    if (cached === entry) cached = null;
    throw error;
  });
  cached = entry;
  return entry.promise;
}
