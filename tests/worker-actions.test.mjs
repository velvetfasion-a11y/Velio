import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { workerActionOrder, workerActionStage, workerTimeLabel } from "../src/lib/velio/worker-actions.ts";

let n = 0;
const card = (card, extra = {}) => ({ id: `m${++n}`, from: "me", time: "12:00", card, ...extra });
const text = (value) => ({ id: `m${++n}`, from: "me", time: "12:00", text: value });
const time = (status) => card({ kind: "time_confirmation", date: "12 dec", time: "09:00", place: "", service: "Uppdrag", status });
const route = (status) => card({ kind: "on_the_way", status, place: "" });
const price = (status = "waiting") => card({ kind: "final_price", service: "Uppdrag", amount: 375, when: "", place: "", status });

test("before the time is confirmed: Bekräfta tid first", () => {
  const stage = workerActionStage([text("Jag kan ta uppdraget."), time("waiting")]);
  assert.equal(stage, "before_time");
  assert.deepEqual(workerActionOrder(stage), ["time", "route", "arrived", "price"]);
  assert.equal(workerTimeLabel(stage), "Bekräfta tid");
});

test("after the time is confirmed: Jag är på väg, Jag är framme, then the time action as Ändra tid", () => {
  for (const messages of [[time("confirmed")], [card({ kind: "booking_change", status: "accepted" })]]) {
    const stage = workerActionStage(messages);
    assert.equal(stage, "time_confirmed");
    assert.deepEqual(workerActionOrder(stage), ["route", "arrived", "price", "time"]);
    assert.equal(workerTimeLabel(stage), "Ändra tid");
  }
});

test("after På väg: Jag är framme first", () => {
  const stage = workerActionStage([time("confirmed"), route("enroute")]);
  assert.equal(stage, "enroute");
  assert.equal(workerActionOrder(stage)[0], "arrived");
});

test("after arriving (final price due): Skicka pris first", () => {
  const stage = workerActionStage([time("confirmed"), route("enroute"), route("arrived")]);
  assert.equal(stage, "arrived");
  assert.deepEqual(workerActionOrder(stage), ["price", "time", "route", "arrived"]);
  assert.equal(workerActionStage([time("confirmed")], { jobStatus: "worker_completed" }), "arrived");
});

test("a final price already sent or paid moves Skicka pris out of the first place", () => {
  assert.equal(workerActionStage([route("arrived"), price()]), "price_sent");
  assert.equal(workerActionStage([route("arrived"), price("paid")]), "price_sent");
  assert.notEqual(workerActionOrder("price_sent")[0], "price");
});

test("an accepted new time resets the trip, like the progress steps", () => {
  const stage = workerActionStage([route("arrived"), card({ kind: "booking_change", status: "accepted" })]);
  assert.equal(stage, "time_confirmed");
});

test("the chat renders the chips in stage order and the first chip is the black primary", () => {
  const flows = readFileSync(new URL("../src/components/velio/flows.tsx", import.meta.url), "utf8");
  assert.match(flows, /workerActionOrder\(actionStage\)\.map/);
  assert.match(flows, /const primary = index === 0;/);
  assert.match(flows, /label="Skicka pris"/);
  assert.doesNotMatch(flows, /Skicka slutpris/);
});

test("the slim final price panel: editable prefilled input, customer total incl. fee, one button, no date or place", () => {
  const flows = readFileSync(new URL("../src/components/velio/flows.tsx", import.meta.url), "utf8");
  const panel = flows.slice(flows.indexOf("function FinalPriceCard({"), flows.indexOf("function TimeConfirmedCard("));
  assert.match(panel, /inputMode="numeric"/);
  assert.match(panel, /inkl\. serviceavgift/);
  assert.match(panel, /quoteBreakdown\(amount\)/);
  assert.equal((panel.match(/<button/g) || []).length, 1);
  assert.match(panel, /Skicka pris till kund/);
  assert.doesNotMatch(panel, /Ändra<|Plats i uppdraget|<Calendar|<MapPin/);
  assert.match(flows, /setPrice\(\(current\) => \(current \? current : String\(prefillPrice\)\)\)/);
  // Existing validation is unchanged.
  assert.match(flows, /Priset är redan godkänt\. Använd Tillägg för mer\./);
  assert.match(flows, /replaceCloudOffer/);
});
