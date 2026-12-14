/**
 * Client-safe errors. Raw Stripe messages (English, with dashboard links and internals) must never
 * reach the app. Errors we throw ourselves already carry a Swedish message; Stripe errors get a friendly
 * Swedish one and the real details go to the log.
 */

/** True for errors raised by the Stripe SDK or by our stripeV2 helper. */
export function isStripeError(error) {
  if (!error) return false;
  if (error.stripe === true) return true;
  const type = String(error.type || error.rawType || error.raw?.type || "");
  if (/^Stripe/.test(type)) return true;
  return Boolean(error.raw && (error.raw.requestId || error.raw.request_log_url || error.raw.type));
}

/** Friendly Swedish text plus an HTTP status for a Stripe failure. */
export function friendlyStripeError(error) {
  const text = String(error?.message || "");
  const code = String(error?.code || error?.raw?.code || "");
  const type = String(error?.type || error?.rawType || "");
  if (/must be activated|signed up for Connect|not enabled|platform.*profile|connect.*(not|isn)/i.test(text)) {
    return { status: 503, message: "Utbetalningar är inte tillgängliga just nu. Vi har fått besked och löser det. Försök igen om en stund." };
  }
  if (type === "StripeRateLimitError" || code === "rate_limit") {
    return { status: 429, message: "För många försök just nu. Vänta en liten stund och försök igen." };
  }
  if (type === "StripeConnectionError" || type === "StripeAPIError" || /^5\d\d$/.test(String(error?.statusCode || ""))) {
    return { status: 502, message: "Betaltjänsten svarar inte just nu. Försök igen om en stund." };
  }
  if (type === "StripeCardError") {
    return { status: 402, message: "Kortet kunde inte godkännas. Kontrollera uppgifterna eller prova ett annat kort." };
  }
  if (code === "resource_missing") {
    return { status: 404, message: "Kontot hittades inte. Försök igen." };
  }
  return { status: 502, message: "Något gick fel hos betaltjänsten. Försök igen om en stund." };
}

/**
 * Builds { status, message } for a response and logs the real error. Our own errors (Swedish text) pass
 * through; Stripe errors are replaced by a friendly message.
 */
export function clientError(error, fallback, { where = "api", status: defaultStatus } = {}) {
  if (isStripeError(error)) {
    console.error("[" + where + "] Stripe error", JSON.stringify({
      type: error.type || error.rawType || "StripeV2Error",
      code: error.code || error.raw?.code || null,
      status: error.statusCode || error.raw?.statusCode || error.status || null,
      message: String(error.message || "").slice(0, 500),
      requestId: error.requestId || error.raw?.requestId || null,
    }));
    return friendlyStripeError(error);
  }
  const status = error?.status || defaultStatus || (error?.statusCode >= 400 && error?.statusCode < 500 ? 400 : 500);
  if (status >= 500) console.error("[" + where + "] error", String(error?.message || error).slice(0, 500));
  const message = status >= 500 ? fallback : error?.message || fallback;
  return { status, message };
}
