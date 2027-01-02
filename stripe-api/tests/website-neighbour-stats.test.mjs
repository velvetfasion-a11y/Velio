import assert from "node:assert/strict";
import test from "node:test";
import { aggregateNeighbourStats } from "../lib/website-neighbour-stats.js";

test("restored website counters group people, helpers and jobs by locality", () => {
  const stats = aggregateNeighbourStats({
    users: [
      { id: "a" }, { id: "b" }, { id: "c" }, { id: "review", reviewAccount: true },
    ],
    addresses: [{ ownerId: "a", formattedAddress: "Private road 1, 111 46 Stockholm" }],
    businesses: [{ id: "a", serviceArea: "Lidingö · 15 km" }],
    recent: new Map([["b", [{ line: "Private road 2, 872 30 Kramfors", usedAt: 1 }]]]),
    jobs: [
      { id: "j1", ownerId: "a", status: "open", areaLabel: "Stockholm", location: { formattedAddress: "111 46 Stockholm" } },
      { id: "j2", ownerId: "b", status: "open", areaLabel: "Gudmundrå District", location: { formattedAddress: "872 30 Gudmundrå District" } },
      { id: "j3", ownerId: "a", status: "open", areaLabel: "Storvreta" },
      { id: "j4", ownerId: "a", status: "pending_review", areaLabel: "Stockholm" },
      { id: "j5", ownerId: "review", status: "open", areaLabel: "Stockholm" },
    ],
  });
  assert.deepEqual({ people: stats.people, helpers: stats.helpers, jobs: stats.jobs }, { people: 3, helpers: 1, jobs: 3 });
  assert.deepEqual(stats.cities.Kramfors, { people: 1, helpers: 0, jobs: 1 });
  assert.deepEqual(stats.cities.Lidingö, { people: 1, helpers: 1, jobs: 0 });
  assert.deepEqual(stats.cities.Stockholm, { people: 1, helpers: 0, jobs: 1 });
  assert.equal(JSON.stringify(stats).includes("Private road"), false);
  assert.equal(JSON.stringify(stats).includes("87230"), false);
});
