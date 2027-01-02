/**
 * Where the app starts after a fresh load, reload or app relaunch.
 *
 * Julia (Dec 27): opening the app lands on the front (home) page, EXCEPT when the person just closed the app
 * while on Meddelanden (inbox or an open chat) or in the work place (VELIO Business / worker mode, wallet,
 * business screen) and comes back soon — then they keep that place. An explicit page refresh (reload) always
 * lands on the home page.
 *
 * The last place is kept in its own localStorage entry ("velio-last-place"), written while the app is used and
 * when it is hidden or closed. It is never written into "velio-v6", so user data there is untouched.
 *  - reload (performance navigation type "reload")            -> home, no sheet
 *  - reopen / relaunch, last place = Meddelanden or work,
 *    and left within the last 30 minutes (or same tab session) -> restore that place
 *  - reopen / relaunch otherwise                               -> home, no sheet
 *
 * VUD-17 (Julia, Dec 27): "home" means the regular customer Hem. Whenever the boot lands on home, accountMode is
 * reset to "customer" too, even if "business" was saved in velio-v6 or the person has a worker profile (the
 * directory sync used to push worker profiles into arbetsläget on every load). Only a valid recent resume of the
 * work place (or of Meddelanden while in arbetsläget) keeps accountMode "business". A saved place only counts
 * when it was written by this startup version and within the last 30 minutes.
 *  - switching apps / minimizing (visibilitychange) never reloads the page, so nothing moves.
 * Explicit targets still win afterwards:
 *  - ?tjanst=<id> opens that category (VelioApp takeDeepLink),
 *  - ?connect=klar/igen opens the business screen (VelioApp takeConnectReturn),
 *  - a push-notification tap opens its chat (startNativePush, after sign-in),
 *  - a Stripe redirect return (?payment_intent / ?redirect_status) keeps the place the customer paid from.
 * In-app navigation (tabs, sheets, Tillbaka / navStack) is unaffected.
 */

export const LAST_PLACE_KEY = "velio-last-place";
export const SESSION_ALIVE_KEY = "velio-session-alive";
/** Reopening within this window after closing on Meddelanden or the work place keeps that place. */
export const RESUME_WINDOW_MS = 30 * 60 * 1000;
/**
 * Saved places written before this startup version (no version, e.g. by the previous TestFlight build) never resume,
 * so the first open after an app update always lands on the regular customer Hem.
 */
export const LAST_PLACE_VERSION = 2;

export type LastPlace = {
  screen: string;
  sheet: string | null;
  navStack: string[];
  accountMode: "customer" | "business";
  serviceId: string | null;
  providerId: string | null;
  mapMode: boolean;
  at: number;
  /** Startup version that wrote this place (missing on places saved by older builds). */
  v?: number;
};

/** True when this load is Stripe sending the customer back after a redirect payment (for example 3DS or Klarna). */
export function isPaymentRedirectReturn(search: string | null | undefined): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return params.has("payment_intent") || params.has("payment_intent_client_secret") || params.has("redirect_status");
}

/** Meddelanden: the inbox tab, or a chat opened on top of any screen. */
export function isMessagesPlace(place: Pick<LastPlace, "screen" | "sheet">): boolean {
  return place.screen === "inbox" || place.sheet === "chat";
}

/** The work place: worker mode (VELIO Business), the wallet/earnings screen or the business screen. */
export function isWorkPlace(place: Pick<LastPlace, "screen" | "accountMode">): boolean {
  return place.accountMode === "business" || place.screen === "wallet" || place.screen === "business";
}

export function parseLastPlace(raw: string | null | undefined): LastPlace | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<LastPlace> | null;
    if (!value || typeof value !== "object" || typeof value.screen !== "string" || typeof value.at !== "number") return null;
    return {
      screen: value.screen,
      sheet: typeof value.sheet === "string" ? value.sheet : null,
      navStack: Array.isArray(value.navStack) ? value.navStack.filter((item): item is string => typeof item === "string") : [],
      accountMode: value.accountMode === "business" ? "business" : "customer",
      serviceId: typeof value.serviceId === "string" ? value.serviceId : null,
      providerId: typeof value.providerId === "string" ? value.providerId : null,
      mapMode: Boolean(value.mapMode),
      at: value.at,
      v: typeof value.v === "number" ? value.v : undefined,
    };
  } catch {
    return null;
  }
}

export type BootContext = {
  /** This load is an explicit page refresh. */
  reload: boolean;
  /** Stripe sent the customer back after a redirect payment. */
  paymentReturn: boolean;
  /** The tab/app session is still alive (sessionStorage survived, e.g. navigating back to the app in the same tab). */
  sameSession: boolean;
  place: LastPlace | null;
  now: number;
};

/** True when the saved place should be restored on this boot. */
export function shouldResumePlace(ctx: BootContext): boolean {
  const { place } = ctx;
  if (!place) return false;
  if (ctx.paymentReturn) return true;
  if (ctx.reload) return false;
  // A place saved by an older build (for example before a TestFlight update) is not a fresh resume snapshot.
  if (place.v !== LAST_PLACE_VERSION) return false;
  if (!isMessagesPlace(place) && !isWorkPlace(place)) return false;
  // Only the 30 minute window counts (sameSession no longer extends it).
  const age = ctx.now - place.at;
  return age >= -60_000 && age <= RESUME_WINDOW_MS;
}

/**
 * The mode the app boots in. "business" only when a valid recent resume keeps the work place (or Meddelanden
 * while in arbetsläget); every other boot (refresh, cold open, stale or missing snapshot) starts in customer Hem.
 */
export function bootAccountMode(ctx: BootContext): "customer" | "business" {
  if (!shouldResumePlace(ctx) || !ctx.place) return "customer";
  return ctx.place.accountMode === "business" ? "business" : "customer";
}

type NavPerformance = {
  getEntriesByType?: (type: string) => Array<{ type?: string }>;
  navigation?: { type?: number };
};

/** True when this document load is a reload (refresh button, pull to refresh, location.reload). */
export function isReloadNavigation(perf: NavPerformance | undefined = typeof performance === "undefined" ? undefined : (performance as unknown as NavPerformance)): boolean {
  try {
    const entry = perf?.getEntriesByType?.("navigation")?.[0];
    if (entry?.type) return entry.type === "reload";
    return perf?.navigation?.type === 1;
  } catch {
    return false;
  }
}

/** Reads the boot context in the browser. On the server nothing is restored. */
export function readBootContext(now: number = Date.now()): BootContext {
  if (typeof window === "undefined") return { reload: false, paymentReturn: false, sameSession: false, place: null, now };
  let place: LastPlace | null = null;
  let sameSession = false;
  try {
    place = parseLastPlace(window.localStorage.getItem(LAST_PLACE_KEY));
  } catch {
    place = null;
  }
  try {
    sameSession = window.sessionStorage.getItem(SESSION_ALIVE_KEY) === "1";
  } catch {
    sameSession = false;
  }
  return {
    reload: isReloadNavigation(),
    paymentReturn: isPaymentRedirectReturn(window.location.search),
    sameSession,
    place,
    now,
  };
}

type PlaceSource = {
  screen: string;
  sheet: string | null;
  navStack: string[];
  accountMode: "customer" | "business";
  serviceId: string | null;
  providerId: string | null;
  mapMode: boolean;
};

export function snapshotPlace(state: PlaceSource, now: number = Date.now()): LastPlace {
  return {
    screen: state.screen,
    sheet: state.sheet ?? null,
    navStack: Array.isArray(state.navStack) ? state.navStack.slice(-16) : [],
    accountMode: state.accountMode === "business" ? "business" : "customer",
    serviceId: state.serviceId ?? null,
    providerId: state.providerId ?? null,
    mapMode: Boolean(state.mapMode),
    at: now,
    v: LAST_PLACE_VERSION,
  };
}

export function writeLastPlace(state: PlaceSource, now: number = Date.now()): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_PLACE_KEY, JSON.stringify(snapshotPlace(state, now)));
  } catch {
    // Private mode or full storage: startup simply falls back to the home page.
  }
}

export function markSessionAlive(): void {
  try {
    window.sessionStorage.setItem(SESSION_ALIVE_KEY, "1");
  } catch {
    // Ignore: the 30 minute window still applies.
  }
}
