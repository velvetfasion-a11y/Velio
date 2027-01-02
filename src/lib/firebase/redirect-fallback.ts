/**
 * A full-page redirect returns through authDomain (velio-se.firebaseapp.com), which is a
 * different site from velio.nu. Safari (and other browsers that partition third-party
 * storage) drop that result, so the person lands back on the login sheet signed out.
 * Only fall back to redirect when the helper is served from this same site.
 */
export function redirectFallbackIsReliable(authDomain: string, pageHost: string) {
  const auth = authDomain.trim().toLowerCase();
  const host = pageHost.trim().toLowerCase();
  if (!auth || !host) return false;
  return auth === host;
}

