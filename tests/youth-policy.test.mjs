/**
 * The youth rules live in three places: the app (src/lib/velio/youth.ts), velio-api
 * (stripe-api/lib/youth.js) and firestore.rules. This keeps them in step.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as client from "../src/lib/velio/youth.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const server = read("stripe-api/lib/youth.js");
const rules = read("firestore.rules");

const arrayIn = (src, name) => {
  const m = src.match(new RegExp("export const " + name + " = \\[([^\\]]*)\\]"));
  assert.ok(m, name + " not found");
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
};
const rulesFn = (name) => {
  const start = rules.indexOf("function " + name + "(");
  assert.ok(start > 0, name + " not in firestore.rules");
  return rules.slice(start, rules.indexOf("\n    }\n", start));
};
const quoted = (text) => [...text.matchAll(/'([^']+)'/g)].map((x) => x[1]);

test("the app and velio-api use the same youth lists and limits", () => {
  for (const name of ["YOUTH_ALLOWED_SERVICES", "YOUTH_ALLOWED_EXTRA", "YOUTH_BLOCKED_SUBCATEGORIES"]) {
    assert.deepEqual(arrayIn(server, name), client[name], name);
  }
  for (const [name, value] of [["YOUTH_NIGHT_START", 22], ["YOUTH_NIGHT_END", 6], ["YOUTH_DAY_MAX_HOURS", 8], ["YOUTH_WEEK_MAX_HOURS", 40]]) {
    assert.match(server, new RegExp("export const " + name + " = " + value + ";"), name);
    assert.equal(client[name], value, name);
  }
});

test("firestore.rules uses the same youth lists", () => {
  const svc = quoted(rulesFn("youthServiceAllowed")).filter((s) => s !== ":");
  for (const s of client.YOUTH_ALLOWED_SERVICES) assert.ok(svc.includes(s), "rules miss service " + s);
  for (const s of client.YOUTH_ALLOWED_EXTRA) assert.ok(svc.includes(s), "rules miss extra " + s);
  for (const s of client.YOUTH_BLOCKED_SUBCATEGORIES) assert.ok(svc.includes(s), "rules miss blocked " + s);
  assert.equal(svc.length, client.YOUTH_ALLOWED_SERVICES.length + client.YOUTH_ALLOWED_EXTRA.length + client.YOUTH_BLOCKED_SUBCATEGORIES.length);
  assert.match(rulesFn("youthJobAllowed"), /estHours', 0\) <= 8/);
});

test("the night-time check in firestore.rules agrees with the app", () => {
  const pattern = quoted(rulesFn("youthNightTime"))[0];
  const rulesNight = (when) => new RegExp("^(?:" + pattern + ")$").test(when);
  const samples = ["Idag 10:00", "Idag 22:30", "19 dec, 05:45", "Idag 21:00", "12 dec, 15:00", "Imorgon 06:00", "kl 5.30", "23.59", "00:15",
    "Så snart som möjligt", "Idag 21:59", "18 dec, 14:30", "Idag 08:00–12:00", "Idag 20:00–23:00", "Ikväll 22.00", "Idag 2:30", "Idag 12:30"];
  for (const when of samples) assert.equal(rulesNight(when), client.mentionsNightTime(when), when);
});

test("age bands: under 16 never, 16-17 youth, 18+ adult (birthdays count)", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  assert.equal(client.helperAge({ dob: "2010-12-17" }, now), "youth");
  assert.equal(client.helperAge({ dob: "2010-12-18" }, now), "too_young");
  assert.equal(client.helperAge({ dob: "2008-12-17" }, now), "adult");
  assert.equal(client.helperAge({ dob: "2008-12-18" }, now), "youth");
  assert.equal(client.helperAge({ dob: "2011-06-01", ageBand: "adult" }, now), "too_young");
  assert.equal(client.helperAge({ ageBand: "youth_16_17" }, now), "youth");
  assert.equal(client.helperAge({}, now), "unknown");
});

test("youth job limits in the app: light daytime tasks, at most 8 hours", () => {
  const day = new Date("2026-12-17T10:00:00Z");
  assert.equal(client.youthJobBlockReason({ serviceId: "stad", subcategoryId: "hemstad", when: "Idag 10:00" }, day), "");
  assert.equal(client.youthJobBlockReason({ serviceId: "rep", subcategoryId: "cykel", when: "Idag 10:00" }, day), "");
  assert.match(client.youthJobBlockReason({ serviceId: "el", subcategoryId: "x", when: "Idag 10:00" }, day), /passar inte/);
  assert.match(client.youthJobBlockReason({ serviceId: "stad", subcategoryId: "fonsterputs", when: "Idag 10:00" }, day), /passar inte/);
  assert.match(client.youthJobBlockReason({ serviceId: "stad", subcategoryId: "hemstad", when: "Idag 22:30" }, day), /22:00/);
  assert.match(client.youthJobBlockReason({ serviceId: "stad", subcategoryId: "hemstad", when: "Idag 09:00", estHours: 9 }, day), /8 timmar/);
  const night = new Date("2026-12-17T23:30:00Z"); // 00:30 in Stockholm
  assert.match(client.youthJobBlockReason({ serviceId: "stad", subcategoryId: "hemstad", when: "Så snart som möjligt" }, night), /22:00/);
});
