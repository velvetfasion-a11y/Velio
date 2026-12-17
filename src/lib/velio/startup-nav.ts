/**
 * Where the app starts after a fresh load, reload or app relaunch.
 *
 * The view the user last had open (tab, screen, back stack, open sheet such as a chat) is transient
 * navigation state. It used to be saved in localStorage "velio-v6" and restored on every boot, so a
 * reload or reopening the iOS app landed in the last chat instead of the home tab. A boot now always
 * starts on home; explicit targets still open afterwards:
 *  - ?tjanst=<id> opens that category (VelioApp takeDeepLink),
 *  - ?connect=klar/igen opens the business screen (VelioApp takeConnectReturn),
 *  - a push-notification tap opens its chat (startNativePush, after sign-in),
 *  - a Stripe redirect return (?payment_intent / ?redirect_status) keeps the saved view, because the
 *    payment result is shown in the chat or sheet the customer paid from.
 * In-app navigation (tabs, sheets, Tillbaka / navStack) is unaffected: it lives in memory for the session.
 */

/** True when this load is Stripe sending the customer back after a redirect payment (for example 3DS or Klarna). */
export function isPaymentRedirectReturn(search: string | null | undefined): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return params.has("payment_intent") || params.has("payment_intent_client_secret") || params.has("redirect_status");
}

/** True when the saved view may be restored on this boot. */
export function restoreSavedViewOnBoot(search: string | null | undefined): boolean {
  return isPaymentRedirectReturn(search);
}
