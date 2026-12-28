import type { ChatCard, ChatMsg } from "@/lib/velio/store";

const CARD_PREFIX = "VELIO_CARD:";


function kr(amount: number) {
  return `${Math.round(amount).toLocaleString("sv-SE").replace(/[\u00a0\u202f]/g, " ")} kr`;
}

function withWhen(label: string, ...parts: (string | undefined)[]) {
  const when = parts.map((part) => (part ?? "").trim()).filter(Boolean).join(", ");
  return when ? `${label} · ${when}` : label;
}

function etaText(card: Extract<ChatCard, { kind: "on_the_way" }>) {
  const min = Math.round(card.etaMin || 0);
  if (card.approximate) {
    if (card.etaMax) return `ungefär ${min}–${Math.round(card.etaMax)} min`;
    return min > 0 ? `ungefär ${min}+ min` : "";
  }
  return min > 0 ? `ca ${min} min` : "";
}

/** Short Swedish preview for a structured card. Addresses are never included. */
export function cardPreviewText(input: ChatCard): string {
  const card = presentCard(input);
  switch (card.kind) {
    case "request": {
      const label = "Bokningsförfrågan";
      if (card.status === "accepted") return `${label} · godkänd`;
      if (card.status === "declined") return `${label} · avböjd`;
      return label;
    }
    case "rebook": {
      const base = card.price > 0 ? `Ny förfrågan ${kr(card.price)}` : "Ny förfrågan";
      if (card.status === "accepted") return `${base} · godkänd`;
      if (card.status === "declined") return `${base} · avböjd`;
      return base;
    }
    case "confirmed":
      return withWhen("Tid bekräftad", card.date, card.time);
    case "time_confirmation":
      return withWhen(card.status === "confirmed" ? "Tid bekräftad" : "Föreslagen tid", card.date, card.time);
    case "slot":
      return withWhen("Föreslagen tid", card.when);
    case "final_price":
      if (card.status === "paid") return card.amount > 0 ? `Betalning klar · ${kr(card.amount)}` : "Betalning klar";
      return card.amount > 0 ? `Slutpris ${kr(card.amount)}` : "Slutpris skickat";
    case "quote":
      return card.amount > 0 ? `Slutpris ${kr(card.amount)}` : "Slutpris skickat";
    case "paid":
      return card.amount > 0 ? `Betalning klar · ${kr(card.amount)}` : "Betalning klar";
    case "on_the_way": {
      if (card.status === "arrived") return "Jag är framme";
      const eta = etaText(card);
      return eta ? `Jag är på väg · ${eta}` : "Jag är på väg";
    }
    case "enroute":
      return card.eta ? `Jag är på väg · ${card.eta}` : "Jag är på väg";
    case "done":
      return card.price > 0 ? `Jobbet är klart · ${kr(card.price)}` : "Jobbet är klart";
    case "booking_change": {
      const label = card.status === "accepted" ? "Ny tid godkänd" : card.status === "declined" ? "Ändrad bokning avböjd" : "Ändrad bokning";
      return withWhen(label, card.date, card.time);
    }
    case "reschedule":
      return withWhen("Ny tid föreslagen", card.when);
    case "cancelled":
      return "Uppdraget är avbokat";
    default:
      return "Nytt meddelande";
  }
}

/** Removes the "Var: <address>" line of a booking request from a preview (privacy before a confirmed booking). */
export function stripAddressLines(text: string) {
  return text
    .split("\n")
    .filter((line) => !/^\s*Var:\s*/.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}



export function encodeCardMessage(card: ChatCard, fallback = "Bokningsförfrågan"): string {
  return `${CARD_PREFIX}${JSON.stringify({ text: fallback, card })}`;
}

export function decodeStoredMessage(raw: string): { text?: string; card?: ChatCard } {
  if (!raw.startsWith(CARD_PREFIX)) return { text: raw };
  try {
    const parsed = JSON.parse(raw.slice(CARD_PREFIX.length)) as { text?: string; card?: ChatCard };
    if (!parsed?.card || typeof parsed.card !== "object") return { text: raw };
    return {
      text: parsed.text || "Bokningsförfrågan",
      card: parsed.card,
    };
  } catch {
    return { text: raw };
  }
}

export function previewMessageText(raw: string): string {
  const decoded = decodeStoredMessage(raw);
  const card = decoded.card ? presentCard(decoded.card) : legacyCard(raw);
  if (card) return cardPreviewText(card);
  const text = decoded.text || raw;
  if (/^data:image\//.test(text.trim())) return "Bild";
  const extra = text.match(/^Tillägg\s+([\d\s\u00a0]+\s*kr)\b/i);
  if (extra) return `Tillägg ${extra[1].replace(/[\s\u00a0]+/g, " ").trim()}`;
  // Booking requests carry "Var: <exact address>"; never show it in a list preview.
  return stripAddressLines(text) || text;
}

function str(value: unknown) {
  return typeof value === "string" ? value : "";
}

function num(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Proposed date and time for a Föreslagen tid card, falling back to the linked job when an older card has none. */
export function proposedWhenLabel(
  card: { date?: string; time?: string; when?: string },
  fallbackWhen?: string,
) {
  const date = (card.date ?? "").trim();
  const clock = (card.time ?? "").trim();
  const own = [date, clock].filter(Boolean).join(", ");
  if (own) return own;
  const stored = (card.when ?? "").trim();
  if (stored) return stored;
  const fallback = (fallbackWhen ?? "").trim();
  if (!fallback || /^tid bestäms/i.test(fallback)) return "";
  return fallback;
}

/** Older slot/quote cards and plain-text sends render as the structured cards. */
export function presentCard(card: ChatCard): ChatCard {
  if (card.kind === "slot") {
    const clock = card.when.match(/(\d{1,2}:\d{2})\s*$/)?.[1] ?? "";
    const date = clock ? card.when.replace(/,?\s*\d{1,2}:\d{2}\s*$/, "") : card.when;
    return { kind: "time_confirmation", date, time: clock, place: card.place, service: card.service, status: "waiting" };
  }
  if (card.kind === "time_confirmation") {
    const extra = card as typeof card & { when?: unknown };
    const when = typeof extra.when === "string" ? extra.when.trim() : "";
    if (when && !(card.date ?? "").trim() && !(card.time ?? "").trim()) {
      const clock = when.match(/(\d{1,2}:\d{2})\s*$/)?.[1] ?? "";
      const date = clock ? when.replace(/,?\s*\d{1,2}:\d{2}\s*$/, "").trim() : when;
      return { ...card, date, time: clock };
    }
    return card;
  }
  if (card.kind === "quote") {
    return { kind: "final_price", service: card.service, amount: card.amount, when: card.when, place: card.place, status: "waiting" };
  }
  return card;
}

export function legacyCard(text: string): ChatCard | null {
  if (/^Tack, jag har skickat min tidsbekräftelse/i.test(text)) {
    const clock = text.match(/(\d{1,2}:\d{2})/)?.[1] ?? "";
    const date = text.match(/(\d{1,2}\s+[a-zåäö]{3,}|idag|i dag|imorgon|i morgon)/i)?.[1] ?? "";
    return { kind: "time_confirmation", date, time: clock, place: "", service: "Uppdrag", status: "waiting", legacy: true };
  }
  const price = text.match(/^Slutpris:\s*([\d\s\u00a0]+)\s*kr/i);
  if (price) {
    const amount = Number(price[1].replace(/[\s\u00a0]/g, ""));
    if (amount > 0) return { kind: "final_price", service: "Uppdrag", amount, when: "", place: "", status: "waiting" };
  }
  if (text.startsWith("Uppdraget är avbokat")) return { kind: "cancelled" };
  return null;
}

/** A card stored as chat text (VELIO_CARD slot/quote) is not a structured card document, so status updates are denied. */
function markTextCardReadOnly(card: ChatCard): ChatCard {
  if (card.kind === "time_confirmation") return { ...card, legacy: true };
  return card;
}

export function displayMessage(message: ChatMsg): ChatMsg {
  if (message.card) {
    const card = presentCard(message.card);
    return card === message.card ? message : { ...message, card };
  }
  const decoded = message.text ? decodeStoredMessage(message.text) : {};
  const card = decoded.card
    ? markTextCardReadOnly(presentCard(decoded.card))
    : message.text
      ? legacyCard(message.text)
      : null;
  if (!card) return message;
  return { ...message, card, text: undefined };
}

function baseMessageFromFirestore(id: string, data: Record<string, unknown>, mine: boolean, time: string): ChatMsg {
  const from = mine ? "me" : "them";
  const type = str(data.type);
  if (type === "time_confirmation") {
    return {
      id,
      from,
      time,
      card: {
        kind: "time_confirmation",
        date: str(data.date),
        time: str(data.time),
        place: str(data.place),
        service: str(data.service) || "Uppdrag",
        status: data.status === "confirmed" ? "confirmed" : "waiting",
      },
    };
  }
  if (type === "final_price") {
    return {
      id,
      from,
      time,
      card: {
        kind: "final_price",
        service: str(data.service) || "Uppdrag",
        amount: num(data.amount) ?? 0,
        when: str(data.when),
        place: str(data.place),
        status: data.status === "paid" ? "paid" : "waiting",
        hours: num(data.hours),
        rate: num(data.rate),
      },
    };
  }
  if (type === "on_the_way") {
    return {
      id,
      from,
      time,
      card: {
        kind: "on_the_way",
        place: str(data.place),
        etaMin: num(data.etaMin) ?? 0,
        etaMax: num(data.etaMax),
        distanceM: num(data.distanceM),
        approximate: data.approximate === true,
        status: data.status === "arrived" ? "arrived" : "enroute",
        lat: num(data.lat),
        lng: num(data.lng),
        jobLat: num(data.jobLat),
        jobLng: num(data.jobLng),
      },
    };
  }
  if (type === "booking_change") {
    const status = data.status === "accepted" || data.status === "declined" ? data.status : "pending";
    return {
      id,
      from,
      time,
      card: {
        kind: "booking_change",
        date: str(data.date),
        time: str(data.time),
        place: str(data.place),
        description: str(data.description) || undefined,
        service: str(data.service) || "Uppdrag",
        status,
      },
    };
  }
  if (type === "cancelled") {
    return { id, from: "system", time, card: { kind: "cancelled" } };
  }
  const text = str(data.text);
  const base = displayMessage({ id, from, time, text });
  return base;
}

export function chatDtoToMsg(message: {
  id: string;
  from: "me" | "them";
  text: string;
  time?: string;
}): ChatMsg {
  const decoded = decodeStoredMessage(message.text);
  return {
    id: message.id,
    from: message.from,
    text: decoded.card ? decoded.text : message.text,
    time: message.time,
    card: decoded.card,
  };
}

/** Resolve take-job request cards from later accept/decline replies in the same thread. */
export function resolveTakeRequestStatuses(messages: ChatMsg[]): ChatMsg[] {
  return messages.map((message, index) => {
    if (message.card?.kind !== "request" || message.card.intent !== "take") return message;
    if (message.card.status && message.card.status !== "pending") return message;
    for (let later = index + 1; later < messages.length; later += 1) {
      const next = messages[later];
      const text = next.text ?? "";
      if (text.includes("Jag godkänner")) {
        return { ...message, card: { ...message.card, status: "accepted" } };
      }
      if ((text.includes("annan utförare") || text.includes("annan hjälpare"))) {
        return { ...message, card: { ...message.card, status: "declined" } };
      }
      if (next.card?.kind === "request" && next.card.intent === "take" && next.card.status === "accepted") {
        return { ...message, card: { ...message.card, status: "accepted" } };
      }
      if (next.card?.kind === "request" && next.card.intent === "take" && next.card.status === "declined") {
        return { ...message, card: { ...message.card, status: "declined" } };
      }
    }
    return message;
  });
}

function millisOf(value: unknown): number | undefined {
  if (value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function") {
    const ms = (value.toMillis as () => number)();
    return Number.isFinite(ms) ? ms : undefined;
  }
  return undefined;
}

export function messageFromFirestore(id: string, data: Record<string, unknown>, mine: boolean, time: string): ChatMsg {
  const message = baseMessageFromFirestore(id, data, mine, time);
  const job = str(data.jobId);
  const next: ChatMsg = job ? { ...message, job } : { ...message };
  const sentAt = millisOf(data.createdAt);
  if (sentAt !== undefined) next.sentAt = sentAt;
  if (data.unsent === true) {
    // Unsent: the text was deleted in Firestore. Never show a card or leftover text for it.
    return { ...next, text: undefined, card: undefined, unsent: true };
  }
  const count = num(data.editCount) ?? 0;
  if (count > 0 && !next.card) {
    next.edited = true;
    next.editCount = count;
    next.history = Array.isArray(data.history) ? data.history.filter((item): item is string => typeof item === "string") : [];
  }
  return next;
}
