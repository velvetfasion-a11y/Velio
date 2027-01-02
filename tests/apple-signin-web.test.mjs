import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("Apple sign-in is hidden on web and kept in the native iOS app", () => {
  const auth = read("src/lib/firebase/auth.ts");
  const login = read("src/components/velio/login.tsx");
  assert.match(auth, /export const APPLE_WEB_SIGN_IN_ENABLED = false;/);
  assert.match(auth, /if \(isNativeApp\(\)\) return true;/);
  // Both Apple buttons (log in and create account) render only when Apple sign-in is available.
  const buttons = login.match(/<AppleButton /g) || [];
  const guarded = login.match(/\{showApple \? <AppleButton /g) || [];
  assert.equal(buttons.length, 2);
  assert.equal(guarded.length, 2);
  assert.match(login, /setShowApple\(appleSignInAvailable\(\)\)/);
  assert.match(login, /const \[showApple, setShowApple\] = useState\(false\)/);
});

test("web Apple sign-in never opens the popup while it is not configured, and the error is friendly", () => {
  const auth = read("src/lib/firebase/auth.ts");
  const apple = auth.slice(auth.indexOf("export function signInWithApple"), auth.indexOf("export const redirectMissMessage"));
  const guard = apple.indexOf("!native && !APPLE_WEB_SIGN_IN_ENABLED");
  const nativeBranch = apple.indexOf("if (native) {");
  assert.ok(guard > 0 && guard < nativeBranch);
  assert.match(apple, /native\s*\.signIn\(\)/);
  assert.ok(auth.includes(`code === "auth/apple-web-unavailable" || code === "auth/operation-not-allowed"`));
});
