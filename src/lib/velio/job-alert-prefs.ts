/**
 * Uppdragsnotiser: in-app popup for helpers when a customer asks for them directly
 * or a new job matches their trade. Preferences and dismissed ids live in localStorage,
 * keyed by the signed-in account, so one account never inherits another's choices.
 */

export type JobAlertPref = "direct_only" | "my_trade" | "my_trade_and_similar" | "off";

export const DEFAULT_JOB_ALERT_PREF: JobAlertPref = "my_trade";

export const JOB_ALERT_OPTIONS: { id: JobAlertPref; title: string; text: string }[] = [
  {
    id: "direct_only",
    title: "Endast direktförfrågningar",
    text: "Få bara notis när en kund efterfrågar eller bokar just dig.",
  },
  {
    id: "my_trade",
    title: "Alla uppdrag i mitt yrke",
    text: "Få notis om direktförfrågningar och nya uppdrag inom dina valda kategorier.",
  },
  {
    id: "my_trade_and_similar",
    title: "Mitt yrke och liknande uppdrag",
    text: "Få även notis om närliggande kategorier som passar din profil.",
  },
  {
    id: "off",
    title: "Inga uppdragsnotiser",
    text: "Stäng av popup-notiser om nya uppdrag i appen.",
  },
];

export const JOB_ALERT_OFF_NOTICE =
  "Observera: Uppdrag i VELIO tillsätts löpande enligt först till kvarn. Om du stänger av uppdragsnotiser kan du gå miste om nya förfrågningar och få färre bokningar.";

const PREFS = new Set<JobAlertPref>(["direct_only", "my_trade", "my_trade_and_similar", "off"]);

export function isJobAlertPref(value: unknown): value is JobAlertPref {
  return typeof value === "string" && PREFS.has(value as JobAlertPref);
}

/**
 * Adjacent trades. Category ids are the ones in categories.json:
 * handla, stad, trad, flytt, mon, rep, el, vvs, ren, sak, oms, til, it, per, eko, annat.
 */
export const SIMILAR_CATEGORIES: Record<string, readonly string[]> = {
  handla: ["oms", "flytt", "til"],
  stad: ["flytt", "mon", "til"],
  trad: ["til", "flytt"],
  flytt: ["stad", "mon", "handla"],
  mon: ["rep", "ren", "stad"],
  rep: ["mon", "el", "vvs", "ren"],
  el: ["rep", "it", "sak", "ren"],
  vvs: ["rep", "ren"],
  ren: ["rep", "mon", "vvs", "el"],
  sak: ["el", "til"],
  oms: ["handla", "til", "per"],
  til: ["oms", "handla", "sak", "trad"],
  it: ["el"],
  per: ["oms", "handla"],
  eko: ["per"],
  annat: [],
};

export function similarCategories(tradeIds: readonly string[]): string[] {
  const own = new Set(tradeIds);
  const out: string[] = [];
  for (const trade of tradeIds) {
    for (const similar of SIMILAR_CATEGORIES[trade] ?? []) {
      if (own.has(similar) || out.includes(similar)) continue;
      out.push(similar);
    }
  }
  return out;
}

export type HelperAlertContext = {
  loggedIn: boolean;
  /** True only when the signed-in person has a published helper / VELIO Business profile. */
  hasHelperAccount: boolean;
  accountId: string | null;
  tradeIds: readonly string[];
  blockedIds?: readonly string[];
  /** Job ids this helper has already offered on. */
  offeredJobIds?: readonly string[];
};

export type JobAlertCandidate = {
  id: string;
  kind: "direct" | "open";
  serviceId?: string | null;
  ownerId?: string | null;
  /** Customer who sent a direct request (chat peer). */
  peerId?: string | null;
  status?: string | null;
  /** Sort key, newest first. */
  at?: number;
  title?: string;
  category?: string;
  place?: string;
  when?: string;
  priceLabel?: string;
};

export type JobAlertMatch = "direct" | "trade" | "similar";

function samePerson(a: string | null | undefined, accountId: string | null) {
  if (!a || !accountId) return false;
  return a === accountId || a === `biz-${accountId}` || accountId === `biz-${a}`;
}

/**
 * Whether this helper should see a popup for this job under the chosen preference.
 * Returns the match kind, or null when it must not be shown.
 */
export function matchJobForHelperAlert(
  job: JobAlertCandidate,
  helper: HelperAlertContext,
  pref: JobAlertPref,
  dismissedIds: readonly string[],
): JobAlertMatch | null {
  if (!helper.loggedIn || !helper.hasHelperAccount || !helper.accountId) return null;
  if (pref === "off") return null;
  if (!job.id || dismissedIds.includes(job.id)) return null;
  if (samePerson(job.ownerId, helper.accountId)) return null;
  if (job.peerId && samePerson(job.peerId, helper.accountId)) return null;
  if (job.peerId && helper.blockedIds?.includes(job.peerId)) return null;
  if (job.ownerId && helper.blockedIds?.includes(job.ownerId)) return null;
  if (helper.offeredJobIds?.includes(job.id)) return null;

  if (job.kind === "direct") return "direct";

  if (job.status && job.status !== "open") return null;
  if (pref === "direct_only") return null;
  const service = job.serviceId ?? "";
  if (service && helper.tradeIds.includes(service)) return "trade";
  if (pref === "my_trade_and_similar" && service && similarCategories(helper.tradeIds).includes(service)) return "similar";
  return null;
}

/** Newest eligible alert, direct requests first. One at a time. */
export function pickJobAlert(
  jobs: readonly JobAlertCandidate[],
  helper: HelperAlertContext,
  pref: JobAlertPref,
  dismissedIds: readonly string[],
): { job: JobAlertCandidate; match: JobAlertMatch } | null {
  const ranked: { job: JobAlertCandidate; match: JobAlertMatch; rank: number }[] = [];
  for (const job of jobs) {
    const match = matchJobForHelperAlert(job, helper, pref, dismissedIds);
    if (!match) continue;
    ranked.push({ job, match, rank: match === "direct" ? 0 : 1 });
  }
  ranked.sort((a, b) => a.rank - b.rank || (b.job.at ?? 0) - (a.job.at ?? 0));
  const top = ranked[0];
  return top ? { job: top.job, match: top.match } : null;
}

function storage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function prefKey(accountId: string) {
  return `velio-job-alert-pref:${accountId}`;
}

function dismissedKey(accountId: string) {
  return `velio-job-alert-dismissed:${accountId}`;
}

export function readJobAlertPref(accountId: string | null | undefined): JobAlertPref {
  if (!accountId) return DEFAULT_JOB_ALERT_PREF;
  try {
    const raw = storage()?.getItem(prefKey(accountId));
    return isJobAlertPref(raw) ? raw : DEFAULT_JOB_ALERT_PREF;
  } catch {
    return DEFAULT_JOB_ALERT_PREF;
  }
}

export function writeJobAlertPref(accountId: string | null | undefined, pref: JobAlertPref) {
  if (!accountId || !isJobAlertPref(pref)) return;
  try {
    storage()?.setItem(prefKey(accountId), pref);
  } catch {
    /* private mode */
  }
  notifyPrefListeners();
}

export function readDismissedJobAlerts(accountId: string | null | undefined): string[] {
  if (!accountId) return [];
  try {
    const raw = storage()?.getItem(dismissedKey(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0).slice(-400);
  } catch {
    return [];
  }
}

export function dismissJobAlert(accountId: string | null | undefined, jobId: string) {
  if (!accountId || !jobId) return;
  const current = readDismissedJobAlerts(accountId);
  if (current.includes(jobId)) return;
  const next = [...current, jobId].slice(-400);
  try {
    storage()?.setItem(dismissedKey(accountId), JSON.stringify(next));
  } catch {
    /* private mode */
  }
  notifyPrefListeners();
}

const listeners = new Set<() => void>();

function notifyPrefListeners() {
  for (const listener of listeners) listener();
}

export function subscribeJobAlerts(listener: () => void) {
  listeners.add(listener);
  const onStorage = () => listener();
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

export const OPEN_JOB_ALERT_SETTINGS = "velio-open-job-alert-settings";
export const OPEN_JOB_FROM_ALERT = "velio-open-job-from-alert";
export const PENDING_JOB_FROM_ALERT = "velio-pending-job-from-alert";

export function openJobAlertSettings() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(OPEN_JOB_ALERT_SETTINGS));
}
