import type { ChatMsg } from "@/lib/velio/store";

/**
 * The helper's action chips in the chat, ordered by job stage so the next action is always first
 * (and visible without scrolling). Derived from the existing chat cards only; no new backend state.
 */
export type WorkerActionId = "time" | "route" | "arrived" | "price";

export type WorkerActionStage = "before_time" | "time_confirmed" | "enroute" | "arrived" | "price_sent";

export function workerActionStage(
  messages: ChatMsg[],
  options: { jobStatus?: string } = {},
): WorkerActionStage {
  // An accepted "Ändrad bokning" starts the trip over, the same way progressStep() counts it.
  let resetAt = -1;
  messages.forEach((message, index) => {
    if (message.card?.kind === "booking_change" && message.card.status === "accepted") resetAt = index;
  });
  const relevant = resetAt >= 0 ? messages.slice(resetAt) : messages;
  const paid = messages.some(
    (message) => message.card?.kind === "paid" || (message.card?.kind === "final_price" && message.card.status === "paid"),
  );
  const priceSent = messages.some((message) => message.card?.kind === "final_price");
  if (paid || priceSent) return "price_sent";
  const arrived =
    relevant.some((message) => message.card?.kind === "on_the_way" && message.card.status === "arrived") ||
    relevant.some((message) => /framme/i.test(message.text || ""));
  const done = options.jobStatus === "worker_completed" || options.jobStatus === "completed";
  if (arrived || done) return "arrived";
  const enroute =
    relevant.some((message) => message.card?.kind === "on_the_way" && message.card.status === "enroute") ||
    relevant.some((message) => /på väg/i.test(message.text || ""));
  if (enroute) return "enroute";
  const timeConfirmed = relevant.some(
    (message) =>
      (message.card?.kind === "time_confirmation" && message.card.status === "confirmed") ||
      message.card?.kind === "slot" ||
      (message.card?.kind === "booking_change" && message.card.status === "accepted"),
  );
  return timeConfirmed ? "time_confirmed" : "before_time";
}

const ORDER: Record<WorkerActionStage, WorkerActionId[]> = {
  before_time: ["time", "route", "arrived", "price"],
  time_confirmed: ["route", "arrived", "price", "time"],
  enroute: ["arrived", "price", "time", "route"],
  arrived: ["price", "time", "route", "arrived"],
  price_sent: ["time", "route", "arrived", "price"],
};

export function workerActionOrder(stage: WorkerActionStage): WorkerActionId[] {
  return [...ORDER[stage]];
}

/** After the time is confirmed the time chip changes an existing time instead of confirming one. */
export function workerTimeLabel(stage: WorkerActionStage): string {
  return stage === "before_time" ? "Bekräfta tid" : "Ändra tid";
}
