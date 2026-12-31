"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronRight, Headphones, Paperclip, Send, X } from "lucide-react";
import { addDoc, collection, onSnapshot, query, serverTimestamp, where } from "firebase/firestore";
import { firebaseAuth, firebaseDb } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { useVelio } from "@/lib/velio/store";
import { normalizeWallet } from "@/lib/velio/wallet";
import { refreshWalletBalance } from "@/lib/velio/wallet-sync";
import { cn } from "@/lib/cn";
import {
  SUPPORT_CHIPS,
  contextTag,
  ownJobs,
  supportAnswer,
  supportChip,
  unreadSupportReplies,
  withContext,
  type AnswerJobRow,
  type AnswerTone,
  type SupportChipId,
  type SupportContext,
  type SupportEntry,
} from "@/lib/velio/support-answers";

export type SupportOpenOptions = {
  entry?: SupportEntry;
  chip?: SupportChipId;
  /** Free text from an older "Kontakta support" form: opens the chat with it as the draft. */
  draft?: string;
  jobId?: string;
  view?: "home" | "chat";
};

let opener: (options?: SupportOpenOptions | string) => void = () => undefined;

/** Opens "Chatta med VELIO". A string keeps the old openSupportSheet(topic) callers working. */
export function openSupportChat(options?: SupportOpenOptions) {
  opener(options);
}

export function openSupportSheet(topic?: string) {
  const text = (topic || "").trim();
  const chip = SUPPORT_CHIPS.find((item) => item.label === text || item.topic === text);
  if (chip) return opener({ chip: chip.id, entry: "chat" });
  if (!text || text === "Övrigt" || text === "Kundtjänst") return opener({ entry: "chat" });
  opener({ entry: "chat", draft: text, view: "chat" });
}

/* ───────────── unread admin replies (badge) ───────────── */

type SupportMessage = { id: string; senderRole: string; text: string; createdAtMs: number; pending?: boolean };
type SupportThread = { id: string; status: string; topic: string; jobId: string; updatedAtMs: number };

const READ_KEY = "velio-support-read:";
const readListeners = new Set<() => void>();

function lastRead(uid: string) {
  try {
    return Number(localStorage.getItem(READ_KEY + uid) || 0) || 0;
  } catch {
    return 0;
  }
}

function markRead(uid: string) {
  try {
    localStorage.setItem(READ_KEY + uid, String(Date.now()));
  } catch {
    // Private mode: the badge just stays.
  }
  readListeners.forEach((listener) => listener());
}

function millis(value: unknown) {
  const stamp = value as { toMillis?: () => number } | undefined;
  return stamp && typeof stamp.toMillis === "function" ? stamp.toMillis() : 0;
}

function useSupportThreads(uid: string | null) {
  const [threads, setThreads] = useState<SupportThread[]>([]);
  useEffect(() => {
    if (!uid) {
      setThreads([]);
      return;
    }
    return onSnapshot(
      query(collection(firebaseDb(), "supportThreads"), where("customerId", "==", uid)),
      (snap) => {
        const list = snap.docs.map((item) => {
          const data = item.data();
          return {
            id: item.id,
            status: String(data.status || "open"),
            topic: String(data.topic || ""),
            jobId: String(data.jobId || ""),
            updatedAtMs: millis(data.lastMessageAt) || millis(data.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        setThreads(list);
      },
      () => setThreads([]),
    );
  }, [uid]);
  return threads;
}

function useThreadMessages(threadId: string | null) {
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  useEffect(() => {
    if (!threadId) {
      setMessages([]);
      return;
    }
    return onSnapshot(
      collection(firebaseDb(), "supportThreads", threadId, "messages"),
      (snap) => {
        const list = snap.docs.map((item) => {
          const data = item.data();
          return { id: item.id, senderRole: String(data.senderRole || "customer"), text: String(data.text || ""), createdAtMs: millis(data.createdAt) || Date.now() };
        });
        list.sort((a, b) => a.createdAtMs - b.createdAtMs);
        setMessages(list);
      },
      () => undefined,
    );
  }, [threadId]);
  return messages;
}

function pickThread(threads: SupportThread[]) {
  return threads.find((thread) => thread.status !== "closed") ?? threads[0] ?? null;
}

/** Unread replies from VELIO, for badges on the profile, help and saldo screens. */
export function useSupportUnread() {
  const loggedIn = useVelio((state) => state.loggedIn);
  const accountId = useVelio((state) => state.accountId);
  const uid = loggedIn ? accountId : null;
  const threads = useSupportThreads(uid);
  const thread = pickThread(threads);
  const messages = useThreadMessages(thread?.id ?? null);
  const [, bump] = useState(0);
  useEffect(() => {
    const listener = () => bump((n) => n + 1);
    readListeners.add(listener);
    return () => {
      readListeners.delete(listener);
    };
  }, []);
  if (!uid) return 0;
  return unreadSupportReplies(messages, lastRead(uid));
}

export function SupportBadge({ className }: { className?: string }) {
  const unread = useSupportUnread();
  if (!unread) return null;
  return (
    <span className={cn("grid min-w-5 place-items-center rounded-full bg-[#DC2626] px-1.5 text-[0.75rem] font-bold text-white", className)} aria-label={`${unread} nya svar från VELIO`}>
      {unread}
    </span>
  );
}

/** Row used on the profile, settings and help screens. */
export function SupportEntryRow({ entry, className }: { entry: SupportEntry; className?: string }) {
  return (
    <button
      type="button"
      onClick={() => openSupportChat({ entry })}
      className={cn("flex min-h-14 w-full items-center gap-3 rounded-[1.4rem] bg-[#111111] px-4 py-3 text-left text-white transition active:scale-[0.98]", className)}
    >
      <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-white/12">
        <Headphones className="size-5" />
        <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-[#111111] bg-[#22C55E]" />
      </span>
      <span className="min-w-0 flex-1 text-[1.0625rem] font-semibold">Chatta med VELIO</span>
      <SupportBadge />
      <ChevronRight className="size-5 shrink-0 text-white/70" />
    </button>
  );
}

/* ───────────── demo data for screenshots (localhost only) ───────────── */

const DEMO_NOW = Date.now();
const demoThreads: SupportThread[] = [{ id: "demo", status: "pending", topic: "Betalning saknas", jobId: "job_demo_1", updatedAtMs: DEMO_NOW }];
const demoMessages: SupportMessage[] = [
  { id: "d1", senderRole: "customer", text: "📎 Jobb: job_demo_1\nVarför kom ingen betalning? Jag gjorde klart städningen igår.", createdAtMs: DEMO_NOW - 40 * 60000 },
  { id: "d2", senderRole: "admin", text: "Hej! Vi kollar det nu. Kunden betalade 14:05, så pengarna kommer till ditt VELIO-konto.", createdAtMs: DEMO_NOW - 12 * 60000 },
  { id: "d3", senderRole: "customer", text: "Tack! 🙏", createdAtMs: DEMO_NOW - 10 * 60000 },
];

function demoAllowed() {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return (host === "localhost" || host === "127.0.0.1") && new URLSearchParams(window.location.search).get("supportDemo") === "1";
}

/* ───────────── host ───────────── */

type View = "home" | "answer" | "chat" | "thanks";

const TONE: Record<AnswerTone, { bg: string; fg: string; dot: string }> = {
  ok: { bg: "bg-[#E8F8EE]", fg: "text-[#15803D]", dot: "bg-[#22C55E]" },
  wait: { bg: "bg-[#FEF3C7]", fg: "text-[#B45309]", dot: "bg-[#F59E0B]" },
  warn: { bg: "bg-[#FEE2E2]", fg: "text-[#DC2626]", dot: "bg-[#EF4444]" },
  info: { bg: "bg-[#EDF2FF]", fg: "text-[#0052FF]", dot: "bg-[#0052FF]" },
};

function timeLabel(ms: number) {
  return new Date(ms).toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
}

/** Localhost-only preview of the entry points, for screenshots with demo data. */
function SupportEntryDemo() {
  return (
    <div className="absolute inset-0 z-[70] overflow-y-auto bg-[#FAF8F5] px-4 pt-6 pb-8">
      <p className="mb-2 px-1 text-[0.8125rem] font-semibold tracking-wide text-[#6B7280]">PROFIL</p>
      <div className="overflow-hidden rounded-[1.4rem] border border-[#ECEEF1] bg-white">
        <div className="flex items-center gap-3 px-4 py-3.5"><span>🎧</span><span className="flex-1 text-[1rem] font-semibold">Chatta med VELIO</span><span className="grid min-w-5 place-items-center rounded-full bg-[#DC2626] px-1.5 text-[0.75rem] font-bold text-white">1</span><span className="text-[#9CA3AF]">›</span></div>
        <div className="flex items-center gap-3 border-t border-[#ECEEF1] px-4 py-3.5"><span>❔</span><span className="flex-1 text-[1rem]">Hjälp och support</span><span className="text-[#9CA3AF]">›</span></div>
      </div>
      <p className="mt-5 mb-2 px-1 text-[0.8125rem] font-semibold tracking-wide text-[#6B7280]">HJÄLP OCH SUPPORT</p>
      <SupportEntryRow entry="help" />
      <p className="mt-5 mb-2 px-1 text-[0.8125rem] font-semibold tracking-wide text-[#6B7280]">UTBETALNINGAR</p>
      <section className="rounded-[1.5rem] bg-[#111111] px-5 py-5 text-white">
        <div className="grid grid-cols-2 gap-4">
          <div><p className="text-[0.8125rem] font-semibold text-white/65">Saldo</p><p className="mt-1 text-[2rem] leading-none font-extrabold tabular-nums">830 kr</p></div>
          <div><p className="text-[0.8125rem] font-semibold text-white/65">Tillgängligt att ta ut</p><p className="mt-1 text-[2rem] leading-none font-extrabold tabular-nums">380 kr</p></div>
        </div>
      </section>
      <button type="button" onClick={() => openSupportChat({ entry: "wallet" })} className="mt-4 flex min-h-14 w-full items-center gap-3 rounded-[1.3rem] border border-[#ECEEF1] bg-white px-4 py-3 text-left">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#FEF3C7] text-[1.25rem]">💸</span>
        <span className="min-w-0 flex-1 text-[1rem] font-semibold">Saknar du en betalning?</span>
        <span aria-hidden className="text-[#9CA3AF]">›</span>
      </button>
    </div>
  );
}

export function SupportHost() {
  const loggedIn = useVelio((state) => state.loggedIn);
  const accountId = useVelio((state) => state.accountId);
  const accountMode = useVelio((state) => state.accountMode);
  const listing = useVelio((state) => state.listing);
  const posted = useVelio((state) => state.posted);
  const storedWallet = useVelio((state) => state.wallet);
  const idVerified = useVelio((state) => state.idVerified);
  const idStatus = useVelio((state) => state.idStatus);
  const go = useVelio((state) => state.go);
  const showToast = useVelio((state) => state.showToast);

  const [open, setOpen] = useState(false);
  const [demo, setDemo] = useState(false);
  const [entryDemo, setEntryDemo] = useState(false);
  const [view, setView] = useState<View>("home");
  const [chip, setChip] = useState<SupportChipId | null>(null);
  const [draft, setDraft] = useState("");
  const [attached, setAttached] = useState<{ jobId?: string; paymentId?: string; title?: string } | null>(null);
  const [local, setLocal] = useState<SupportMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const uid = loggedIn ? accountId : null;
  const liveThreads = useSupportThreads(open && !demo ? uid : null);
  const threads = demo ? demoThreads : liveThreads;
  const current = threadId ? threads.find((thread) => thread.id === threadId) ?? pickThread(threads) : pickThread(threads);
  const liveMessages = useThreadMessages(open && !demo ? current?.id ?? null : null);
  const messages = demo ? [...demoMessages, ...local] : [...liveMessages, ...local.filter((item) => !liveMessages.some((live) => live.senderRole === item.senderRole && live.text === item.text))];

  useEffect(() => {
    opener = (options) => {
      const opts: SupportOpenOptions = typeof options === "string" ? { draft: options } : options || {};
      const isDemo = demoAllowed();
      setDemo(isDemo);
      setThreadId(null);
      setLocal([]);
      setAttached(opts.jobId ? { jobId: opts.jobId } : null);
      setDraft(opts.draft || "");
      if (opts.view === "chat" || opts.draft) {
        setChip(null);
        setView("chat");
      } else if (opts.chip) {
        setChip(opts.chip);
        setView(opts.chip === "other" ? "chat" : "answer");
      } else if (opts.entry === "wallet") {
        setChip("missing_payment");
        setView("answer");
      } else {
        setChip(null);
        setView("home");
      }
      setOpen(true);
      if (!isDemo) void refreshWalletBalance();
    };
    if (demoAllowed()) {
      const step = new URLSearchParams(window.location.search).get("supportView");
      const chipParam = new URLSearchParams(window.location.search).get("supportChip") as SupportChipId | null;
      setDemo(true);
      setChip(chipParam || "missing_payment");
      setView(step === "chat" ? "chat" : step === "answer" ? "answer" : "home");
      setOpen(step !== "entry");
      setEntryDemo(step === "entry");
    }
    return () => {
      opener = () => undefined;
    };
  }, []);

  useEffect(() => {
    if (open && view === "chat" && uid && !demo) markRead(uid);
  }, [open, view, uid, demo, liveMessages.length]);

  useEffect(() => {
    const list = scrollRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, view]);

  const wallet = normalizeWallet(storedWallet);
  const ctx: SupportContext = useMemo(() => {
    if (demo) {
      return {
        accountId: "demo-helper",
        isHelper: true,
        idVerified: true,
        now: DEMO_NOW,
        wallet: { available: 0, pending: 0, credited: 450, locked: 450, lockedUntil: DEMO_NOW + 18 * 60000, accountState: "connected" },
        jobs: [
          { id: "job_demo_1", title: "Städning 3 rum", ownerId: "kund-1", workerId: "demo-helper", status: "completed", paymentStatus: "succeeded", payoutStatus: "scheduled", price: 450, paidAt: DEMO_NOW - 12 * 60000 },
          { id: "job_demo_2", title: "Fönsterputs", ownerId: "kund-2", workerId: "demo-helper", status: "assigned", paymentStatus: "requires_payment", price: 300, updatedAt: DEMO_NOW - 26 * 3600000 },
          { id: "job_demo_3", title: "Gräsklippning", ownerId: "kund-3", workerId: "demo-helper", status: "completed", paymentStatus: "succeeded", payoutStatus: "paid", price: 380, paidAt: DEMO_NOW - 3 * 86400000 },
        ],
      };
    }
    const isHelper = accountMode === "business" || Boolean(listing) || posted.some((job) => accountId && (job.workerId === accountId || job.assignedWorkerId === accountId));
    return {
      accountId,
      isHelper,
      jobs: posted,
      idVerified,
      idStatus,
      wallet: { available: wallet.available, pending: wallet.pending, credited: wallet.credited, locked: wallet.locked, lockedUntil: wallet.lockedUntil, accountState: wallet.account.state },
    };
  }, [demo, accountId, accountMode, listing, posted, idVerified, idStatus, wallet.available, wallet.pending, wallet.credited, wallet.locked, wallet.lockedUntil, wallet.account.state]);

  const answer = chip ? supportAnswer(chip, ctx) : null;
  const unread = uid && !demo ? unreadSupportReplies(liveMessages.length ? liveMessages : [], lastRead(uid)) : demo ? 1 : 0;
  const hasThread = Boolean(current) || local.length > 0;
  const attachable = ownJobs(ctx).slice(0, 6);

  if (entryDemo && demo) return <SupportEntryDemo />;
  if (!open || (!loggedIn && !demo)) return null;

  const close = () => setOpen(false);

  const startChat = (withJob?: AnswerJobRow) => {
    if (withJob) setAttached({ jobId: withJob.id, title: withJob.title });
    if (!draft && chip && chip !== "other") setDraft(supportChip(chip)?.label || "");
    setView("chat");
  };

  const send = async () => {
    const body = draft.trim();
    if (body.length < 1 || sending) return;
    const text = withContext(body, attached).slice(0, 4000);
    const topic = supportChip(chip)?.topic || "Övrigt";
    setSending(true);
    const optimistic: SupportMessage = { id: `local-${Date.now()}`, senderRole: "customer", text, createdAtMs: Date.now(), pending: true };
    setLocal((items) => [...items, optimistic]);
    setDraft("");
    if (demo) {
      setSending(false);
      return;
    }
    const user = firebaseAuth().currentUser;
    if (!user) {
      showToast("Logga in igen");
      setSending(false);
      return;
    }
    try {
      const base = paymentsApiBase();
      const existing = current && current.status !== "closed" ? current : null;
      if (base) {
        const token = await user.getIdToken();
        const url = existing ? `${base}/api/support/threads/${encodeURIComponent(existing.id)}/messages` : `${base}/api/support/threads`;
        const response = await fetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ text, topic, jobId: attached?.jobId || "", paymentId: attached?.paymentId || "" }),
        });
        if (!response.ok) throw new Error("api");
        const data = (await response.json().catch(() => ({}))) as { id?: string };
        if (data.id) setThreadId(data.id);
      } else if (existing) {
        await addDoc(collection(firebaseDb(), "supportThreads", existing.id, "messages"), { senderId: user.uid, senderRole: "customer", text, createdAt: serverTimestamp() });
      } else {
        const ref = await addDoc(collection(firebaseDb(), "supportThreads"), {
          customerId: user.uid,
          participantIds: [user.uid],
          status: "open",
          topic: topic.slice(0, 80),
          ...(attached?.jobId ? { jobId: attached.jobId.slice(0, 128) } : {}),
          lastMessagePreview: text.slice(0, 140),
          lastMessageAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await addDoc(collection(firebaseDb(), "supportThreads", ref.id, "messages"), { senderId: user.uid, senderRole: "customer", text, createdAt: serverTimestamp() });
        setThreadId(ref.id);
      }
    } catch {
      setLocal((items) => items.filter((item) => item.id !== optimistic.id));
      setDraft(body);
      showToast("Meddelandet kunde inte skickas");
    } finally {
      setSending(false);
    }
  };

  const back = () => {
    if (view === "home") return close();
    if (view === "chat" && chip && chip !== "other") return setView("answer");
    setView("home");
  };

  return (
    <div className="absolute inset-0 z-[70] flex flex-col bg-[#FAF8F5]" style={{ animation: "velio-fade-in 160ms ease-out" }} role="dialog" aria-label="Chatta med VELIO">
      {/* Header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-[#ECEEF1] bg-white px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        <button type="button" aria-label={view === "home" ? "Stäng" : "Tillbaka"} onClick={back} className="grid size-10 place-items-center rounded-full active:bg-[#F3F4F6]">
          {view === "home" ? <X className="size-5" /> : <ArrowLeft className="size-5" />}
        </button>
        <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-[#111111] text-white">
          <Headphones className="size-5" />
          <span className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-white bg-[#22C55E]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[1.0625rem] font-bold text-[#0B0B0C]">VELIO Support</p>
          <p className="truncate text-[0.8125rem] text-[#15803D]">● Svarar oftast samma dag</p>
        </div>
        {view !== "home" ? (
          <button type="button" aria-label="Stäng" onClick={close} className="grid size-10 place-items-center rounded-full active:bg-[#F3F4F6]">
            <X className="size-5" />
          </button>
        ) : null}
      </div>

      {view === "home" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-5 pb-8">
          <div className="flex flex-col items-center text-center" style={{ animation: "velio-fade-up 260ms ease-out" }}>
            <span className="grid size-16 place-items-center rounded-full bg-[#111111] text-white shadow-[0_10px_24px_rgba(17,17,17,0.18)]">
              <Headphones className="size-8" />
            </span>
            <h2 className="mt-3 text-[1.5rem] font-extrabold tracking-[-0.02em]">Chatta med VELIO</h2>
          </div>

          {hasThread ? (
            <button
              type="button"
              onClick={() => setView("chat")}
              className="mt-5 flex w-full items-center gap-3 rounded-[1.3rem] border border-[#E6E1DB] bg-white px-4 py-3 text-left active:scale-[0.99]"
              style={{ animation: "velio-fade-up 300ms ease-out" }}
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#EDF2FF] text-[1.25rem]">💬</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[1rem] font-semibold">Ditt ärende</span>
                <span className="block truncate text-[0.8125rem] text-[#5C534C]">{current?.status === "closed" ? "Stängt" : current?.topic || "Öppet"}</span>
              </span>
              {unread ? <span className="grid min-w-5 place-items-center rounded-full bg-[#DC2626] px-1.5 text-[0.75rem] font-bold text-white">{unread}</span> : null}
              <ChevronRight className="size-5 text-[#9CA3AF]" />
            </button>
          ) : null}

          <div className="mt-5 grid grid-cols-2 gap-2.5">
            {SUPPORT_CHIPS.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setChip(item.id);
                  setAttached(null);
                  if (item.id === "other") {
                    setDraft("");
                    setView("chat");
                  } else setView("answer");
                }}
                className={cn(
                  "flex min-h-[5.5rem] flex-col items-start justify-between rounded-[1.3rem] border border-[#E6E1DB] bg-white p-3.5 text-left transition active:scale-[0.97]",
                  item.id === "other" && "col-span-2 min-h-14 flex-row items-center justify-start gap-3",
                )}
                style={{ animation: `velio-fade-up 320ms ease-out ${index * 40}ms both` }}
              >
                <span className="text-[1.6rem] leading-none">{item.emoji}</span>
                <span className="text-[0.9375rem] leading-tight font-semibold text-[#0B0B0C]">{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {view === "answer" && answer ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-4">
            <div className="flex justify-end">
              <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-[#111111] px-3.5 py-2.5 text-[1rem] text-white">{supportChip(chip)?.label}</div>
            </div>
            <div className="mt-3 flex items-end gap-2" style={{ animation: "velio-fade-up 260ms ease-out" }}>
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#111111] text-white">
                <Headphones className="size-4" />
              </span>
              <div className="min-w-0 flex-1 rounded-2xl rounded-bl-sm border border-[#ECEEF1] bg-white p-3.5 shadow-[0_4px_14px_rgba(17,17,17,0.05)]">
                <div className="flex items-center gap-3">
                  <span className={cn("grid size-11 shrink-0 place-items-center rounded-full text-[1.4rem]", TONE[answer.tone].bg)} style={{ animation: "velio-scale-in 320ms ease-out" }}>
                    {answer.emoji}
                  </span>
                  <p className={cn("min-w-0 text-[1.125rem] leading-tight font-extrabold", TONE[answer.tone].fg)}>{answer.title}</p>
                </div>
                {answer.lines.length ? (
                  <ul className="mt-3 space-y-1.5">
                    {answer.lines.map((line) => (
                      <li key={line} className="text-[0.9375rem] leading-snug text-[#0B0B0C]">
                        {line}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {answer.jobs.length ? (
                  <ul className="mt-3 space-y-1.5">
                    {answer.jobs.map((job) => (
                      <li key={job.id}>
                        <button
                          type="button"
                          onClick={() => startChat(job)}
                          className={cn(
                            "flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left active:scale-[0.99]",
                            attached?.jobId === job.id ? "border-[#111111] bg-[#F7F8FA]" : "border-[#ECEEF1] bg-[#FAFAFA]",
                          )}
                        >
                          <span className={cn("size-2.5 shrink-0 rounded-full", TONE[job.tone].dot)} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[0.9375rem] font-semibold">{job.title}</span>
                            <span className={cn("block truncate text-[0.8125rem] font-medium", TONE[job.tone].fg)}>{job.status}</span>
                          </span>
                          {job.amountSek ? <span className="shrink-0 text-[0.9375rem] font-bold tabular-nums">{job.amountSek.toLocaleString("sv-SE")} kr</span> : null}
                          <Paperclip className="size-4 shrink-0 text-[#9CA3AF]" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {answer.payoutSetup ? (
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      go("wallet");
                    }}
                    className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full border border-[#111111] text-[0.9375rem] font-semibold"
                  >
                    🏦 Utbetalningskonto
                  </button>
                ) : null}
              </div>
            </div>
          </div>
          <div className="shrink-0 border-t border-[#ECEEF1] bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" style={{ animation: "velio-fade-up 300ms ease-out 120ms both" }}>
            <p className="mb-2 text-center text-[0.9375rem] font-semibold text-[#5C534C]">Fick du svar?</p>
            <div className="grid grid-cols-[1fr_1.6fr] gap-2">
              <button type="button" onClick={() => setView("thanks")} className="flex h-12 items-center justify-center gap-1.5 rounded-full border-2 border-[#111111] text-[1rem] font-bold active:scale-[0.98]">
                <Check className="size-4" /> Ja
              </button>
              <button type="button" onClick={() => startChat()} className="flex h-12 items-center justify-center gap-2 rounded-full bg-[#111111] text-[1rem] font-bold text-white active:scale-[0.98]">
                <Headphones className="size-4" /> Chatta med VELIO
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {view === "thanks" ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center" style={{ animation: "velio-scale-in 260ms ease-out" }}>
          <span className="grid size-20 place-items-center rounded-full bg-[#E8F8EE] text-[#15803D]">
            <Check className="size-10" />
          </span>
          <p className="mt-4 text-[1.25rem] font-extrabold">Vad bra!</p>
          <button type="button" onClick={close} className="mt-6 h-12 w-full max-w-xs rounded-full bg-[#111111] text-[1rem] font-bold text-white">
            Klart
          </button>
        </div>
      ) : null}

      {view === "chat" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4">
            {messages.length === 0 ? (
              <div className="flex flex-col items-center pt-8 text-center" style={{ animation: "velio-fade-up 260ms ease-out" }}>
                <span className="grid size-14 place-items-center rounded-full bg-[#111111] text-white">
                  <Headphones className="size-7" />
                </span>
                <p className="mt-3 text-[1.0625rem] font-bold">Skriv till VELIO</p>
              </div>
            ) : null}
            {messages.map((message) => {
              const mine = message.senderRole !== "admin";
              return (
                <div key={message.id} className={cn("flex items-end gap-2", mine ? "justify-end" : "justify-start")} style={{ animation: "velio-fade-up 200ms ease-out" }}>
                  {!mine ? (
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#111111] text-white">
                      <Headphones className="size-3.5" />
                    </span>
                  ) : null}
                  <div className={cn("max-w-[80%] rounded-2xl px-3.5 py-2.5 text-[1rem] leading-snug", mine ? "rounded-br-sm bg-[#111111] text-white" : "rounded-bl-sm bg-[#F3F4F6] text-[#0B0B0C]", message.pending && "opacity-70")}>
                    {!mine ? <p className="mb-0.5 text-[0.75rem] font-bold text-[#0052FF]">VELIO</p> : null}
                    <p className="whitespace-pre-line [overflow-wrap:anywhere]">{message.text}</p>
                    <p className={cn("mt-0.5 text-right text-[0.75rem]", mine ? "text-white/65" : "text-[#6B7280]")}>{timeLabel(message.createdAtMs)}</p>
                  </div>
                </div>
              );
            })}
            {current?.status === "closed" && messages.length ? <p className="text-center text-[0.8125rem] text-[#6B7280]">Ärendet är stängt. Skriv igen för att öppna ett nytt.</p> : null}
          </div>

          {/* Attach a job */}
          <div className="shrink-0 border-t border-[#ECEEF1] bg-white">
            {attached ? (
              <div className="flex items-center gap-2 px-3 pt-2">
                <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-[#EDF2FF] px-3 py-1 text-[0.8125rem] font-semibold text-[#0052FF]">
                  <Paperclip className="size-3.5 shrink-0" />
                  <span className="truncate">{attached.title || contextTag(attached)}</span>
                </span>
                <button type="button" aria-label="Ta bort jobbet" onClick={() => setAttached(null)} className="grid size-7 place-items-center rounded-full bg-[#F3F4F6]">
                  <X className="size-3.5" />
                </button>
              </div>
            ) : attachable.length ? (
              <div className="flex flex-wrap gap-2 px-3 pt-2">
                {attachable.slice(0, 4).map(({ job }) => (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setAttached({ jobId: job.id, title: (job.title || job.text || "Jobb").slice(0, 40) })}
                    className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-[#E5E7EB] bg-white px-3 text-[0.8125rem] font-semibold"
                  >
                    <Paperclip className="size-3.5" />
                    <span className="max-w-[9rem] truncate">{(job.title || job.text || "Jobb").slice(0, 28)}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <form
              className="flex items-center gap-2 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Skriv ett meddelande"
                aria-label="Meddelande till VELIO"
                className="min-w-0 flex-1 rounded-full bg-[#F3F4F6] px-4 py-2.5 text-[max(16px,1.0625rem)] text-[#0B0B0C] outline-none placeholder:text-[#5B6168]"
              />
              <button type="submit" aria-label="Skicka" disabled={!draft.trim() || sending} className="grid size-10 shrink-0 place-items-center rounded-full bg-[#111111] text-white transition-opacity disabled:opacity-35">
                <Send className="size-[18px]" />
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
