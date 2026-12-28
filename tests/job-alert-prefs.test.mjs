import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_JOB_ALERT_PREF,
  SIMILAR_CATEGORIES,
  dismissJobAlert,
  matchJobForHelperAlert,
  pickJobAlert,
  readDismissedJobAlerts,
  readJobAlertPref,
  similarCategories,
  writeJobAlertPref,
} from "../src/lib/velio/job-alert-prefs.ts";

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

const helper = {
  loggedIn: true,
  hasHelperAccount: true,
  accountId: "helper-1",
  tradeIds: ["stad"],
};

const customerOnly = {
  loggedIn: true,
  hasHelperAccount: false,
  accountId: "cust-1",
  tradeIds: [],
};

const openStad = {
  id: "job-stad",
  kind: "open",
  serviceId: "stad",
  ownerId: "customer-9",
  status: "open",
};

const openFlytt = {
  id: "job-flytt",
  kind: "open",
  serviceId: "flytt",
  ownerId: "customer-9",
  status: "open",
};

const openEl = {
  id: "job-el",
  kind: "open",
  serviceId: "el",
  ownerId: "customer-9",
  status: "open",
};

const direct = {
  id: "bk-direct-1",
  kind: "direct",
  peerId: "customer-9",
  ownerId: "customer-9",
};

test("customer-only user never gets alerts", () => {
  assert.equal(matchJobForHelperAlert(openStad, customerOnly, "my_trade", []), null);
  assert.equal(matchJobForHelperAlert(direct, customerOnly, "my_trade_and_similar", []), null);
  assert.equal(matchJobForHelperAlert(direct, { ...helper, loggedIn: false }, "my_trade", []), null);
  assert.equal(pickJobAlert([openStad, direct], customerOnly, "my_trade", []), null);
});

test("helper never gets alerted for their own customer-posted job", () => {
  const own = { ...openStad, id: "own-job", ownerId: "helper-1" };
  const ownBiz = { ...openStad, id: "own-biz", ownerId: "biz-helper-1" };
  assert.equal(matchJobForHelperAlert(own, helper, "my_trade", []), null);
  assert.equal(matchJobForHelperAlert(ownBiz, helper, "my_trade_and_similar", []), null);
  assert.equal(matchJobForHelperAlert({ ...direct, peerId: "helper-1", ownerId: "helper-1" }, helper, "direct_only", []), null);
});

test("direct_only matches only direct requests", () => {
  assert.equal(matchJobForHelperAlert(direct, helper, "direct_only", []), "direct");
  assert.equal(matchJobForHelperAlert(openStad, helper, "direct_only", []), null);
  assert.equal(matchJobForHelperAlert(openFlytt, helper, "direct_only", []), null);
});

test("my_trade matches direct requests and the helper's own categories", () => {
  assert.equal(DEFAULT_JOB_ALERT_PREF, "my_trade");
  assert.equal(matchJobForHelperAlert(direct, helper, "my_trade", []), "direct");
  assert.equal(matchJobForHelperAlert(openStad, helper, "my_trade", []), "trade");
  assert.equal(matchJobForHelperAlert(openFlytt, helper, "my_trade", []), null);
  assert.equal(matchJobForHelperAlert(openEl, helper, "my_trade", []), null);
});

test("my_trade_and_similar also matches adjacent categories", () => {
  assert.equal(matchJobForHelperAlert(direct, helper, "my_trade_and_similar", []), "direct");
  assert.equal(matchJobForHelperAlert(openStad, helper, "my_trade_and_similar", []), "trade");
  assert.equal(matchJobForHelperAlert(openFlytt, helper, "my_trade_and_similar", []), "similar");
  assert.equal(matchJobForHelperAlert(openEl, helper, "my_trade_and_similar", []), null);
  assert.ok(similarCategories(["stad"]).includes("flytt"));
  assert.ok(SIMILAR_CATEGORIES.handla.includes("oms"));
  assert.ok(SIMILAR_CATEGORIES.oms.includes("handla"));
});

test("off never matches", () => {
  assert.equal(matchJobForHelperAlert(direct, helper, "off", []), null);
  assert.equal(matchJobForHelperAlert(openStad, helper, "off", []), null);
  assert.equal(matchJobForHelperAlert(openFlytt, helper, "off", []), null);
});

test("dismissed job ids do not re-trigger", () => {
  assert.equal(matchJobForHelperAlert(openStad, helper, "my_trade", ["job-stad"]), null);
  assert.equal(matchJobForHelperAlert(direct, helper, "my_trade", ["bk-direct-1"]), null);
  const next = pickJobAlert(
    [
      { ...direct, at: 5 },
      { ...openStad, at: 9 },
      { ...openFlytt, id: "job-flytt-2", at: 20 },
    ],
    helper,
    "my_trade",
    ["bk-direct-1"],
  );
  assert.equal(next?.job.id, "job-stad");
});

test("taken or closed jobs are not offered as open alerts", () => {
  assert.equal(matchJobForHelperAlert({ ...openStad, status: "assigned" }, helper, "my_trade", []), null);
  assert.equal(matchJobForHelperAlert(openStad, { ...helper, offeredJobIds: ["job-stad"] }, "my_trade", []), null);
});

test("preferences and dismissed ids are stored per account", () => {
  const previous = globalThis.window;
  globalThis.window = { localStorage: memoryStorage() };
  try {
    assert.equal(readJobAlertPref("helper-1"), "my_trade");
    writeJobAlertPref("helper-1", "off");
    writeJobAlertPref("helper-2", "direct_only");
    assert.equal(readJobAlertPref("helper-1"), "off");
    assert.equal(readJobAlertPref("helper-2"), "direct_only");
    dismissJobAlert("helper-1", "job-stad");
    dismissJobAlert("helper-1", "job-stad");
    assert.deepEqual(readDismissedJobAlerts("helper-1"), ["job-stad"]);
    assert.deepEqual(readDismissedJobAlerts("helper-2"), []);
  } finally {
    globalThis.window = previous;
  }
});

test("newest direct request is shown before open trade jobs, one at a time", () => {
  const picked = pickJobAlert(
    [
      { ...openStad, at: 50 },
      { ...direct, id: "bk-old", at: 1 },
      { ...direct, id: "bk-new", at: 8 },
    ],
    helper,
    "my_trade",
    [],
  );
  assert.equal(picked?.job.id, "bk-new");
  assert.equal(picked?.match, "direct");
});
