// Feature flags baked in at build time (static export).

/**
 * Real tips (dricks): the customer tips the helper after an approved job, charged as its own payment and
 * paid 100 % to the helper by velio-api. Off until NEXT_PUBLIC_TIPS_ENABLED=1 at build time, and velio-api
 * also needs TIPS_ENABLED=on.
 */
export const TIPS_ENABLED = process.env.NEXT_PUBLIC_TIPS_ENABLED === "1";

/**
 * The tip pickers in the local demo sheets (RateSheet / TrackSheet) have no real job to charge, so they
 * never show: a tip there would look sent without any money moving. Real tips live in the rating sheet.
 */
export const DEMO_TIP_PICKERS = false;

export const TIP_MIN_SEK = 10;
export const TIP_MAX_SEK = 2000;
