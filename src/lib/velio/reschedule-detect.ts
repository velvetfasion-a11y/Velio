/**
 * Local, rule-based detection of "can we change the time/date?" in the chat composer.
 * No AI and no network: plain keyword, time and date patterns in Swedish (+ simple English).
 */

export type RescheduleHint = {
  /** Proposed calendar day (local midnight), or null when only a time was written. */
  date: Date | null;
  /** Proposed time "HH:MM", or null when only a date was written. */
  time: string | null;
};

const WORD_HOURS: Record<string, number> = {
  ett: 1, en: 1, två: 2, tva: 2, tre: 3, fyra: 4, fem: 5, sex: 6, sju: 7, åtta: 8, atta: 8, nio: 9, tio: 10, elva: 11, tolv: 12,
};

const WEEKDAYS: Record<string, number> = {
  söndag: 0, sondag: 0, måndag: 1, mandag: 1, tisdag: 2, onsdag: 3, torsdag: 4, fredag: 5, lördag: 6, lordag: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0, januari: 0, feb: 1, februari: 1, mar: 2, mars: 2, apr: 3, april: 3, maj: 4, jun: 5, juni: 5, jul: 6, juli: 6,
  aug: 7, augusti: 7, sep: 8, sept: 8, september: 8, okt: 9, oktober: 9, nov: 10, november: 10, dec: 11, december: 11,
};

const L = "(?<![\\p{L}\\d])";
const R = "(?![\\p{L}\\d])";
const rx = (body: string, flags = "iu") => new RegExp(body, flags);

/** Clear wish to change the booking's time or date. */
const CHANGE = rx(
  [
    `${L}(ändra|andra|ändrar|ändrat|flytta|flyttar|flyttas|byta|byter|skjuta upp|skjuter upp|omboka|ombokar|tidigarelägga|senarelägga|lägga om)${R}[^.?!]{0,25}?${L}(tid|tiden|tidpunkt|tidpunkten|datum|datumet|dag|dagen|bokning|bokningen|bokad|bokat|möte|mötet|det|den)${R}`,
    `${L}(ny tid|ny tidpunkt|nytt datum|ny dag|annan tid|annan dag|annat datum|omboka|ombokning)${R}`,
    `${L}(tidigare|senare)${R}`,
    `${L}(reschedule|change (the )?(time|date|booking)|move (the )?(booking|time|appointment)|postpone|new time|another time|earlier|later)${R}`,
  ].join("|"),
);

/** Softer proposal phrasing: only counts together with a question. */
const PROPOSAL = rx(`${L}(kan vi|kan du|kan jag|skulle vi|går det|funkar det|fungerar det|passar det|passar|istället|i stället|could we|can we|would .* work|does .* work)${R}`);
const QUESTION_WORD = rx(`${L}(kan|skulle|går|funkar|fungerar|passar|hur|vad|när|vill|could|can|would|does)${R}`);
const STATUS_QUESTION = rx(`${L}(är du|kommer du|när kommer|var är|are you|when will)${R}`);

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function dayStart(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, n: number) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

type Span = { start: number; end: number };

function parseTime(text: string): { time: string; span: Span } | null {
  const words = Object.keys(WORD_HOURS).join("|");
  const tries: { re: RegExp; read: (m: RegExpExecArray) => string | null }[] = [
    // 14:00, 14.00, 14,30, 9:15
    { re: rx(`${L}([01]?\\d|2[0-3])[:.,]([0-5]\\d)(?![\\d/])`, "u"), read: (m) => `${pad(Number(m[1]))}:${m[2]}` },
    // kl 14, kl. 14, klockan 14
    {
      re: rx(`${L}(?:kl|kl\\.|klockan|at)\\s*([01]?\\d|2[0-3])(?:[:.]([0-5]\\d))?${R}(?!\\s*[/.]\\s*\\d)`),
      read: (m) => `${pad(Number(m[1]))}:${m[2] ?? "00"}`,
    },
    // 14-tiden, 2-snåret
    { re: rx(`${L}([01]?\\d|2[0-3])[- ]?(tiden|snåret|taget)${R}`), read: (m) => `${pad(Number(m[1]))}:00` },
    // klockan två, kl två, halv tre (= 02:30), kvart över två, kvart i tre
    {
      re: rx(`${L}(?:(halv|kvart över|kvart i)\\s+|(?:kl|kl\\.|klockan)\\s+)(${words})${R}`),
      read: (m) => {
        const hour = WORD_HOURS[m[2].toLowerCase()];
        const mod = (m[1] ?? "").toLowerCase();
        if (mod === "halv") return `${pad((hour + 23) % 24)}:30`;
        if (mod === "kvart över") return `${pad(hour)}:15`;
        if (mod === "kvart i") return `${pad((hour + 23) % 24)}:45`;
        // "klockan två" for a booking almost always means the afternoon.
        if (!/(morgon|förmiddag|fm|natt)/.test(text) && hour >= 1 && hour <= 7) return `${pad(hour + 12)}:00`;
        return `${pad(hour)}:00`;
      },
    },
    // 2 pm, 2pm, 2 am
    {
      re: rx(`${L}(1[0-2]|0?[1-9])(?:[:.]([0-5]\\d))?\\s*(am|pm)${R}`),
      read: (m) => {
        let hour = Number(m[1]) % 12;
        if (m[3].toLowerCase() === "pm") hour += 12;
        return `${pad(hour)}:${m[2] ?? "00"}`;
      },
    },
  ];
  for (const { re, read } of tries) {
    const m = re.exec(text);
    if (!m) continue;
    const time = read(m);
    if (time) return { time, span: { start: m.index, end: m.index + m[0].length } };
  }
  return null;
}

function parseDate(text: string, now: Date): { date: Date; span: Span } | null {
  const today = dayStart(now);
  const candidates: { index: number; length: number; date: Date }[] = [];
  const add = (m: RegExpExecArray, date: Date | null) => {
    if (date) candidates.push({ index: m.index, length: m[0].length, date });
  };

  for (const m of text.matchAll(rx(`${L}(idag|i dag|today)${R}`, "giu"))) add(m, today);
  for (const m of text.matchAll(rx(`${L}(imorgon|i morgon|imorn|tomorrow)${R}`, "giu"))) add(m, addDays(today, 1));
  for (const m of text.matchAll(rx(`${L}(övermorgon|i övermorgon)${R}`, "giu"))) add(m, addDays(today, 2));

  for (const m of text.matchAll(rx(`${L}(?:(på|nästa|nu på|this|next|on)\\s+)?(${Object.keys(WEEKDAYS).join("|")})${R}`, "giu"))) {
    const target = WEEKDAYS[m[2].toLowerCase()];
    let diff = (target - today.getDay() + 7) % 7;
    if (diff === 0) diff = 7; // "på fredag" said on a Friday means next Friday
    add(m, addDays(today, diff));
  }

  const monthNames = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
  for (const m of text.matchAll(rx(`${L}(?:den\\s+)?([0-3]?\\d)(?:\\s*:?e|:a)?\\s+(${monthNames})\\.?(?:\\s+(\\d{4}))?${R}`, "giu"))) {
    const day = Number(m[1]);
    const month = MONTHS[m[2].toLowerCase()];
    if (day < 1 || day > 31) continue;
    const year = m[3] ? Number(m[3]) : today.getFullYear();
    let date = new Date(year, month, day);
    if (date.getMonth() !== month) continue;
    if (!m[3] && date < today) date = new Date(year + 1, month, day);
    add(m, date);
  }

  for (const m of text.matchAll(rx(`${L}([0-3]?\\d)\\s*/\\s*(1[0-2]|0?[1-9])(?:\\s*/\\s*(\\d{2,4}))?${R}`, "gu"))) {
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    if (day < 1 || day > 31) continue;
    let year = m[3] ? Number(m[3]) : today.getFullYear();
    if (year < 100) year += 2000;
    let date = new Date(year, month, day);
    if (date.getMonth() !== month) continue;
    if (!m[3] && date < today) date = new Date(year + 1, month, day);
    add(m, date);
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => a.index - b.index);
  const best = candidates[0];
  return { date: best.date, span: { start: best.index, end: best.index + best.length } };
}

/** Returns the proposed time/date when the draft asks to change the booking, otherwise null. */
export function detectReschedule(raw: string, now: Date = new Date()): RescheduleHint | null {
  const text = (raw ?? "").trim().toLowerCase();
  if (text.length < 3 || text.length > 400) return null;

  const timeHit = parseTime(text);
  // Dates are parsed on the text with the time blanked out, so "14.00" is never read as a date.
  const dateSource = timeHit
    ? text.slice(0, timeHit.span.start) + " ".repeat(timeHit.span.end - timeHit.span.start) + text.slice(timeHit.span.end)
    : text;
  const dateHit = parseDate(dateSource, now);
  if (!timeHit && !dateHit) return null;

  const change = CHANGE.test(text);
  const question = text.includes("?") || QUESTION_WORD.test(text);
  const proposal = question && (PROPOSAL.test(text) || text.includes("?"));
  if (!change && !proposal) return null;
  // A status question that mentions a time ("är du framme 14:00?") is not a change request.
  if (!change && STATUS_QUESTION.test(text) && !PROPOSAL.test(text)) return null;

  return { date: dateHit?.date ?? null, time: timeHit?.time ?? null };
}

/** Same label the existing "Ändra bokning" form writes, e.g. "20 dec". */
export function bookingDateLabel(date: Date): string {
  return date.toLocaleDateString("sv-SE", { day: "numeric", month: "short" }).replace(".", "");
}

/**
 * Finds the booking's current day and time from the chat, newest first:
 * an accepted "Ändrad bokning", a time confirmation, or a slot.
 */
export function currentBookingWhen(
  messages: { card?: ({ kind: string } & Record<string, unknown>) | null }[],
  now: Date = new Date(),
): { date: Date | null; time: string | null } {
  const parseLabel = (label: string): Date | null => {
    const t = label.toLowerCase();
    if (/\b(idag|i dag)\b/.test(t)) return dayStart(now);
    if (/\b(imorgon|i morgon)\b/.test(t)) return addDays(now, 1);
    const m = /(\d{1,2})\s+([a-zåäö]+)/.exec(t);
    if (m && MONTHS[m[2]] != null) {
      const month = MONTHS[m[2]];
      let date = new Date(now.getFullYear(), month, Number(m[1]));
      if (date < addDays(now, -180)) date = new Date(now.getFullYear() + 1, month, Number(m[1]));
      return date;
    }
    const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    for (const [name, index] of Object.entries(WEEKDAYS)) {
      if (new RegExp(`\\b${name}\\b`).test(t)) return addDays(now, (index - now.getDay() + 7) % 7);
    }
    return null;
  };
  const clock = (value: string) => /(\d{1,2})[:.](\d{2})/.exec(value);
  const fmt = (c: RegExpExecArray | null) => (c ? `${pad(Number(c[1]))}:${c[2]}` : null);

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const card = messages[i]?.card;
    if (!card) continue;
    if (card.kind === "booking_change" && card.status === "accepted") {
      return { date: parseLabel(String(card.date ?? "")), time: fmt(clock(String(card.time ?? ""))) };
    }
    if (card.kind === "time_confirmation" || card.kind === "slot") {
      const source = card.kind === "slot" ? String(card.when ?? "") : `${String(card.date ?? "")} ${String(card.time ?? "")}`;
      return { date: parseLabel(source), time: fmt(clock(source)) };
    }
  }
  return { date: null, time: null };
}
