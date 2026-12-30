import { isDiscoverable, type Provider } from "./data";

/** Days without activity before the customer is asked about an open mission. Keep in sync with stripe-api/lib/mission-activity.js. */
export const MISSION_STALE_DAYS = 14;
/** Days after that notice before the mission is quietly archived. */
export const MISSION_GRACE_DAYS = 3;
/** Days without activity before a helper is excluded from Slumpa and ranked lower. */
export const INACTIVE_DEMOTE_DAYS = 30;
/** Days without activity before a helper is hidden from search and lists until they open the app again. */
export const INACTIVE_HIDE_DAYS = 90;
/** Minimum interval between automatic lastActiveAt writes on app open / login. */
export const ACTIVITY_THROTTLE_MS = 6 * 60 * 60 * 1000;
/** Weekly price in SEK for Guldram (display only until purchase method is finalized). */
export const GOLD_PRICE_WEEK_KR = 79;

const DAY_MS = 24 * 60 * 60 * 1000;

export function isGoldActive(provider: Pick<Provider, "goldUntil"> | null | undefined, now = Date.now()): boolean {
  return typeof provider?.goldUntil === "number" && provider.goldUntil > now;
}

export function isHiringCompany(provider: Pick<Provider, "sellerKind" | "hiringCompany"> | null | undefined): boolean {
  return Boolean(provider?.hiringCompany || provider?.sellerKind === "company");
}

export function daysSinceActive(lastActiveAt: number | undefined, now = Date.now()): number | null {
  if (typeof lastActiveAt !== "number" || !Number.isFinite(lastActiveAt) || lastActiveAt <= 0) return null;
  return Math.max(0, Math.floor((now - lastActiveAt) / DAY_MS));
}

export function isHiddenByInactivity(provider: Pick<Provider, "lastActiveAt">, now = Date.now()): boolean {
  const days = daysSinceActive(provider.lastActiveAt, now);
  return days !== null && days >= INACTIVE_HIDE_DAYS;
}

export function isDemotedByInactivity(provider: Pick<Provider, "lastActiveAt">, now = Date.now()): boolean {
  const days = daysSinceActive(provider.lastActiveAt, now);
  return days !== null && days >= INACTIVE_DEMOTE_DAYS;
}

export function isVisibleInDiscovery(provider: Pick<Provider, "profileVisibility" | "lastActiveAt">, now = Date.now()): boolean {
  return isDiscoverable(provider) && !isHiddenByInactivity(provider, now);
}

export function isEligibleForRandom(provider: Pick<Provider, "profileVisibility" | "lastActiveAt">, now = Date.now()): boolean {
  return isDiscoverable(provider) && !isDemotedByInactivity(provider, now) && !isHiddenByInactivity(provider, now);
}

export function pickRandomHelper<T extends Pick<Provider, "profileVisibility" | "lastActiveAt">>(list: readonly T[], now = Date.now()): T | null {
  const eligible = list.filter((item) => isEligibleForRandom(item, now));
  if (!eligible.length) return null;
  const idx = Math.floor(Math.random() * eligible.length);
  return eligible[idx] ?? null;
}

/**
 * Priority comparator for lists:
 * 1. Active Guldram helpers rank first.
 * 2. Active helpers (< 30 days) rank above inactive helpers (>= 30 days).
 * Returns negative if a comes before b, positive if b comes before a, 0 if tied.
 */
export function compareProviderPriority(
  a: Pick<Provider, "goldUntil" | "lastActiveAt">,
  b: Pick<Provider, "goldUntil" | "lastActiveAt">,
  now = Date.now(),
): number {
  const goldA = isGoldActive(a, now) ? 1 : 0;
  const goldB = isGoldActive(b, now) ? 1 : 0;
  if (goldA !== goldB) return goldB - goldA;

  const demotedA = isDemotedByInactivity(a, now) ? 1 : 0;
  const demotedB = isDemotedByInactivity(b, now) ? 1 : 0;
  if (demotedA !== demotedB) return demotedA - demotedB;

  return 0;
}

export function activityLabel(lastActiveAt: number | undefined, now = Date.now()): string | null {
  const days = daysSinceActive(lastActiveAt, now);
  if (days === null) return null;
  if (days === 0) return "Aktiv idag";
  if (days === 1) return "Aktiv igår";
  if (days < 7) return "Aktiv denna vecka";
  const weeks = Math.floor(days / 7);
  if (weeks === 1) return "Aktiv för 1 vecka sedan";
  if (weeks < 5) return `Aktiv för ${weeks} veckor sedan`;
  const months = Math.floor(days / 30);
  return months <= 1 ? "Aktiv för 1 månad sedan" : `Aktiv för ${months} månader sedan`;
}
