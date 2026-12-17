import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  dismissRecentAddress,
  mergeRecentAddresses,
  rememberRecentAddress,
  normalizeAddressLine,
} from "../src/lib/velio/recent-addresses.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("used addresses are remembered newest first, without duplicates", () => {
  let items = [];
  let dismissed = [];
  ({ items, dismissed } = rememberRecentAddress(items, { line: "Storgatan 1, 111 22 Stockholm" }, { now: 1000 }));
  ({ items, dismissed } = rememberRecentAddress(items, { line: "Kungsgatan 5, 111 43 Stockholm" }, { now: 2000 }));
  ({ items, dismissed } = rememberRecentAddress(items, { line: "storgatan 1,  111 22 stockholm" }, { now: 3000 }));
  assert.deepEqual(items.map((i) => i.line), ["storgatan 1, 111 22 stockholm", "Kungsgatan 5, 111 43 Stockholm"]);
});

test("saved addresses and placeholders never show up in Senaste", () => {
  const merged = mergeRecentAddresses(
    [[
      { line: "Norrmalmstorg 2, 111 46 Stockholm", usedAt: 5 },
      { line: "Din plats", usedAt: 4 },
      { line: "Sveavägen 10, Stockholm", usedAt: 3 },
    ]],
    { savedLines: ["norrmalmstorg 2, 111 46 Stockholm"] },
  );
  assert.deepEqual(merged.map((i) => i.line), ["Sveavägen 10, Stockholm"]);
  const r = rememberRecentAddress([], { line: "Norrmalmstorg 2, 111 46 Stockholm" }, { savedLines: ["Norrmalmstorg 2, 111 46 Stockholm"] });
  assert.equal(r.changed, false);
});

test("a removed Senaste address stays removed after backfill, until it is used again", () => {
  let items = mergeRecentAddresses([[{ line: "Gatan 1, Solna", usedAt: 1 }, { line: "Gatan 2, Solna", usedAt: 2 }]]);
  const removed = dismissRecentAddress(items, items.find((i) => i.line === "Gatan 1, Solna").id, []);
  items = removed.items;
  assert.deepEqual(items.map((i) => i.line), ["Gatan 2, Solna"]);
  const backfilled = mergeRecentAddresses([items, [{ line: "Gatan 1, Solna", usedAt: 1 }]], { dismissed: removed.dismissed });
  assert.deepEqual(backfilled.map((i) => i.line), ["Gatan 2, Solna"]);
  const again = rememberRecentAddress(items, { line: "Gatan 1, Solna" }, { dismissed: removed.dismissed, now: 9 });
  assert.deepEqual(again.items.map((i) => i.line), ["Gatan 1, Solna", "Gatan 2, Solna"]);
  assert.deepEqual(again.dismissed, []);
});

test("local, cloud and backfilled lists merge, newest first, max 10", () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ line: `Väg ${i}, Ort`, usedAt: i + 1 }));
  const merged = mergeRecentAddresses([[{ line: "Väg 3, Ort", usedAt: 100, lat: 59.3, lng: 18.1 }], many, [{ line: "Molnet 1, Ort", usedAt: 50 }]]);
  assert.equal(merged.length, 10);
  assert.equal(merged[0].line, "Väg 3, Ort");
  assert.equal(merged[0].lat, 59.3);
  assert.equal(merged[1].line, "Molnet 1, Ort");
  assert.equal(normalizeAddressLine(" A ,  B "), "a, b");
});

test("Senaste is shown on the Adresser page and in the address pickers", () => {
  const profile = read("src/components/velio/profile.tsx");
  const flows = read("src/components/velio/flows.tsx");
  const list = read("src/components/velio/recent-addresses.tsx");
  assert.match(profile, /<RecentAddressList/);
  assert.equal((flows.match(/<RecentAddressList/g) || []).length, 2);
  for (const label of ["Senaste", "Använd", "Spara som…", "Ta bort"]) assert.ok(list.includes(label), label);
});

test("Senaste is stored privately per user and rules keep it owner-only", () => {
  const cloud = read("src/lib/firebase/cloud.ts");
  assert.match(cloud, /doc\(db\(\), "users", uid, "private", "recentAddresses"\)/);
  assert.match(cloud, /startRecentAddresses\(uid\)/);
  const rules = read("firestore.rules");
  assert.match(rules, /match \/users\/\{userId\}\/private\/\{docId\}/);
});
