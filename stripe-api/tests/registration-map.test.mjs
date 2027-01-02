import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";

register(new URL("../tests/moderation-owner-loader.mjs", import.meta.url));
const { default: support } = await import("../api/support/[...path].js");
const { default: admin } = await import("../api/admin/[...path].js");
const {
  aggregateRegistrations, publicRegistrationMap, userCounty, clearRegistrationMapCache,
} = await import("../lib/registration-map.js");

const person = (id, zip, extra = {}) => ({ id, name: "Private Name", email: "private@example.com", preregistration: { zip, city: "", role: "customer" }, ...extra });

function database(seed) {
  let reads = 0;
  function collection(path) {
    return {
      doc(id) {
        const docPath = path + "/" + id;
        return {
          path: docPath,
          collection(child) { return collection(docPath + "/" + child); },
          async get() {
            reads++;
            const value = seed[docPath];
            return { exists: value !== undefined, data: () => value };
          },
        };
      },
      select(...fields) {
        return {
          async get() {
            reads++;
            const docs = (seed[path] || []).map((row) => ({
              id: row.id,
              data() {
                const out = {};
                for (const f of fields) {
                  const [a, b] = f.split(".");
                  if (b) {
                    if (row[a] && row[a][b] !== undefined) (out[a] ??= {})[b] = row[a][b];
                  } else if (row[a] !== undefined) out[a] = row[a];
                }
                return out;
              },
            }));
            return { docs };
          },
        };
      },
    };
  }
  return { get reads() { return reads; }, collection };
}

async function call(handler, path, method = "GET") {
  let status = 200, body;
  const headers = {};
  const res = {
    setHeader(k, v) { headers[k] = v; },
    status(c) { status = c; return this; },
    json(v) { body = v; return this; },
    end() { return this; },
  };
  await handler({ method, url: "/api/" + path.join("/"), query: { path: path.slice(1) }, headers: { origin: "https://velio.nu" } }, res);
  return { status, body, headers };
}

test("maps postcodes, cities and saved addresses to Swedish counties", () => {
  assert.equal(userCounty({ preregistration: { zip: "11122" } }).county, "Stockholm");
  assert.equal(userCounty({ preregistration: { zip: "411 01" } }).county, "Västra Götaland");
  assert.equal(userCounty({ preregistration: { zip: "21120" } }).county, "Skåne");
  assert.equal(userCounty({ preregistration: { zip: "62145" } }).county, "Gotland");
  assert.equal(userCounty({ preregistration: { zip: "98131" } }).county, "Norrbotten");
  assert.equal(userCounty({ preregistration: { zip: "00000", city: "Uppsala" } }).county, "Uppsala");
  assert.equal(userCounty({}, { addresses: [{ formattedAddress: "Gatan 1, 411 01 Göteborg" }] }).county, "Västra Götaland");
  assert.equal(userCounty({}, { profile: { city: "Umeå" } }).county, "Västerbotten");
  assert.equal(userCounty({}, { business: { serviceArea: "Visby, Gotland" } }).county, "Gotland");
  assert.deepEqual(userCounty({ preregistration: { zip: "", city: "Nowhere" } }), { county: null, source: "unknown" });
});

test("counts each registered user once and excludes review and deleted accounts", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  const stats = aggregateRegistrations({
    users: [
      person("a", "11122", { createdAt: "2027-01-01T00:00:00Z" }),
      person("b", "41101", { preregistration: { zip: "41101", role: "helper" } }),
      { id: "c", createdAt: "2026-11-01T00:00:00Z" },
      person("d", "11122", { reviewAccount: true }),
      person("e", "11122", { status: "deleted" }),
    ],
    addresses: [
      { ownerId: "a", formattedAddress: "Gatan 1, 211 20 Malmö", isDefault: true },
      { ownerId: "b", formattedAddress: "Gatan 2, 411 01 Göteborg" },
    ],
  }, now);
  assert.equal(stats.total, 3);
  const st = stats.counties.find((c) => c.id === "Stockholm");
  assert.equal(st.total, 1);
  assert.equal(st.last7Days, 1);
  assert.equal(st.preregistered, 1);
  assert.equal(stats.counties.find((c) => c.id === "Västra Götaland").helpers, 1);
  assert.equal(stats.unknown.total, 1);
  assert.equal(stats.counties.length, 21);
});

test("public statistics return exact counts, including small counties", () => {
  const users = [
    ...Array.from({ length: 8 }, (_, i) => person("s" + i, "11122")),
    ...Array.from({ length: 6 }, (_, i) => person("g" + i, "41101")),
    person("m", "21120"),
  ];
  const pub = publicRegistrationMap(aggregateRegistrations({ users }));
  assert.equal(pub.total, 15);
  assert.equal(pub.counties.find((c) => c.id === "Skåne").count, 1);
  assert.equal(pub.counties.find((c) => c.id === "Västra Götaland").count, 6);
  assert.equal(pub.counties.find((c) => c.id === "Stockholm").count, 8);
  const small = publicRegistrationMap(aggregateRegistrations({ users: users.slice(0, 3) }));
  assert.equal(small.total, 3);
});

test("public endpoint needs no sign-in, returns aggregates only and caches reads", async () => {
  clearRegistrationMapCache();
  const db = database({ users: Array.from({ length: 5 }, (_, i) => person("secret-id-" + i, "11122")) });
  globalThis.__moderationTestDb = db;
  const first = await call(support, ["support", "registration-map"]);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.deepEqual(Object.keys(first.body).sort(), ["counties", "total", "unknown"]);
  assert.equal(first.body.total, 5);
  const text = JSON.stringify(first.body);
  for (const secret of ["Private Name", "private@example.com", "secret-id", "11122"]) assert.equal(text.includes(secret), false);
  assert.match(first.headers["Cache-Control"], /s-maxage=300/);
  assert.equal(first.headers["Access-Control-Allow-Origin"], "https://velio.nu");
  const reads = db.reads;
  await call(support, ["support", "registration-map"]);
  assert.equal(db.reads, reads);
  assert.equal((await call(support, ["support", "registration-map"], "POST")).status, 405);
  assert.equal((await call(admin, ["admin", "registrations", "by-county"])).status, 401);
  assert.equal((await call(support, ["support", "moderate"], "POST")).status, 401);
  clearRegistrationMapCache();
});

test("production rewrite forwards the public map URL to the support function", async () => {
  const { readFile } = await import("node:fs/promises");
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(config.rewrites.find((r) => r.source === "/api/support/registration-map"), {
    source: "/api/support/registration-map",
    destination: "/api/support/multi?p=registration-map",
  });
  clearRegistrationMapCache();
  globalThis.__moderationTestDb = database({ users: [] });
  let status, body;
  const res = {
    setHeader() {},
    status(c) { status = c; return this; },
    json(v) { body = v; return this; },
    end() {},
  };
  await support({ method: "GET", url: "/api/support/multi?p=registration-map", query: { path: ["multi"], p: "registration-map" }, headers: { origin: "https://velio.nu" } }, res);
  assert.equal(status, 200);
  assert.equal(body.total, 0);
  clearRegistrationMapCache();
});

test("counts Kramfors from private recent addresses and falls back to job locations", async () => {
  clearRegistrationMapCache();
  const db = database({
    users: [
      { id: "kramfors" }, { id: "stockholm" }, { id: "job-user" }, { id: "coordinates" },
      { id: "unknown" }, { id: "review", reviewAccount: true },
    ],
    addresses: [{ ownerId: "stockholm", formattedAddress: "Testgatan 1, 111 46 Stockholm" }],
    "users/kramfors/private/recentAddresses": { items: [{ line: "Private street 1, 872 30 Kramfors", lat: 62.925, lng: 17.786, usedAt: 2 }] },
    "users/review/private/recentAddresses": { items: [{ line: "872 30 Kramfors" }] },
    jobs: [
      { id: "j1", ownerId: "job-user", createdAt: "2027-01-01" },
      { id: "j2", ownerId: "coordinates", createdAt: "2027-01-01", fuzzLat: 62.925, fuzzLng: 17.786 },
      { id: "j3", ownerId: "kramfors", createdAt: "2027-01-01" },
    ],
    "jobs/j1/private/address": { formattedAddress: "Private street 2, 753 20 Uppsala" },
  });
  globalThis.__moderationTestDb = db;
  const result = await call(support, ["support", "registration-map"]);
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(result.body.total, 5);
  const count = (id) => result.body.counties.find((c) => c.id === id).count;
  assert.equal(count("Västernorrland"), 2);
  assert.equal(count("Stockholm"), 1);
  assert.equal(count("Uppsala"), 1);
  assert.equal(result.body.unknown, 1);
  const text = JSON.stringify(result.body);
  for (const secret of ["Private street", "872", "Kramfors", "kramfors", "62.925"]) assert.equal(text.includes(secret), false);
  clearRegistrationMapCache();
});
