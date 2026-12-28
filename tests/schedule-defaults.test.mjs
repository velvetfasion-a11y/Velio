import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { defaultSchedule, hoursOn, loadSchedule, weekDates } from "../src/lib/velio/schedule.ts";

const root = path.resolve(import.meta.dirname, "..");

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key, value) {
      data[key] = String(value);
    },
    removeItem(key) {
      delete data[key];
    },
  };
}

test("helpers without a saved schedule are available every day, 08:00–17:00", () => {
  const schedule = defaultSchedule();
  assert.deepEqual(schedule.days, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(schedule.from, "08:00");
  assert.equal(schedule.to, "17:00");
  const monday = new Date(2026, 11, 28);
  for (const date of weekDates(monday, 0)) {
    assert.equal(hoursOn(schedule, date).on, true);
  }
});

test("missing or untouched empty saved schedule defaults all 7 days on", () => {
  const previous = globalThis.window;
  globalThis.window = { localStorage: memoryStorage() };
  try {
    assert.deepEqual(loadSchedule().days, [0, 1, 2, 3, 4, 5, 6]);
    globalThis.window.localStorage.setItem("velio-schedule-v1", JSON.stringify({ days: [], from: "08:00", to: "17:00", dates: {} }));
    assert.deepEqual(loadSchedule().days, [0, 1, 2, 3, 4, 5, 6]);
  } finally {
    globalThis.window = previous;
  }
});

test("an explicitly saved custom week is respected", () => {
  const previous = globalThis.window;
  globalThis.window = {
    localStorage: memoryStorage({
      "velio-schedule-v1": JSON.stringify({ days: [0, 1, 2, 3, 4], from: "09:00", to: "16:00", dates: {} }),
    }),
  };
  try {
    const schedule = loadSchedule();
    assert.deepEqual(schedule.days, [0, 1, 2, 3, 4]);
    assert.equal(schedule.from, "09:00");
    assert.equal(schedule.to, "16:00");
    const saturday = new Date(2026, 11, 26);
    assert.equal(hoursOn(schedule, saturday).on, false);
  } finally {
    globalThis.window = previous;
  }
});

test("per-day overrides stay off even when the old empty week template is upgraded", () => {
  const previous = globalThis.window;
  globalThis.window = {
    localStorage: memoryStorage({
      "velio-schedule-v1": JSON.stringify({
        days: [],
        from: "08:00",
        to: "17:00",
        dates: { "2026-12-28": { on: false, from: "08:00", to: "17:00" } },
      }),
    }),
  };
  try {
    const schedule = loadSchedule();
    assert.deepEqual(schedule.days, []);
    assert.equal(hoursOn(schedule, new Date(2026, 11, 28)).on, false);
  } finally {
    globalThis.window = previous;
  }
});

test("Jobbtider break starts off and onboarding starts with all 7 days", () => {
  const home = fs.readFileSync(path.join(root, "src/components/velio/business-home.tsx"), "utf8");
  assert.ok(home.includes("const [breakOn, setBreakOn] = useState(false);"));
  assert.ok(home.includes("Anpassa dina jobbtider"));
  assert.ok(!home.includes("Idag · "));
  const onboard = fs.readFileSync(path.join(root, "src/components/velio/onboard.tsx"), "utf8");
  assert.ok(onboard.includes("saved?.days?.length ? saved.days : [0, 1, 2, 3, 4, 5, 6]"));
});
