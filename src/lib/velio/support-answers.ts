/**
 * "Chatta med VELIO": quick question chips and the instant answers built from the user's own data.
 * Pure functions only (no Firebase), so the answers can be tested.
 *
 * Payout rules shown here (decided 28 Dec 2026): paying is the approval, there is no separate approval step,
 * and the helper can withdraw 30 minutes after the customer's payment comes in.
 */

export const SUPPORT_HOLD_MS = 30 * 60 * 1000;

export type SupportChipId = "missing_payment" | "withdraw_when" | "job_problem" | "account" | "other";

export type SupportChip = { id: SupportChipId; label: string; emoji: string; topic: string };

export const SUPPORT_CHIPS: SupportChip[] = [
  { id: "missing_payment", label: "Varför kom ingen betalning?", emoji: "💸", topic: "Betalning saknas" },
  { id: "withdraw_when", label: "När kan jag ta ut pengar?", emoji: "⏱️", topic: "Uttag" },
  { id: "job_problem", label: "Problem med ett jobb", emoji: "🧰", topic: "Problem med ett jobb" },
  { id: "account", label: "Konto & BankID", emoji: "🪪", topic: "Konto & BankID" },
  { id: "other", label: "Annat", emoji: "💬", topic: "Övrigt" },
];

export function supportChip(id: SupportChipId | string | null | undefined): SupportChip | null {
  return SUPPORT_CHIPS.find((chip) => chip.id === id) ?? null;
}

/** Where the support chat was opened from. */
export type SupportEntry = "profile" | "settings" | "help" | "wallet" | "chat" | "other";

export type SupportJob = {
  id: string;
  title?: string;
  text?: string;
  ownerId?: string;
  workerId?: string;
  assignedWorkerId?: string;
  status?: string;
  paymentStatus?: string;
  payoutStatus?: string;
  price?: number;
  paidAt?: number;
  releaseAt?: number;
  completedAt?: number;
  workerCompletedAt?: number;
  updatedAt?: number;
};

export type SupportWallet = {
  available: number;
  pending: number;
  credited: number;
  locked: number;
  lockedUntil: number | null;
  accountState: "none" | "pending" | "connected";
};

export type SupportContext = {
  accountId: string | null;
  /** True when the person works as a helper (VELIO Business) or has taken jobs. */
  isHelper: boolean;
  /** Role whose point of view the answer uses. Defaults from isHelper. */
  role?: "helper" | "customer";
  jobs: SupportJob[];
  wallet: SupportWallet;
  idVerified: boolean;
  idStatus?: string | null;
  now?: number;
};

export type AnswerTone = "ok" | "wait" | "warn" | "info";

export type AnswerJobRow = {
  id: string;
  title: string;
  /** Short status, e.g. "Betald", "Ej betald". */
  status: string;
  tone: AnswerTone;
  amountSek: number | null;
  role: "helper" | "customer";
  at: number;
};

export type SupportAnswer = {
  chip: SupportChipId;
  tone: AnswerTone;
  emoji: string;
  /** One short headline. */
  title: string;
  /** At most a few very short lines. */
  lines: string[];
  jobs: AnswerJobRow[];
  /** Show the payout account button. */
  payoutSetup?: boolean;
};

const PAID = new Set(["succeeded", "partially_refunded"]);

export function jobTitle(job: SupportJob) {
  const title = (job.title || job.text || "").trim();
  return title.length > 40 ? title.slice(0, 39).trimEnd() + "…" : title || "Jobb";
}

export function isPaid(job: SupportJob) {
  return PAID.has(job.paymentStatus || "");
}

function jobTime(job: SupportJob) {
  return job.paidAt || job.completedAt || job.workerCompletedAt || job.updatedAt || 0;
}

/** Wallet and VELIO Business always answer as a helper. A helper account also gets helper answers
 *  when the app opened on the customer homepage, unless the account is a customer only. */
export function supportRole(ctx: Pick<SupportContext, "role" | "isHelper" | "accountId" | "jobs">): "helper" | "customer" {
  if (ctx.role) return ctx.role;
  if (ctx.isHelper) return "helper";
  return ownJobs(ctx).some((item) => item.role === "helper") ? "helper" : "customer";
}

export function activeSupportRole(input: { accountMode: "customer" | "business"; entry?: SupportEntry; isHelperAccount: boolean }): "helper" | "customer" {
  if (input.entry === "wallet" || input.accountMode === "business") return "helper";
  return input.isHelperAccount ? "helper" : "customer";
}

export function jobRole(job: SupportJob, accountId: string | null): "helper" | "customer" | null {
  if (!accountId) return null;
  if (job.ownerId === accountId) return "customer";
  if (job.workerId === accountId || job.assignedWorkerId === accountId) return "helper";
  return null;
}

/** The user's own jobs (as customer or as helper), newest first. */
export function ownJobs(ctx: Pick<SupportContext, "accountId" | "jobs">): { job: SupportJob; role: "helper" | "customer" }[] {
  const seen = new Set<string>();
  const list: { job: SupportJob; role: "helper" | "customer" }[] = [];
  for (const job of ctx.jobs) {
    const role = jobRole(job, ctx.accountId);
    if (!role || seen.has(job.id)) continue;
    seen.add(job.id);
    list.push({ job, role });
  }
  return list.sort((a, b) => jobTime(b.job) - jobTime(a.job));
}

/** When the helper's money for this job can be withdrawn (ms), or null if unknown. */
export function withdrawableAt(job: SupportJob): number | null {
  if (job.releaseAt && job.releaseAt > 0) return job.releaseAt;
  if (job.paidAt && job.paidAt > 0) return job.paidAt + SUPPORT_HOLD_MS;
  return null;
}

export function clockLabel(ms: number, now = Date.now()) {
  const date = new Date(ms);
  const time = date.toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
  const sameDay = new Date(now).toDateString() === date.toDateString();
  if (sameDay) return `kl ${time}`;
  return `${date.toLocaleDateString("sv-SE", { day: "numeric", month: "short" })} ${time}`;
}

function minutesLeft(until: number, now: number) {
  return Math.max(1, Math.ceil((until - now) / 60000));
}

function kr(value: number) {
  return `${Math.round(value).toLocaleString("sv-SE")} kr`;
}

/** Status of one job from the helper's or the customer's side. */
export function jobPaymentState(job: SupportJob, role: "helper" | "customer", now = Date.now()): { status: string; tone: AnswerTone; detail: string } {
  const payment = job.paymentStatus || "";
  const payout = job.payoutStatus || "";
  const status = job.status || "";
  if (payment === "refunded") return { status: "Återbetald", tone: "warn", detail: role === "helper" ? "Kunden fick pengarna tillbaka." : "Pengarna gick tillbaka till dig." };
  if (payment === "disputed" || payment === "dispute_lost") return { status: "Tvist", tone: "warn", detail: "Betalningen är under utredning." };
  if (status === "cancelled" && !isPaid(job)) return { status: "Avbokat", tone: "info", detail: "Jobbet avbokades innan det betalades." };
  if (!isPaid(job)) {
    if (payment === "processing") return { status: "Behandlas", tone: "wait", detail: "Betalningen behandlas just nu." };
    if (payment === "failed") return { status: "Misslyckades", tone: "warn", detail: role === "helper" ? "Kundens betalning gick inte igenom." : "Din betalning gick inte igenom." };
    return {
      status: "Ej betald",
      tone: "wait",
      detail: role === "helper" ? "Kunden har inte betalat än. Pengarna kommer automatiskt när kunden betalar." : "Du har inte betalat det här jobbet än.",
    };
  }
  if (role === "customer") return { status: "Betald", tone: "ok", detail: "Din betalning kom fram." };
  if (payout === "reversed") return { status: "Återförd", tone: "warn", detail: "Utbetalningen fördes tillbaka." };
  if (payout === "on_hold") return { status: "Pausad", tone: "warn", detail: "Utbetalningen är pausad. Chatta med VELIO så kollar vi." };
  if (payout === "failed") return { status: "Fel", tone: "warn", detail: "Utbetalningen till ditt konto misslyckades." };
  if (payout === "paid" || payout === "completed") return { status: "På ditt konto", tone: "ok", detail: "Pengarna finns på ditt VELIO-konto." };
  const ready = withdrawableAt(job);
  if (ready && now < ready) {
    return { status: `Kan tas ut ${clockLabel(ready, now)}`, tone: "wait", detail: `Betald. Kan tas ut ${clockLabel(ready, now)} (om ${minutesLeft(ready, now)} min).` };
  }
  if (payout === "scheduled" && !ready) return { status: "På väg", tone: "wait", detail: "Betald. Pengarna kommer till ditt VELIO-konto inom 30 minuter." };
  return { status: "På ditt konto", tone: "ok", detail: "Betald. Pengarna finns på ditt VELIO-konto." };
}

function rows(list: { job: SupportJob; role: "helper" | "customer" }[], now: number, limit = 3): AnswerJobRow[] {
  return list.slice(0, limit).map(({ job, role }) => {
    const state = jobPaymentState(job, role, now);
    return {
      id: job.id,
      title: jobTitle(job),
      status: state.status,
      tone: state.tone,
      amountSek: typeof job.price === "number" && job.price > 0 ? job.price : null,
      role,
      at: jobTime(job),
    };
  });
}

function missingPayment(ctx: SupportContext, now: number): SupportAnswer {
  const mine = ownJobs(ctx);
  const helperJobs = mine.filter((item) => item.role === "helper");
  const asHelper = supportRole(ctx) === "helper";
  const list = asHelper ? helperJobs : mine.filter((item) => item.role === "customer");
  const base = { chip: "missing_payment" as const, jobs: rows(list, now) };
  if (!list.length) {
    return {
      ...base,
      tone: "info",
      emoji: "📭",
      title: asHelper ? "Ingen betalning än" : "Inga betalningar än",
      lines: asHelper ? ["Kunden har inte betalat än. Pengarna kommer automatiskt till ditt VELIO-konto när kunden betalar."] : ["Här syns dina jobb när du har bokat något."],
    };
  }
  const latest = list[0];
  const state = jobPaymentState(latest.job, latest.role, now);
  const wallet = ctx.wallet;
  const lines = [state.detail].filter(Boolean);
  if (latest.role === "helper" && isPaid(latest.job) && wallet.locked > 0 && wallet.lockedUntil && wallet.lockedUntil > now) {
    if (!lines.some((line) => line.includes("kan tas ut") || line.includes("Kan tas ut"))) lines.push(`${kr(wallet.locked)} kan tas ut ${clockLabel(wallet.lockedUntil, now)}.`);
  }
  if (latest.role === "helper" && isPaid(latest.job) && wallet.available > 0 && state.tone === "ok") lines.push(`${kr(wallet.available)} kan tas ut nu.`);
  const needsAccount = latest.role === "helper" && isPaid(latest.job) && wallet.accountState !== "connected";
  if (needsAccount) lines.push("Lägg till utbetalningskonto för att ta ut.");
  const unpaid = state.status === "Ej betald";
  const title = state.tone === "ok" ? "Betalningen har kommit" : unpaid ? "Ingen betalning än" : state.tone === "wait" ? "På väg" : state.status;
  return {
    ...base,
    tone: state.tone,
    emoji: state.tone === "ok" ? "✅" : state.tone === "wait" ? "⏳" : state.tone === "warn" ? "⚠️" : "ℹ️",
    title,
    lines,
    payoutSetup: needsAccount,
  };
}

function withdrawWhen(ctx: SupportContext, now: number): SupportAnswer {
  const wallet = ctx.wallet;
  const helperJobs = ownJobs(ctx).filter((item) => item.role === "helper");
  const rule = "30 min efter att kunden betalat. Betalningen är godkännandet.";
  if (supportRole(ctx) === "customer") {
    return { chip: "withdraw_when", tone: "info", emoji: "⏱️", title: "Gäller hjälpare", lines: ["Som kund betalar du i appen.", "Hjälparen kan ta ut pengarna 30 min efter att du betalat."], jobs: [] };
  }
  const lines: string[] = [rule];
  let tone: AnswerTone = "info";
  let emoji = "⏱️";
  let title = "Uttag efter 30 min";
  if (wallet.available > 0) {
    tone = "ok";
    emoji = "✅";
    title = `${kr(wallet.available)} att ta ut nu`;
  }
  if (wallet.locked > 0) {
    const until = wallet.lockedUntil && wallet.lockedUntil > now ? wallet.lockedUntil : null;
    lines.push(until ? `${kr(wallet.locked)} kan tas ut ${clockLabel(until, now)} (om ${minutesLeft(until, now)} min).` : `${kr(wallet.locked)} låst i 30 minuter.`);
    if (wallet.available <= 0) {
      tone = "wait";
      emoji = "⏳";
      title = until ? `Kan tas ut ${clockLabel(until, now)}` : "Kan tas ut om 30 min";
    }
  } else if (wallet.available <= 0) {
    const unpaid = helperJobs.find((item) => !isPaid(item.job) && item.job.status !== "cancelled");
    if (wallet.credited > 0 || wallet.pending > 0) {
      tone = "wait";
      emoji = "⏳";
      title = "På väg till ditt konto";
    } else if (unpaid) {
      tone = "wait";
      title = "Väntar på kundens betalning";
      lines.push("När kunden betalar startar de 30 minuterna.");
    } else {
      title = "Inget att ta ut än";
    }
  }
  const payoutSetup = wallet.accountState !== "connected";
  if (payoutSetup) lines.push("Lägg till utbetalningskonto för att ta ut.");
  return { chip: "withdraw_when", tone, emoji, title, lines, jobs: rows(helperJobs.filter((item) => isPaid(item.job)), now), payoutSetup };
}

function jobProblem(ctx: SupportContext, now: number): SupportAnswer {
  const role = ctx.role;
  const mine = ownJobs(ctx).filter((item) => !role || item.role === role);
  return {
    chip: "job_problem",
    tone: "info",
    emoji: "🧰",
    title: mine.length ? "Vilket jobb gäller det?" : "Inga jobb än",
    lines: mine.length ? ["Tryck på jobbet och skriv vad som hänt."] : [role === "customer" ? "Skriv här så hjälper vi dig med jobbet du bokat." : "Skriv här så hjälper vi dig med ditt uppdrag."],
    jobs: rows(mine, now, 5),
  };
}

function account(ctx: SupportContext): SupportAnswer {
  const status = ctx.idStatus || "";
  if (ctx.idVerified) return { chip: "account", tone: "ok", emoji: "✅", title: "ID verifierat", lines: ["Ditt konto är verifierat med BankID."], jobs: [] };
  if (status === "pending") return { chip: "account", tone: "wait", emoji: "⏳", title: "ID granskas", lines: ["Din ID-kontroll granskas. Vi säger till när den är klar."], jobs: [] };
  if (status === "canceled" || status === "requires_input") return { chip: "account", tone: "warn", emoji: "⚠️", title: "ID-kontrollen blev inte klar", lines: ["Gör ID-kontrollen igen från din profil."], jobs: [] };
  return { chip: "account", tone: "info", emoji: "🪪", title: "ID inte verifierat", lines: ["Gör ID-kontrollen med BankID från din profil."], jobs: [] };
}

/** Instant answer for a chip, or null when the chip goes straight to the chat ("Annat"). */
export function supportAnswer(chip: SupportChipId, ctx: SupportContext): SupportAnswer | null {
  const now = ctx.now ?? Date.now();
  if (chip === "missing_payment") return missingPayment(ctx, now);
  if (chip === "withdraw_when") return withdrawWhen(ctx, now);
  if (chip === "job_problem") return jobProblem(ctx, now);
  if (chip === "account") return account(ctx);
  return null;
}

export type SupportRef = { jobId?: string; paymentId?: string } | null | undefined;

/** Context the admin sees, e.g. "Jobb: abc123". */
export function contextTag(ref: SupportRef) {
  if (!ref) return "";
  if (ref.jobId) return `Jobb: ${ref.jobId}`;
  if (ref.paymentId) return `Betalning: ${ref.paymentId}`;
  return "";
}

/** Message text with the attached job/payment in front, so the admin sees it in the thread and the preview. */
export function withContext(text: string, ref: SupportRef) {
  const tag = contextTag(ref);
  const body = text.trim();
  if (!tag) return body;
  return body ? `📎 ${tag}\n${body}` : `📎 ${tag}`;
}

/** Unread admin replies: admin messages newer than the last time the user opened the thread. */
export function unreadSupportReplies(messages: { senderRole?: string; createdAtMs?: number }[], lastReadMs: number) {
  return messages.filter((message) => message.senderRole === "admin" && (message.createdAtMs ?? 0) > lastReadMs).length;
}
