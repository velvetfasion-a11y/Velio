// Feature flags baked in at build time (static export).

/**
 * Real tips (dricks): the customer tips the helper after an approved job, charged as its own payment and
 * paid to the helper by velio-api, minus the card payment fee. On since Dec 17, 2026 (Julia): on unless a
 * build sets NEXT_PUBLIC_TIPS_ENABLED=0, so velio.nu and the iOS/TestFlight export both include it.
 * velio-api also needs TIPS_ENABLED=on.
 */
export const TIPS_ENABLED = process.env.NEXT_PUBLIC_TIPS_ENABLED !== "0";

/**
 * The tip pickers in the local demo sheets (RateSheet / TrackSheet) have no real job to charge, so they
 * never show: a tip there would look sent without any money moving. Real tips live in the rating sheet.
 */
export const DEMO_TIP_PICKERS = false;

export const TIP_MIN_SEK = 10;
export const TIP_MAX_SEK = 2000;
