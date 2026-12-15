export const QUARTERS = [0, 15, 30, 45];

/** Nearest quarter hour, so a time from elsewhere (e.g. 14:05) still lands on a button. */
export function nearestQuarter(minute: number) {
  return QUARTERS.reduce((best, value) => (Math.abs(value - minute) < Math.abs(best - minute) ? value : best), 0);
}
