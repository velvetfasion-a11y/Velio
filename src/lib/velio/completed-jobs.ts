/**
 * "Utförda uppdrag" diagram data for the VELIO Business dashboard.
 * Counts only real jobs this worker carried out (jobs where workerId is the signed-in worker and the
 * status is worker_completed or completed). Nothing is estimated or seeded.
 */

export type CompletedJobLike = {
  id: string;
  workerId?: string;
  ownerId?: string;
  status?: string;
  /** ms since epoch, when the worker marked the job done. */
  workerCompletedAt?: number;
  /** ms since epoch, when the job was completed (customer approved / auto-released). */
  completedAt?: number;
  /** ms since epoch, last change. Last-resort date for older jobs without the two fields above. */
  updatedAt?: number;
};

export type ChartBucket = {
  key: string;
  /** Short axis label, e.g. "Ons" or "V.51". */
  label: string;
  /** Full name for the readout, e.g. "Onsdag" or "Vecka 51". */
  name: string;
  count: number;
  /** True for today (week view) or the current week (month view). */
  current: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const SHORT_DAYS = ["Mån", "Tis", "Ons", "Tor", "Fre", "Lör", "Sön"];
const LONG_DAYS = ["Måndag", "Tisdag", "Onsdag", "Torsdag", "Fredag", "Lördag", "Söndag"];

/** A job counts as utfört once the worker has marked it done (waiting for approval) or it is completed. */
export function isCompletedWork(job: CompletedJobLike) {
  return job.status === "completed" || job.status === "worker_completed";
}

/** When the work was finished, in ms. 0 when the job carries no usable date. */
export function completedWorkAt(job: CompletedJobLike) {
  if (job.status === "worker_completed") return job.workerCompletedAt || job.updatedAt || 0;
  if (job.status === "completed") return job.completedAt || job.workerCompletedAt || job.updatedAt || 0;
  return 0;
}

/** Local midnight of the Monday that starts the week containing `date`. */
export function startOfWeek(date: Date) {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

function addDays(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** ISO-8601 week number (weeks start on Monday; week 1 holds the year's first Thursday). */
export function isoWeekNumber(date: Date) {
  const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  thursday.setUTCDate(thursday.getUTCDate() - ((thursday.getUTCDay() + 6) % 7) + 3);
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ((firstThursday.getUTCDay() + 6) % 7) + 3);
  return 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * DAY_MS));
}

/** Finish times (ms) of the jobs this worker carried out. Each job counted once. */
export function completedWorkTimes(jobs: readonly CompletedJobLike[], workerId: string | null | undefined) {
  if (!workerId) return [];
  const seen = new Set<string>();
  const times: number[] = [];
  for (const job of jobs) {
    if (!job || seen.has(job.id)) continue;
    if (job.workerId !== workerId) continue;
    if (!isCompletedWork(job)) continue;
    seen.add(job.id);
    const at = completedWorkAt(job);
    if (at > 0) times.push(at);
  }
  return times;
}

/** Seven buckets, Monday to Sunday of the current local week. */
export function weekBuckets(times: readonly number[], now: Date): ChartBucket[] {
  const monday = startOfWeek(now);
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const at of times) {
    const date = new Date(at);
    for (let index = 0; index < 7; index += 1) {
      const day = addDays(monday, index);
      if (date.getFullYear() === day.getFullYear() && date.getMonth() === day.getMonth() && date.getDate() === day.getDate()) {
        counts[index] += 1;
        break;
      }
    }
  }
  const todayIndex = (now.getDay() + 6) % 7;
  return counts.map((count, index) => ({
    key: `d${index}`,
    label: SHORT_DAYS[index],
    name: LONG_DAYS[index],
    count,
    current: index === todayIndex,
  }));
}

/** Four buckets: the three previous weeks and the current week ("Nu"), Monday-based local weeks. */
export function monthBuckets(times: readonly number[], now: Date): ChartBucket[] {
  const thisMonday = startOfWeek(now);
  const starts = [3, 2, 1, 0].map((back) => addDays(thisMonday, -7 * back));
  const ends = starts.map((start) => addDays(start, 7));
  const counts = [0, 0, 0, 0];
  for (const at of times) {
    for (let index = 0; index < 4; index += 1) {
      if (at >= starts[index].getTime() && at < ends[index].getTime()) {
        counts[index] += 1;
        break;
      }
    }
  }
  return counts.map((count, index) => {
    const week = isoWeekNumber(starts[index]);
    const current = index === 3;
    return {
      key: `w${week}-${starts[index].getTime()}`,
      label: current ? "Nu" : `V.${week}`,
      name: current ? "Denna vecka" : `Vecka ${week}`,
      count,
      current,
    };
  });
}

export function bucketTotal(buckets: readonly ChartBucket[]) {
  return buckets.reduce((sum, bucket) => sum + bucket.count, 0);
}

/** "2 utförda uppdrag", "1 utfört uppdrag". */
export function jobsWord(count: number) {
  return `${count} ${count === 1 ? "utfört uppdrag" : "utförda uppdrag"}`;
}
