/**
 * "Senaste" addresses: addresses the user has used before (job posts, bookings, picked places)
 * that are not saved as Hem / Jobb / Annan. Private to the user; see users/{uid}/private/recentAddresses.
 */

export type RecentAddress = {
  /** Stable id derived from the normalized line. */
  id: string;
  line: string;
  lat?: number;
  lng?: number;
  /** Milliseconds since epoch of the last use. */
  usedAt: number;
};

export type RecentAddressInput = { line: string; lat?: number; lng?: number; usedAt?: number };

export const RECENT_ADDRESS_CAP = 10;
export const DISMISSED_CAP = 60;

/** Labels that are not real addresses. */
const NOT_AN_ADDRESS = new Set(["din plats", "plats delad", "adress saknas", "nuvarande plats", "stockholm", "sverige"]);

export function normalizeAddressLine(line: string): string {
  return line
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .toLowerCase();
}

export function recentAddressId(line: string): string {
  return "recent:" + normalizeAddressLine(line);
}

export function isUsableAddressLine(line: unknown): line is string {
  if (typeof line !== "string") return false;
  const text = line.trim();
  if (text.length < 3 || text.length > 300) return false;
  if (NOT_AN_ADDRESS.has(normalizeAddressLine(text))) return false;
  return true;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isRecentAddress(value: unknown): value is RecentAddress {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.line === "string" && item.line.length > 0;
}

function clean(input: RecentAddressInput, fallbackTime: number): RecentAddress | null {
  if (!isUsableAddressLine(input.line)) return null;
  const line = input.line.trim().replace(/\s+/g, " ").slice(0, 300);
  const item: RecentAddress = {
    id: recentAddressId(line),
    line,
    usedAt: finite(input.usedAt) && input.usedAt > 0 ? input.usedAt : fallbackTime,
  };
  if (finite(input.lat) && finite(input.lng)) {
    item.lat = input.lat;
    item.lng = input.lng;
  }
  return item;
}

/**
 * Merges several lists into one: duplicates (same normalized line) collapse to the newest use,
 * keeping coordinates from whichever copy has them. Addresses already saved, or removed by the
 * user from Senaste, are left out. Newest first, capped.
 */
export function mergeRecentAddresses(
  lists: RecentAddressInput[][],
  options: { savedLines?: string[]; dismissed?: string[]; cap?: number } = {},
): RecentAddress[] {
  const saved = new Set((options.savedLines ?? []).map(normalizeAddressLine));
  const dismissed = new Set((options.dismissed ?? []).map(normalizeAddressLine));
  const byKey = new Map<string, RecentAddress>();
  for (const list of lists) {
    for (const raw of list ?? []) {
      const item = clean(raw, 0);
      if (!item) continue;
      const key = normalizeAddressLine(item.line);
      if (saved.has(key) || dismissed.has(key)) continue;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, item);
        continue;
      }
      const newer = item.usedAt >= prev.usedAt ? item : prev;
      const older = newer === item ? prev : item;
      const merged: RecentAddress = { ...newer };
      if (merged.lat == null && older.lat != null && older.lng != null) {
        merged.lat = older.lat;
        merged.lng = older.lng;
      }
      byKey.set(key, merged);
    }
  }
  return [...byKey.values()].sort((a, b) => b.usedAt - a.usedAt).slice(0, options.cap ?? RECENT_ADDRESS_CAP);
}

/** Adds one newly used address at the top. Using it again clears an earlier removal. */
export function rememberRecentAddress(
  current: RecentAddress[],
  input: RecentAddressInput,
  options: { savedLines?: string[]; dismissed?: string[]; now?: number } = {},
): { items: RecentAddress[]; dismissed: string[]; changed: boolean } {
  const now = options.now ?? Date.now();
  const dismissed = options.dismissed ?? [];
  if (!isUsableAddressLine(input.line)) return { items: current, dismissed, changed: false };
  const key = normalizeAddressLine(input.line);
  if ((options.savedLines ?? []).some((line) => normalizeAddressLine(line) === key)) {
    return { items: current, dismissed, changed: false };
  }
  const nextDismissed = dismissed.filter((line) => normalizeAddressLine(line) !== key);
  const items = mergeRecentAddresses([[{ ...input, usedAt: input.usedAt ?? now }], current], {
    savedLines: options.savedLines,
    dismissed: nextDismissed,
  });
  return { items, dismissed: nextDismissed, changed: true };
}

export function dismissRecentAddress(
  current: RecentAddress[],
  id: string,
  dismissed: string[],
): { items: RecentAddress[]; dismissed: string[] } {
  const found = current.find((item) => item.id === id);
  const items = current.filter((item) => item.id !== id);
  if (!found) return { items, dismissed };
  const key = normalizeAddressLine(found.line);
  const next = [key, ...dismissed.filter((line) => normalizeAddressLine(line) !== key)].slice(0, DISMISSED_CAP);
  return { items, dismissed: next };
}

/** Reads the stored list (Firestore or localStorage) defensively. */
export function parseRecentAddresses(value: unknown): RecentAddress[] {
  if (!Array.isArray(value)) return [];
  const out: RecentAddress[] = [];
  for (const raw of value) {
    if (!isRecentAddress(raw)) continue;
    const item = raw as RecentAddress;
    const cleaned = clean({ line: item.line, lat: item.lat, lng: item.lng, usedAt: item.usedAt }, 0);
    if (cleaned) out.push(cleaned);
  }
  return out;
}

export function parseDismissed(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 300).slice(0, DISMISSED_CAP);
}

/** Firestore stores plain objects; drop undefined fields. */
export function recentAddressesForCloud(items: RecentAddress[]) {
  return items.map((item) => ({
    line: item.line,
    usedAt: item.usedAt,
    ...(typeof item.lat === "number" && typeof item.lng === "number" ? { lat: item.lat, lng: item.lng } : {}),
  }));
}
