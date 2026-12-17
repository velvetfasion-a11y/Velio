import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isPaymentRedirectReturn, restoreSavedViewOnBoot } from "../src/lib/velio/startup-nav.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const store = read("src/lib/velio/store.ts");
const partialize = store.slice(store.indexOf("partialize: (state) => ({"), store.indexOf("merge: (persisted, current)"));
const merge = store.slice(store.indexOf("merge: (persisted, current)"), store.indexOf("export function bookingStatusLabel"));

test("reload or relaunch: the last open tab, back stack and chat sheet are not saved", () => {
  assert.doesNotMatch(partialize, /screen: state\.screen/);
  assert.doesNotMatch(partialize, /navStack: state\.navStack/);
  assert.doesNotMatch(partialize, /sheet: state\.sheet/);
});

test("reload or relaunch: older saved views are ignored and the app starts on home", () => {
  assert.match(merge, /const restoreView = restoreSavedViewOnBoot\(/);
  assert.match(merge, /let screen: Screen = restoreView && isScreen\(saved\.screen\) \? saved\.screen : "home";/);
  assert.match(merge, /let sheet = restoreView && isSheet\(saved\.sheet\) \? saved\.sheet : null;/);
  assert.match(merge, /const navStack = restoreView && Array\.isArray\(saved\.navStack\)/);
});

test("user data stays persisted across reloads", () => {
  for (const key of ["profile", "addresses", "recentAddresses", "favorites", "accountMode", "jobDraft", "setupDraft"]) {
    assert.match(partialize, new RegExp(`\\b${key}: state\\.${key}`));
  }
});

test("only a Stripe redirect return restores the saved view", () => {
  assert.equal(restoreSavedViewOnBoot(""), false);
  assert.equal(restoreSavedViewOnBoot("?app=1"), false);
  assert.equal(restoreSavedViewOnBoot("?tjanst=stadning"), false);
  assert.equal(restoreSavedViewOnBoot("?utm_source=instagram"), false);
  assert.equal(restoreSavedViewOnBoot("?connect=klar"), false);
  assert.equal(isPaymentRedirectReturn("?payment_intent=pi_123&payment_intent_client_secret=x&redirect_status=succeeded"), true);
  assert.equal(restoreSavedViewOnBoot("redirect_status=succeeded"), true);
});

test("deep links and push taps still open their target after boot", () => {
  const app = read("src/components/velio/VelioApp.tsx");
  assert.match(app, /if \(deepLink\) useVelio\.getState\(\)\.openService\(deepLink\);/);
  assert.match(app, /if \(connectReturn && useVelio\.getState\(\)\.loggedIn\) useVelio\.getState\(\)\.go\("business"\);/);
  assert.match(store, /if \(data\.peer && get\(\)\.accountId === user\.uid\) get\(\)\.openThread\(data\.peer\);/);
  // Boot rehydrates (and resets the view) before push taps are registered.
  const boot = app.slice(app.indexOf("useVelio.persist.rehydrate()"));
  assert.ok(boot.indexOf("bootstrapAuth()") > 0);
});

test("in-app back navigation keeps its in-memory back stack", () => {
  assert.match(store, /navStack: Screen\[\];/);
  const back = store.slice(store.indexOf("goBack: () => {"), store.indexOf("goBack: () => {") + 400);
  assert.match(back, /const stack = \[\.\.\.get\(\)\.navStack\];/);
  assert.match(back, /const prev = stack\.pop\(\) \?\? "home";/);
});
