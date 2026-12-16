// Feature flags baked in at build time (static export).
// Tips stay hidden until real tip payments are switched on: NEXT_PUBLIC_TIPS_ENABLED=1.
export const TIPS_ENABLED = process.env.NEXT_PUBLIC_TIPS_ENABLED === "1";
