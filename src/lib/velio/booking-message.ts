/** First message a customer sends when booking a helper. Plain Swedish built from what they actually entered. */
const LOWER_FIRST = ["Så", "Idag", "Imorgon", "Nu", "Snarast"];

export function whenPhrase(when: string) {
  const text = when.trim();
  if (!text) return "";
  if (/^välj tid i chatten$/i.test(text)) return "tid bestäms här i chatten";
  const first = text.split(/[\s,]/)[0] ?? "";
  return LOWER_FIRST.includes(first) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

function clean(value: string) {
  return value.trim().replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
}

/**
 * Hej! Jag skulle vilja boka dig för Barn, omsorg & djur.
 * <exactly what the customer wrote>
 * När: så snart som möjligt
 * Var: Gatan 1, 123 45 Ort
 */
export function bookingMessage(input: { note?: string; offerName?: string; service?: string; when: string; place?: string }) {
  const note = clean(input.note ?? "");
  const service = input.service?.trim();
  const offer = input.offerName?.trim();
  const lines: string[] = [];
  if (offer) lines.push("Hej! Jag skulle vilja boka " + offer + (service ? " (" + service + ")" : "") + ".");
  else lines.push("Hej! Jag skulle vilja boka dig" + (service ? " för " + service : "") + ".");
  if (note) lines.push(note);
  const when = whenPhrase(input.when);
  if (when) lines.push("När: " + when);
  const place = clean(input.place ?? "");
  if (place) lines.push("Var: " + place);
  return lines.join("\n").slice(0, 4000);
}

/** Reads back the När / Var lines of a booking message (used for the job strip on the helper's side). */
export function parseBookingMessage(text: string | undefined) {
  if (!text) return {};
  const when = /^När: (.+)$/m.exec(text)?.[1]?.trim();
  const place = /^Var: (.+)$/m.exec(text)?.[1]?.trim();
  return { when, place };
}
