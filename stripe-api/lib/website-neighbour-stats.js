import areas from "./website-areas.js";

const norm = (s) => typeof s === "string" ? s.normalize("NFC").trim().toLowerCase() : "";
const town = (k) => String(areas[k][0]).split(", ")[0];
const byName = new Map();
for (const [k, v] of Object.entries(areas)) {
  const primary = norm(town(k));
  if (primary && !byName.has(primary)) byName.set(primary, k);
}
for (const [k, v] of Object.entries(areas)) {
  for (const name of String(v[0]).split(", ").map(norm)) {
    if (name && !byName.has(name)) byName.set(name, k);
  }
}

function zipArea(v) {
  if (typeof v === "number" && Number.isInteger(v)) v = String(v);
  if (typeof v !== "string") return null;
  const pc = v.replace(/\s/g, "").replace(/^SE-?/i, "");
  if (/^[1-9][0-9]{4}$/.test(pc) && Object.hasOwn(areas, pc.slice(0, 3))) return pc.slice(0, 3);
  return null;
}
const textArea = (v) => {
  if (typeof v !== "string") return null;
  const parts = v.split(/[,·/]/).map((s) => s.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const m = parts[i].match(/(?:^|\s)([1-9][0-9]{2})\s?([0-9]{2})(?:\s|$)/);
    if (m) {
      const a = zipArea(m[1] + m[2]);
      if (a) return a;
    }
    if (byName.has(norm(parts[i]))) return byName.get(norm(parts[i]));
  }
  return null;
};

function locationArea(value) {
  if (typeof value === "string") return textArea(value);
  if (!value || typeof value !== "object") return null;
  const direct = zipArea(value.zip) || zipArea(value.postcode) || zipArea(value.postalCode) || textArea(value.city) ||
    textArea(value.formattedAddress) || textArea(value.line) || textArea(value.areaLabel) || textArea(value.serviceArea);
  if (direct) return direct;
  if (typeof value.area === "string" && Object.hasOwn(areas, value.area)) return value.area;
  const lat = value.lat ?? value.fuzzLat, lng = value.lng ?? value.fuzzLng;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let best = null, distance = Infinity;
  for (const [k, v] of Object.entries(areas)) {
    const d = Math.hypot((Number(v[1]) - lng) * Math.cos(lat * Math.PI / 180), Number(v[2]) - lat);
    if (d < distance) { distance = d; best = k; }
  }
  return distance <= 0.6 ? best : null;
}
const first = (values) => {
  for (const v of values) {
    const a = locationArea(v);
    if (a) return a;
  }
  return null;
};
const excluded = (u) => !u || u.reviewAccount === true || ["deleted", "blocked", "disabled"].includes(u.status);
const unpublished = new Set(["draft", "pending_review", "pending", "rejected", "deleted", "cancelled", "canceled"]);
const time = (v) => {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.seconds === "number") return v.seconds * 1000;
  return Date.parse(v) || Number(v) || 0;
};

async function all(db, name, fields) {
  const snap = await db.collection(name).select(...fields).get();
  return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
}
async function docs(db, refs, fieldMask) {
  const out = [];
  for (let i = 0; i < refs.length; i += 200) {
    const batch = refs.slice(i, i + 200);
    if (typeof db.getAll === "function") out.push(...await db.getAll(...batch, { fieldMask }));
    else out.push(...await Promise.all(batch.map((r) => r.get())));
  }
  return out.map((s) => s.exists ? s.data() : null);
}
function add(map, id, value) {
  if (!id || !value) return;
  if (!map.has(id)) map.set(id, []);
  map.get(id).push(value);
}

export function aggregateNeighbourStats({ users, addresses = [], profiles = [], businesses = [], jobs = [], recent = new Map() }) {
  const valid = users.filter((u) => !excluded(u));
  const ids = new Set(valid.map((u) => u.id));
  const addressMap = new Map(), jobMap = new Map();
  for (const a of [...addresses].sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true))) add(addressMap, a.ownerId, a);
  for (const j of [...jobs].sort((a, b) => time(b.createdAt) - time(a.createdAt))) add(jobMap, j.ownerId, j);
  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const businessMap = new Map(businesses.map((b) => [b.id, b]));
  const people = [], helpers = [];
  const userAreas = new Map();

  for (const u of valid) {
    const business = businessMap.get(u.id), profile = profileMap.get(u.id);
    const pre = u.preregistration && typeof u.preregistration === "object" ? u.preregistration : null;
    const helper = Boolean(business) || ["company", "business", "helper"].includes(u.accountType) || pre?.role === "helper";
    const area = first([
      pre, { zip: u.zip, city: u.city },
      ...(addressMap.get(u.id) || []),
      profile, business,
      ...(recent.get(u.id) || []),
      ...(jobMap.get(u.id) || []),
    ]);
    userAreas.set(u.id, area);
    people.push({ person: u.id, area, role: helper ? "help" : "person" });
    if (helper) {
      // Match the helper's declared service area when available.
      const helperArea = first([pre?.role === "helper" ? pre : null, business, profile, ...(addressMap.get(u.id) || [])]) || area;
      helpers.push({ person: u.id, area: helperArea, role: "help" });
    }
  }

  const work = jobs.filter((j) => ids.has(j.ownerId) && !unpublished.has(j.status) && j.deleted !== true)
    .map((j) => ({ person: j.ownerId, area: first([j.location, j]) || userAreas.get(j.ownerId) || null, role: "job" }));

  function count(filter) {
    const ps = people.filter(filter), hs = helpers.filter(filter), js = work.filter(filter);
    return {
      people: new Set([...ps.map((p) => p.person), ...hs.map((p) => p.person)]).size,
      helpers: new Set(hs.map((p) => p.person)).size,
      jobs: js.length,
    };
  }
  const localCodes = new Set([...people, ...helpers, ...work].map((x) => x.area).filter(Boolean));
  const local = {};
  for (const code of localCodes) {
    const c = count((x) => x.area === code);
    const persons = new Set([...helpers, ...work].filter((x) => x.area === code).map((x) => x.person));
    local[code] = { ...c, active: c.helpers > 0 && c.jobs > 0 && persons.size >= 2 ? 1 : 0 };
  }
  const cities = {};
  for (const city of new Set([...localCodes].map(town))) {
    cities[city] = count((x) => x.area && town(x.area) === city);
  }
  return { ...count(() => true), areas: new Set(people.map((p) => p.area).filter(Boolean)).size, local, cities };
}

async function load(db) {
  const [users, addresses, profiles, businesses, allJobs] = await Promise.all([
    all(db, "users", ["preregistration.zip", "preregistration.city", "preregistration.area", "preregistration.role", "city", "zip", "accountType", "status", "reviewAccount"]),
    all(db, "addresses", ["ownerId", "formattedAddress", "line", "zip", "postcode", "postalCode", "city", "isDefault", "lat", "lng"]),
    all(db, "profiles", ["city", "lat", "lng"]),
    all(db, "businesses", ["city", "serviceArea", "lat", "lng"]),
    all(db, "jobs", ["ownerId", "createdAt", "status", "deleted", "areaLabel", "fuzzLat", "fuzzLng"]),
  ]);
  const ids = new Set(users.filter((u) => !excluded(u)).map((u) => u.id));
  const jobs = allJobs.filter((j) => ids.has(j.ownerId));
  const locations = jobs.length ? await docs(db, jobs.map((j) => db.collection("jobs").doc(j.id).collection("private").doc("address")), ["formattedAddress", "lat", "lng"]) : [];
  jobs.forEach((j, i) => { j.location = locations[i]; });
  const valid = users.filter((u) => ids.has(u.id));
  const history = valid.length ? await docs(db, valid.map((u) => db.collection("users").doc(u.id).collection("private").doc("recentAddresses")), ["items"]) : [];
  const recent = new Map();
  history.forEach((h, i) => {
    if (Array.isArray(h?.items)) recent.set(valid[i].id, [...h.items].sort((a, b) => Number(b?.usedAt || 0) - Number(a?.usedAt || 0)));
  });
  return aggregateNeighbourStats({ users, addresses, profiles, businesses, jobs, recent });
}

let cached = null;
export function clearNeighbourStatsCache() { cached = null; }
export function getWebsiteNeighbourStats(db, now = Date.now()) {
  if (cached && cached.db === db && now - cached.at < 5 * 60 * 1000) return cached.promise;
  const entry = { db, at: now, promise: null };
  entry.promise = load(db).catch((e) => { if (cached === entry) cached = null; throw e; });
  cached = entry;
  return entry.promise;
}
