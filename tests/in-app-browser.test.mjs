/**
 * In-app browser detection for Google sign-in, and Swedish auth error messages.
 * Run: node --test tests/in-app-browser.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const candidate = new URL("../src/" + specifier.slice(2) + ".ts", import.meta.url);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z]+$/.test(specifier) && context.parentURL) {
      const candidate = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(specifier + ".ts", context);
    }
    return nextResolve(specifier, context);
  },
});

const { detectInAppBrowser, androidExternalBrowserUrl, isInAppBrowser, currentBrowserEnv } = await import(
  "../src/lib/velio/in-app-browser.ts"
);
const { authErrorSv } = await import("../src/lib/firebase/auth.ts");

const UA = {
  grok: "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 GrokApp/1.4.79",
  instagram:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0 (iPhone16,1; iOS 18_1; sv_SE)",
  instagramAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.43 Mobile Safari/537.36 Instagram 312.0.0.0",
  facebook:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.0;FBBV/1;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.5;FBSS/3;FBCR/;FBID/phone;FBLC/sv_SE;FBOP/5]",
  facebookIab:
    "Mozilla/5.0 (Linux; Android 13; SM-A536B Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/119.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/440.0]",
  tiktok:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_34.5.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/sv Region/SE BytedanceWebview/d8a21c6",
  tiktokAndroid:
    "Mozilla/5.0 (Linux; Android 13; SM-G991B Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118.0 Mobile Safari/537.36 trill_2023 BytedanceWebview/d8a21c6",
  line: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.2.1",
  snapchat: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/12.0",
  linkedin: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.0",
  wkwebview: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  wkwebviewPad: "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  androidWv:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.43 Mobile Safari/537.36",
  safari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  crios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.90 Mobile/15E148 Safari/604.1",
  desktopChrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.6723.58 Mobile Safari/537.36",
  macSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
};

const web = (userAgent) => ({ userAgent, nativeApp: false });

test("in-app browsers are detected", () => {
  for (const key of [
    "grok",
    "instagram",
    "instagramAndroid",
    "facebook",
    "facebookIab",
    "tiktok",
    "tiktokAndroid",
    "line",
    "snapchat",
    "linkedin",
    "wkwebview",
    "wkwebviewPad",
    "androidWv",
  ]) {
    assert.equal(detectInAppBrowser(web(UA[key])), true, key);
  }
});

test("real browsers are not in-app browsers", () => {
  for (const key of ["safari", "crios", "desktopChrome", "androidChrome", "macSafari"]) {
    assert.equal(detectInAppBrowser(web(UA[key])), false, key);
  }
  assert.equal(detectInAppBrowser(web("")), false);
});

test("the Velio native Capacitor app is never treated as an in-app browser", () => {
  // The app is a WKWebView (no Safari/ token) but has its own native Google sign-in.
  assert.equal(detectInAppBrowser({ userAgent: UA.wkwebview, nativeApp: true }), false);
  assert.equal(detectInAppBrowser({ userAgent: UA.grok, nativeApp: true }), false);
});

test("currentBrowserEnv reads data-velio-native and window.Capacitor", () => {
  const g = globalThis;
  const saved = { window: g.window, navigator: g.navigator, document: g.document };
  try {
    Object.defineProperty(g, "navigator", { value: { userAgent: UA.wkwebview }, configurable: true, writable: true });
    g.window = { location: { protocol: "https:" } };
    g.document = { documentElement: { hasAttribute: (name) => name === "data-velio-native" } };
    assert.equal(currentBrowserEnv().nativeApp, true);
    assert.equal(isInAppBrowser(), false);

    g.document = { documentElement: { hasAttribute: () => false } };
    assert.equal(isInAppBrowser(), true);

    g.window = { location: { protocol: "https:" }, Capacitor: { isNativePlatform: () => true } };
    assert.equal(isInAppBrowser(), false);
  } finally {
    g.window = saved.window;
    g.document = saved.document;
    Object.defineProperty(g, "navigator", { value: saved.navigator, configurable: true, writable: true });
  }
});

test("Android gets an external-browser intent link, iOS does not", () => {
  const intent = androidExternalBrowserUrl("https://velio.nu/app/", UA.instagramAndroid);
  assert.equal(intent, "intent://velio.nu/app/#Intent;scheme=https;end");
  assert.equal(androidExternalBrowserUrl("https://velio.nu/app/", UA.instagram), null);
});

test("auth errors map to friendly Swedish, never raw Firebase codes", () => {
  const codes = [
    "auth/network-request-failed",
    "auth/popup-blocked",
    "auth/popup-closed-by-user",
    "auth/web-storage-unsupported",
    "auth/operation-not-supported-in-this-environment",
  ];
  for (const code of codes) {
    const error = Object.assign(new Error("Firebase: Error (" + code + ")."), { code });
    const message = authErrorSv(error);
    assert.ok(message.length > 10, code);
    assert.doesNotMatch(message, /firebase|auth\//i, code + ": " + message);
    assert.match(message, /[åäö]|Google|Webbläsaren|webbläsaren/, code);
  }
  const network = authErrorSv(Object.assign(new Error("Firebase: Error (auth/network-request-failed)."), { code: "auth/network-request-failed" }));
  assert.match(network, /Safari/);
  assert.match(network, /logga in med e-post/);
});

test("existing auth messages are unchanged", () => {
  assert.equal(
    authErrorSv({ code: "auth/wrong-password" }),
    "Fel e-post eller lösenord.",
  );
  assert.equal(
    authErrorSv({ code: "auth/popup-closed-by-user" }),
    "Google-fönstret stängdes innan inloggningen var klar.",
  );
});
