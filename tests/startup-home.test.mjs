import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isMessagesPlace,
  isPaymentRedirectReturn,
  isReloadNavigation,
  isWorkPlace,
  parseLastPlace,
  shouldResumePlace,
  RESUME_WINDOW_MS,
} from "../src/lib/velio/startup-nav.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const store = read("src/lib/velio/store.ts");
const partialize = store.slice(store.indexOf("partialize: (state) => ({"), store.indexOf("merge: (persisted, current)"));
const merge = store.slice(store.indexOf("merge: (persisted, current)"), store.indexOf("export function bookingStatusLabel"));

const now = 1_800_000_000_000;
const place = (over = {}) => ({
  screen: "home",
  sheet: null,
  navStack: [],
  accountMode: "customer",
  serviceId: null,
  providerId: null,
  mapMode: false,
  at: now - 60_000,
  ...over,
});
const boot = (over = {}) => ({ reload: false, paymentReturn: false, sameSession: false, place: place(), now, ...over });

test("refresh: a reload always starts on the home page, even from Meddelanden or work", () => {
  assert.equal(shouldResumePlace(boot({ reload: true, place: place({ screen: "inbox" }) })), false);
  assert.equal(shouldResumePlace(boot({ reload: true, place: place({ sheet: "chat", providerId: "p1" }) })), false);
  assert.equal(shouldResumePlace(boot({ reload: true, place: place({ accountMode: "business" }) })), false);
  assert.equal(shouldResumePlace(boot({ reload: true, sameSession: true, place: place({ screen: "wallet" }) })), false);
});

test("reopen: closed on Meddelanden recently -> keep Meddelanden", () => {
  assert.equal(shouldResumePlace(boot({ place: place({ screen: "inbox" }) })), true);
  assert.equal(shouldResumePlace(boot({ place: place({ screen: "home", sheet: "chat", providerId: "p1" }) })), true);
  assert.equal(isMessagesPlace({ screen: "inbox", sheet: null }), true);
});

test("reopen: closed in the work place recently -> keep the work place", () => {
  assert.equal(shouldResumePlace(boot({ place: place({ accountMode: "business", screen: "home" }) })), true);
  assert.equal(shouldResumePlace(boot({ place: place({ screen: "wallet" }) })), true);
  assert.equal(shouldResumePlace(boot({ place: place({ screen: "business" }) })), true);
  assert.equal(isWorkPlace({ screen: "home", accountMode: "business" }), true);
});

test("reopen: closed on another screen -> front page", () => {
  for (const screen of ["home", "search", "service", "profile", "settings", "notifications", "history"]) {
    assert.equal(shouldResumePlace(boot({ place: place({ screen }) })), false, screen);
  }
  assert.equal(shouldResumePlace(boot({ place: place({ screen: "service", sheet: "provider", providerId: "p" }) })), false);
});

test("reopen: after the 30 minute window -> front page, unless the same tab session is still alive", () => {
  const old = place({ screen: "inbox", at: now - RESUME_WINDOW_MS - 1 });
  assert.equal(shouldResumePlace(boot({ place: old })), false);
  assert.equal(shouldResumePlace(boot({ place: old, sameSession: true })), true);
  assert.equal(shouldResumePlace(boot({ place: place({ screen: "inbox", at: now - RESUME_WINDOW_MS + 1000 }) })), true);
});

test("no saved place -> front page", () => {
  assert.equal(shouldResumePlace(boot({ place: null })), false);
  assert.equal(parseLastPlace(null), null);
  assert.equal(parseLastPlace("{bad"), null);
  assert.equal(parseLastPlace(JSON.stringify(place({ screen: "inbox" })))?.screen, "inbox");
});

test("Stripe redirect return keeps the place the customer paid from", () => {
  assert.equal(isPaymentRedirectReturn("?payment_intent=pi_123&payment_intent_client_secret=x&redirect_status=succeeded"), true);
  assert.equal(isPaymentRedirectReturn("?app=1"), false);
  assert.equal(shouldResumePlace(boot({ paymentReturn: true, reload: false, place: place({ screen: "history", sheet: "pay" }) })), true);
});

test("reload detection uses the navigation timing type", () => {
  assert.equal(isReloadNavigation({ getEntriesByType: () => [{ type: "reload" }] }), true);
  assert.equal(isReloadNavigation({ getEntriesByType: () => [{ type: "navigate" }] }), false);
  assert.equal(isReloadNavigation({ getEntriesByType: () => [{ type: "back_forward" }] }), false);
  assert.equal(isReloadNavigation({ getEntriesByType: () => [], navigation: { type: 1 } }), true);
  assert.equal(isReloadNavigation(undefined), false);
});

test("navigation state stays out of velio-v6; the boot decision uses the separate last place", () => {
  assert.doesNotMatch(partialize, /screen: state\.screen/);
  assert.doesNotMatch(partialize, /navStack: state\.navStack/);
  assert.doesNotMatch(partialize, /sheet: state\.sheet/);
  assert.match(merge, /const restoreView = Boolean\(place\) && shouldResumePlace\(boot\);/);
  assert.match(merge, /let screen: Screen = restoreView && place && isScreen\(place\.screen\) \? place\.screen : "home";/);
});

test("user data stays persisted across reloads", () => {
  for (const key of ["profile", "addresses", "recentAddresses", "favorites", "accountMode", "jobDraft", "setupDraft"]) {
    assert.match(partialize, new RegExp(`\\b${key}: state\\.${key}`));
  }
});

test("the app records its place only after the startup decision, and never moves on visibilitychange", () => {
  const app = read("src/components/velio/VelioApp.tsx");
  const bootAt = app.indexOf("useVelio.persist.rehydrate()");
  const rememberAt = app.indexOf("startRememberingPlace();");
  assert.ok(bootAt > 0 && rememberAt > bootAt);
  const fn = app.slice(app.indexOf("function startRememberingPlace"), app.indexOf("const guestScreens"));
  assert.doesNotMatch(fn, /setState|\.go\(/);
  assert.match(fn, /pagehide/);
  assert.match(fn, /visibilitychange/);
});

test("deep links and push taps still open their target after boot", () => {
  const app = read("src/components/velio/VelioApp.tsx");
  assert.match(app, /if \(deepLink\) useVelio\.getState\(\)\.openService\(deepLink\);/);
  assert.match(app, /if \(connectReturn && useVelio\.getState\(\)\.loggedIn\) useVelio\.getState\(\)\.go\("business"\);/);
  assert.match(store, /if \(data\.peer && get\(\)\.accountId === user\.uid\) get\(\)\.openThread\(data\.peer\);/);
});
