"use client";

import { create } from "zustand";

/**
 * Two-way ratings (see stripe-api/lib/ratings.js). After a job is completed each side rates the other once:
 * 1 to 5 stars and an optional short comment. This store only holds what is still waiting for a rating on this phone;
 * firebase/ratings-cloud.ts fills it from Firestore and velio-api stores the rating.
 */

export type RatingRole = "customer" | "worker";

export type RatingTask = {
  jobId: string;
  /** customer = you rate the worker, worker = you rate the customer. */
  role: RatingRole;
  rateeId: string;
  title: string;
  completedAt: number;
};

const SNOOZE_KEY = "velio-rating-snooze";
const SNOOZE_MS = 24 * 60 * 60 * 1000;
/** Old jobs are not asked about any more. */
export const RATING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function readSnooze(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(SNOOZE_KEY) || "{}") as Record<string, number>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function snoozed(jobId: string, now = Date.now()) {
  const until = readSnooze()[jobId];
  return typeof until === "number" && until > now;
}

function snooze(jobId: string, now = Date.now()) {
  try {
    const all = readSnooze();
    for (const [key, until] of Object.entries(all)) if (until < now) delete all[key];
    all[jobId] = now + SNOOZE_MS;
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(all));
  } catch {
    /* Private mode: the prompt may come back sooner. */
  }
}

/** The rating to ask about next: not snoozed and not already shown in this app session. Newest first. */
export function nextToAsk(tasks: RatingTask[], shown: ReadonlySet<string>, now = Date.now()) {
  return (
    [...tasks]
      .sort((a, b) => b.completedAt - a.completedAt)
      .find((task) => !shown.has(task.jobId) && !snoozed(task.jobId, now) && (!task.completedAt || now - task.completedAt < RATING_WINDOW_MS)) ?? null
  );
}

function millis(value: unknown) {
  const toMillis = value && typeof (value as { toMillis?: () => number }).toMillis === "function" ? (value as { toMillis: () => number }).toMillis() : 0;
  return Number.isFinite(toMillis) ? toMillis : 0;
}

type JobDoc = { id: string; data: Record<string, unknown> };

/**
 * Finished jobs of mine that still wait for my rating. `rated` holds the ids of the ratings I already gave
 * (ratings/{jobId}_{customer|worker}); owned = my completed jobs as customer, worked = my completed jobs as worker.
 */
export function pendingRatingTasks(uid: string, rated: ReadonlySet<string>, owned: JobDoc[], worked: JobDoc[]): RatingTask[] {
  const tasks: RatingTask[] = [];
  const add = (item: JobDoc, role: RatingRole) => {
    const data = item.data;
    if (data.status !== "completed") return;
    const rateeId = String((role === "customer" ? data.workerId || data.assignedWorkerId : data.ownerId) ?? "");
    if (!rateeId || rateeId === uid || rated.has(item.id + "_" + role)) return;
    tasks.push({
      jobId: item.id,
      role,
      rateeId,
      title: typeof data.title === "string" ? data.title.slice(0, 80) : "",
      completedAt: millis(data.completedAt) || millis(data.updatedAt),
    });
  };
  for (const item of owned) add(item, "customer");
  for (const item of worked) add(item, "worker");
  return tasks;
}

type RatingsState = {
  /** Finished jobs of this person that still wait for their rating. */
  tasks: RatingTask[];
  /** The job whose rating sheet is open. */
  current: string | null;
  /** A job to open as soon as it shows up in tasks (the customer just approved it). */
  wanted: { jobId: string; until: number } | null;
  /** Jobs already asked about in this app session. */
  shown: string[];
  setTasks: (tasks: RatingTask[]) => void;
  /** Open the sheet for one job, for example right after the customer approved it or from a "Betygsätt" button. */
  open: (jobId: string) => void;
  /** "Inte nu": hide the sheet and ask again tomorrow. */
  later: () => void;
  done: (jobId: string) => void;
  reset: () => void;
};

export const useRatings = create<RatingsState>()((set, get) => ({
  tasks: [],
  current: null,
  wanted: null,
  shown: [],
  setTasks: (tasks) => {
    const state = get();
    const has = (jobId: string | null) => Boolean(jobId) && tasks.some((task) => task.jobId === jobId);
    let current = has(state.current) ? state.current : null;
    let wanted = state.wanted;
    if (wanted && wanted.until < Date.now()) wanted = null;
    if (wanted && has(wanted.jobId)) {
      current = wanted.jobId;
      wanted = null;
    }
    const shown = [...state.shown];
    if (!current && !wanted) {
      const next = nextToAsk(tasks, new Set(shown));
      if (next) current = next.jobId;
    }
    if (current && !shown.includes(current)) shown.push(current);
    set({ tasks, current, wanted, shown });
  },
  open: (jobId) => {
    const state = get();
    if (state.tasks.some((task) => task.jobId === jobId)) set({ current: jobId, wanted: null, shown: state.shown.includes(jobId) ? state.shown : [...state.shown, jobId] });
    else set({ wanted: { jobId, until: Date.now() + 20000 } });
  },
  later: () => {
    const jobId = get().current;
    if (jobId) snooze(jobId);
    set({ current: null });
  },
  done: (jobId) => set({ tasks: get().tasks.filter((task) => task.jobId !== jobId), current: get().current === jobId ? null : get().current }),
  reset: () => set({ tasks: [], current: null, wanted: null, shown: [] }),
}));

export function hasPendingRating(jobId: string) {
  return useRatings.getState().tasks.some((task) => task.jobId === jobId);
}

/** Stars as a word, shown big under the stars so there is no doubt what was picked. */
export function starWord(stars: number) {
  return ["", "Dåligt", "Så där", "Okej", "Bra", "Utmärkt"][stars] ?? "";
}


