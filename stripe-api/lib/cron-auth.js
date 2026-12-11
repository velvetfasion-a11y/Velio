import { timingSafeEqual } from "node:crypto";

/** CRON_SECRET is required. A missing secret used to leave the payout job open to anyone. */
export function cronAuthorized(header, secret) {
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(String(header || ""));
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
