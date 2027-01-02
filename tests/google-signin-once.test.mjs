import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { redirectFallbackIsReliable } from "../src/lib/firebase/redirect-fallback.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("redirect fallback is only reliable when the auth helper is on the same host", () => {
  assert.equal(redirectFallbackIsReliable("velio-se.firebaseapp.com", "velio.nu"), false);
  assert.equal(redirectFallbackIsReliable("velio-se.firebaseapp.com", "www.velio.nu"), false);
  assert.equal(redirectFallbackIsReliable("velio.nu", "velio.nu"), true);
  assert.equal(redirectFallbackIsReliable("VELIO.NU", "velio.nu"), true);
  assert.equal(redirectFallbackIsReliable("", "velio.nu"), false);
});

test("Google and Apple popup fallbacks do not redirect across authDomain", () => {
  const auth = read("src/lib/firebase/auth.ts");
  const google = auth.slice(auth.indexOf("export function signInWithGoogle"), auth.indexOf("type NativeAppleAuthResult"));
  const apple = auth.slice(auth.indexOf("export function signInWithApple"), auth.indexOf("export const redirectMissMessage"));
  assert.match(google, /signInWithPopup/);
  assert.match(apple, /signInWithPopup/);
  assert.match(google, /canFallBackToRedirect\(\)/);
  assert.match(apple, /canFallBackToRedirect\(\)/);
  assert.match(google, /setCustomParameters\(\{ prompt: "select_account" \}\)/);
});

test("login sheet and app boot warm the auth helper before the tap", () => {
  const login = read("src/components/velio/login.tsx");
  const app = read("src/components/velio/VelioApp.tsx");
  assert.match(login, /warmAuthPopup\(\)/);
  assert.match(app, /void loadLogin\(\)\.catch/);
  const googleClick = login.slice(login.indexOf("const onGoogle"), login.indexOf("const onEmail"));
  assert.match(googleClick, /const pending = signInWithGoogle\(\)/);
  assert.doesNotMatch(googleClick, /await /);
});
