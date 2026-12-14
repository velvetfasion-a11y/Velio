/**
 * Backend and payment-provider errors can be raw English text (for example a Stripe API message with a dashboard link).
 * Users only ever see short Swedish messages. The raw text goes to the console for debugging.
 */
const PAYOUT_UNAVAILABLE = "Utbetalningar är inte tillgängliga just nu. Försök igen senare.";
const GENERIC = "Något gick fel. Försök igen om en stund.";

const RAW_PATTERNS = [
  /stripe/i,
  /dashboard\./i,
  /\bapi\b/i,
  /\b(req|acct|pi|cus|po|tr|evt)_[A-Za-z0-9]+/,
  /https?:\/\//i,
  /must be activated|invalid request|no such|not authorized|\b(permission|unauthenticated|internal|exception|undefined|null|json)\b|failed to fetch|networkerror|load failed|unexpected token/i,
];

const ENGLISH_WORDS = /\b(the|your|you|must|cannot|can't|unable|please|error|failed|invalid|account|request|required|missing|not|is|are|was|has|with|for|to)\b/i;

export function isRawError(message: string) {
  const text = message.trim();
  if (!text) return true;
  if (/[åäöÅÄÖ]/.test(text)) return false;
  if (RAW_PATTERNS.some((pattern) => pattern.test(text))) return true;
  return ENGLISH_WORDS.test(text) && /^[\x20-\x7E]+$/.test(text);
}

/** Turns anything thrown into a message that is safe to show. Pass a Swedish fallback that fits the action. */
export function safeError(reason: unknown, fallback = GENERIC, kind: "payout" | "general" = "general") {
  const message = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "";
  if (!message) return fallback;
  if (!isRawError(message)) return message;
  if (typeof console !== "undefined") console.warn("VELIO: hidden raw error:", message);
  return kind === "payout" ? PAYOUT_UNAVAILABLE : fallback;
}
