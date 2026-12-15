/**
 * The one place that knows where the iOS app can be downloaded.
 *
 * VELIO is on TestFlight only. Until the app is released, leave APP_STORE_URL empty: every download
 * button then shows "Kommer snart till App Store" and offers the web version instead of a dead link.
 * When the app is released, paste the real App Store link here (or set NEXT_PUBLIC_APP_STORE_URL at
 * build time). Buttons, the QR code and the mobile bar switch on by themselves.
 */
const APP_STORE_URL_CONFIG = "";

export const APP_STORE_URL = (process.env.NEXT_PUBLIC_APP_STORE_URL || APP_STORE_URL_CONFIG).trim();

/** True only for a real https link. Anything else counts as "not released yet". */
export function storeIsLive(url: string = APP_STORE_URL): boolean {
  return /^https:\/\/[^\s]+$/.test(url);
}

/** mailto link for "notify me", or null while VELIO has no support email set (the link is then left out). */
export function notifyMailto(email: string): string | null {
  const to = email.trim();
  if (!to) return null;
  const subject = encodeURIComponent("Meddela mig när VELIO finns i App Store");
  const body = encodeURIComponent("Hej! Meddela mig när VELIO-appen finns i App Store.");
  return `mailto:${to}?subject=${subject}&body=${body}`;
}
