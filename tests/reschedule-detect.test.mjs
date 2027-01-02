import test from "node:test";
import assert from "node:assert/strict";

const { detectReschedule, currentBookingWhen, bookingDateLabel } = await import("../src/lib/velio/reschedule-detect.ts");

// Thursday 17 December 2026
const now = new Date(2026, 11, 17, 12, 0);
const day = (d) => (d ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` : null);
const hit = (text) => {
  const h = detectReschedule(text, now);
  return h ? { date: day(h.date), time: h.time } : null;
};

test("detects the screenshot draft", () => {
  assert.deepEqual(hit("Kan vi ändra bokning till 14:00"), { date: null, time: "14:00" });
});

const positives = [
  ["Kan vi ändra tiden till 15:30?", null, "15:30"],
  ["kan vi ändra till 14.00 imorgon", "2026-12-18", "14:00"],
  ["Flytta bokningen till imorgon", "2026-12-18", null],
  ["Byta tid till 20 december 15.30", "2026-12-20", "15:30"],
  ["Kan vi ta det kl 9 imorgon?", "2026-12-18", "09:00"],
  ["Funkar det på fredag?", "2026-12-18", null],
  ["Kan vi ta det 20/12 kl 9?", "2026-12-20", "09:00"],
  ["Går det att flytta till senare, typ kl 16?", null, "16:00"],
  ["Jag skulle vilja ändra datum till 3 januari", "2027-1-3", null],
  ["Ny tid: 10:00?", null, "10:00"],
  ["Kan vi ändra tiden till klockan två", null, "14:00"],
  ["Kan vi skjuta upp det till lördag kl 11?", "2026-12-19", "11:00"],
  ["Omboka till 21/12", "2026-12-21", null],
  ["14:00 istället?", null, "14:00"],
  ["Could we reschedule to 3 pm tomorrow?", "2026-12-18", "15:00"],
  ["Can we change the time to 16:00", null, "16:00"],
];
for (const [text, date, time] of positives) {
  test(`positive: ${text}`, () => assert.deepEqual(hit(text), { date, time }));
}

const negatives = [
  "Hej!",
  "Jag kommer kl 14",
  "Vi ses imorgon",
  "Är du framme 14:00?",
  "Kommer du imorgon?",
  "Tack för hjälpen!",
  "Jag vill flytta soffan till vardagsrummet",
  "Det kostar 14,50 kr",
  "Kan vi ändra adressen?",
  "När kommer du?",
  "senare",
  "Betalningen är klar",
  "Ring mig på 0701234567",
];
for (const text of negatives) {
  test(`negative: ${text}`, () => assert.equal(hit(text), null));
}

test("weekday said on the same weekday means next week", () => {
  assert.deepEqual(hit("Kan vi flytta till torsdag?"), { date: "2026-12-24", time: null });
});

test("current booking time comes from the latest accepted change or time card", () => {
  const msgs = [
    { card: { kind: "time_confirmation", date: "17 dec", time: "15:00", status: "confirmed" } },
    { card: { kind: "booking_change", date: "18 dec", time: "10:30", status: "accepted" } },
  ];
  const cur = currentBookingWhen(msgs, now);
  assert.equal(day(cur.date), "2026-12-18");
  assert.equal(cur.time, "10:30");
  assert.equal(bookingDateLabel(new Date(2026, 11, 20)), "20 dec");
});
