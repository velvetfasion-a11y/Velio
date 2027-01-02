import data from "./sweden-counties.js";

export const CACHE_MS = 5 * 60 * 1000;
const norm = (s) => typeof s === "string" ? s.normalize("NFC").trim().toLowerCase() : "";
const countyByChar = (ch) => ch && /^[0-9A-Z]$/.test(ch) && ch !== "X" ? (data.order[parseInt(ch, 36)] || null) : null;
// The postcode index uses "x" for missing prefixes.
function postcodeCounty(value) {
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

function first(...values) {
  for (const v of values) if (v) return v;
  return null;
}

function addressCounty(address) {
  if (!address || typeof address !== "object") return null;
  const direct = postcodeCounty(address.zip) || postcodeCounty(address.postcode) || cityCounty(address.city);
  if (direct) return direct;
  const text = typeof address.formattedAddress === "string" ? address.formattedAddress :
    typeof address.line === "string" ? address.line : "";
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

export function userCounty(user, { addresses = [], profile = null, business = null } = {}) {
  const pre = user.preregistration;
  if (pre && typeof pre === "object") {
    const c = postcodeCounty(pre.zip) || cityCounty(pre.city);
    if (c) return { county: c, source: "preregistration" };
  }
  const sorted = [...addresses].sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true));
  const c = first(
    postcodeCounty(user.zip), cityCounty(user.city),
    ...sorted.map(addressCounty),
    cityCounty(profile?.city),
    cityCounty(business?.city), placeCounty(business?.serviceArea),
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

export function aggregateRegistrations({ users, addresses = [], profiles = [], businesses = [] }, now = Date.now()) {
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
    if (!user || user.reviewAccount === true || ["deleted", "blocked", "disabled"].includes(user.status)) continue;
    const business = businessMap.get(user.id) || null;
    const { county } = userCounty(user, { addresses: byAddress.get(user.id) || [], profile: profileMap.get(user.id) || null, business });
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

export function protect(n) {
  return n > 0 && n < 5 ? "<5" : n;
}

export function publicRegistrationMap(stats) {
  const rows = [...stats.counties.map((c) => ({ id: c.id, name: c.name, count: c.total })),
    { id: "unknown", name: "Okänt område", count: stats.unknown.total }];
  const hidden = rows.filter((r) => r.count > 0 && r.count < 5);
  const hiddenSum = hidden.reduce((s, r) => s + r.count, 0);
  // Prevent subtracting the displayed counties from the total to recover a small group.
  if (stats.total >= 5 && hidden.length > 0 && hiddenSum < 5) {
    const additional = rows.filter((r) => r.count >= 5).sort((a, b) => a.count - b.count)[0];
    if (additional) additional.suppressed = true;
  }
  const out = rows.map((r) => ({
    id: r.id, name: r.name,
    count: r.suppressed ? "hidden" : protect(r.count),
  }));
  return {
    total: protect(stats.total),
    counties: out.slice(0, -1),
    unknown: out[out.length - 1].count,
  };
}

async function readAll(db, collection, fields) {
  const snap = await db.collection(collection).select(...fields).get();
  return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
}

export async function loadRegistrationStats(db) {
  const [users, addresses, profiles, businesses] = await Promise.all([
    readAll(db, "users", ["preregistration.zip", "preregistration.city", "preregistration.role", "city", "zip", "accountType", "createdAt", "status", "reviewAccount"]),
    readAll(db, "addresses", ["ownerId", "formattedAddress", "line", "zip", "postcode", "city", "isDefault"]),
    readAll(db, "profiles", ["city"]),
    readAll(db, "businesses", ["city", "serviceArea"]),
  ]);
  return aggregateRegistrations({ users, addresses, profiles, businesses });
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
