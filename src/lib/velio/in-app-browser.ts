/**
 * Detects embedded in-app browsers (Instagram, TikTok, Facebook, Grok, ...).
 *
 * Google blocks OAuth inside embedded web views (disallowed_useragent), and their storage is
 * partitioned, so Firebase's Google popup/redirect fails there with auth/network-request-failed.
 * The login screen uses this to point people to Safari/Chrome instead.
 *
 * The Velio iOS app is also a WKWebView, but it signs in with Google natively
 * (VelioGoogleAuth, see scripts/patch-google-auth.mjs on ios-testflight), so it is never treated
 * as an in-app browser.
 */

export type InAppBrowserEnv = {
  userAgent: string;
  /** True inside the Velio native (Capacitor) app. */
  nativeApp: boolean;
};

const NAMED_IN_APP = [
  /GrokApp/i,
  /Instagram/i,
  /\bFBAN\b|\bFBAV\b|FB_IAB|FBIOS|FB4A/i,
  /musical_ly|BytedanceWebview|Bytedance|TikTok|\btrill_\b/i,
  /\bLine\//i,
  /Snapchat/i,
  /LinkedInApp/i,
  /Twitter|Pinterest|MicroMessenger|GSA\//i,
];

/** Reads the current environment. Safe during static export (no window): then nothing is in-app. */
export function currentBrowserEnv(): InAppBrowserEnv {
  if (typeof window === "undefined" || typeof navigator === "undefined") return { userAgent: "", nativeApp: false };
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  let nativeAttr = false;
  try {
    nativeAttr = typeof document !== "undefined" && document.documentElement?.hasAttribute("data-velio-native") === true;
  } catch {
    nativeAttr = false;
  }
  const nativeApp =
    nativeAttr ||
    Boolean(cap) ||
    window.location?.protocol === "capacitor:" ||
    /capacitor/i.test(navigator.userAgent || "");
  return { userAgent: navigator.userAgent || "", nativeApp };
}

/** Pure check, exported for tests. */
export function detectInAppBrowser(env: InAppBrowserEnv): boolean {
  if (env.nativeApp) return false;
  const ua = env.userAgent || "";
  if (!ua) return false;
  if (NAMED_IN_APP.some((pattern) => pattern.test(ua))) return true;
  // Android WebView marks itself with "; wv)".
  if (/;\s*wv\)/i.test(ua)) return true;
  // iOS WKWebView: iPhone/iPad with AppleWebKit but without the Safari/ token that real browsers add
  // (Safari, and Chrome/Firefox on iOS which keep "Safari/604.1").
  const ios = /iPhone|iPad|iPod/i.test(ua);
  if (ios && /AppleWebKit/i.test(ua) && !/Safari\//i.test(ua)) return true;
  return false;
}

export function isInAppBrowser(env: InAppBrowserEnv = currentBrowserEnv()): boolean {
  return detectInAppBrowser(env);
}

export function isAndroidUserAgent(ua: string): boolean {
  return /Android/i.test(ua || "");
}

/**
 * Android intent URL that opens the page in the default external browser.
 * Returns null on iOS, where web views offer no reliable way to jump to Safari.
 */
export function androidExternalBrowserUrl(href: string, ua: string): string | null {
  if (!isAndroidUserAgent(ua)) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const scheme = url.protocol.replace(":", "");
    return "intent://" + url.host + url.pathname + url.search + "#Intent;scheme=" + scheme + ";end";
  } catch {
    return null;
  }
}

export const IN_APP_GOOGLE_NOTICE =
  "Google-inloggning fungerar inte i den här appens webbläsare. Öppna velio.nu i Safari för att logga in med Google.";

export const IN_APP_GOOGLE_NOTICE_ANDROID =
  "Google-inloggning fungerar inte i den här appens webbläsare. Öppna velio.nu i Chrome för att logga in med Google.";
