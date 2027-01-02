"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Banknote, Briefcase, ChevronRight, Clock, Headphones, Paperclip, Send, ShieldCheck, X } from "lucide-react";
import { addDoc, collection, onSnapshot, query, serverTimestamp, where } from "firebase/firestore";
import { firebaseAuth, firebaseDb } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { ownBusiness, useVelio } from "@/lib/velio/store";
import { normalizeWallet } from "@/lib/velio/wallet";
import { refreshWalletBalance } from "@/lib/velio/wallet-sync";
import { cn } from "@/lib/cn";
import {
  SUPPORT_CHIPS,
  activeSupportRole,
  contextTag,
  ownJobs,
  supportAnswer,
  supportChip,
  unreadSupportReplies,
  withContext,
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

function useSupportThreads(uid: string | null, onLoaded?: (uid: string) => void) {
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
        onLoaded?.(uid);
      },
      () => {
        setThreads([]);
        onLoaded?.(uid);
      },
    );
  }, [uid, onLoaded]);
  return threads;
}

function useThreadMessages(threadId: string | null, onLoaded?: (id: string) => void) {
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
        onLoaded?.(threadId);
      },
      () => onLoaded?.(threadId),
    );
  }, [threadId, onLoaded]);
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

const TONE: Record<AnswerTone, { bg: string; fg: string }> = {
  ok: { bg: "bg-[#E8F8EE]", fg: "text-[#15803D]" },
  wait: { bg: "bg-[#FEF3C7]", fg: "text-[#B45309]" },
  warn: { bg: "bg-[#FEE2E2]", fg: "text-[#DC2626]" },
  info: { bg: "bg-[#EDF2FF]", fg: "text-[#0052FF]" },
};

const SUGGESTIONS = [
  { id: "missing_payment" as const, icon: Banknote, color: "bg-[#E8F8EE] text-[#15803D]" },
  { id: "withdraw_when" as const, icon: Clock, color: "bg-[#FEF3C7] text-[#B45309]" },
  { id: "job_problem" as const, icon: Briefcase, color: "bg-[#F3E8FF] text-[#7E22CE]" },
  { id: "account" as const, icon: ShieldCheck, color: "bg-[#EDF2FF] text-[#0052FF]" },
];

function timeLabel(ms: number) {
  return new Date(ms).toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
}

/** Local quick questions and automatic answers. Never written to the support ticket. */
type AutoMessage = { id: string; kind: "question" | "answer"; chip: SupportChipId; role: "helper" | "customer"; createdAtMs: number };
const AUTO_KEY = "velio-support-auto:";

function readAuto(uid: string | null): AutoMessage[] {
  if (!uid) return [];
  try {
    const value = JSON.parse(localStorage.getItem(AUTO_KEY + uid) || "[]");
    return Array.isArray(value) ? value.filter((item) => item && typeof item.id === "string" && supportChip(item.chip) && typeof item.createdAtMs === "number") : [];
  } catch {
    return [];
  }
}

function writeAuto(uid: string | null, list: AutoMessage[]) {
  if (!uid) return;
  try {
    localStorage.setItem(AUTO_KEY + uid, JSON.stringify(list.slice(-30)));
  } catch {
    // Private mode: the automatic answers last until the chat closes.
  }
}

function appendAuto(list: AutoMessage[], chip: SupportChipId, role: "helper" | "customer") {
  const now = Date.now();
  const key = now + "-" + Math.random().toString(36).slice(2, 8);
  return [
    ...list,
    { id: "auto-q-" + key, kind: "question" as const, chip, role, createdAtMs: now },
    { id: "auto-a-" + key, kind: "answer" as const, chip, role, createdAtMs: now + 1 },
  ].slice(-30);
}

export function SupportHost() {
  const loggedIn = useVelio((state) => state.loggedIn);
  const accountId = useVelio((state) => state.accountId);
  const accountMode = useVelio((state) => state.accountMode);
  const listing = useVelio((state) => state.listing);
  const directory = useVelio((state) => state.directory);
  const posted = useVelio((state) => state.posted);
  const storedWallet = useVelio((state) => state.wallet);
  const idVerified = useVelio((state) => state.idVerified);
  const idStatus = useVelio((state) => state.idStatus);
  const showToast = useVelio((state) => state.showToast);

  const [open, setOpen] = useState(false);
  const [demo, setDemo] = useState(false);
  const [demoMode, setDemoMode] = useState({ history: false, customer: false });
  const [entry, setEntry] = useState<SupportEntry>("other");
  const [chip, setChip] = useState<SupportChipId | null>(null);
  const [draft, setDraft] = useState("");
  const [attached, setAttached] = useState<{ jobId?: string; paymentId?: string; title?: string } | null>(null);
  const [picker, setPicker] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [local, setLocal] = useState<SupportMessage[]>([]);
  const [auto, setAuto] = useState<AutoMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [loadedThreadsFor, setLoadedThreadsFor] = useState<string | null>(null);
  const [loadedMessagesFor, setLoadedMessagesFor] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const uid = loggedIn ? accountId : null;
  const liveThreads = useSupportThreads(open && !demo ? uid : null, setLoadedThreadsFor);
  const threads = demo ? (demoMode.history ? demoThreads : []) : liveThreads;
  const current = threadId ? threads.find((thread) => thread.id === threadId) ?? pickThread(threads) : pickThread(threads);
  const liveMessages = useThreadMessages(open && !demo ? current?.id ?? null : null, setLoadedMessagesFor);
  const loading = !demo && Boolean(uid) && (loadedThreadsFor !== uid || (current ? loadedMessagesFor !== current.id : false));

  const wallet = normalizeWallet(storedWallet);
  const hasHelperJobs = posted.some((job) => accountId && job.ownerId !== accountId && (job.workerId === accountId || job.assignedWorkerId === accountId));
  const isHelperAccount = accountMode === "business" || Boolean(listing) || Boolean(ownBusiness({ accountId, directory, loggedIn })) || hasHelperJobs;
  const role = activeSupportRole({ accountMode, entry, isHelperAccount });

  const ctx: SupportContext = useMemo(() => {
    if (demo) {
      if (demoMode.customer) {
        return {
          accountId: "demo-customer",
          isHelper: false,
          role: "customer",
          idVerified: true,
          now: DEMO_NOW,
          wallet: { available: 0, pending: 0, credited: 0, locked: 0, lockedUntil: null, accountState: "none" },
          jobs: [{ id: "job_demo_c", title: "Plantering av träd", ownerId: "demo-customer", workerId: "demo-helper", status: "assigned", paymentStatus: "requires_payment", price: 300, updatedAt: DEMO_NOW }],
        };
      }
      return {
        accountId: "demo-helper",
        isHelper: true,
        role: "helper",
        idVerified: true,
        now: DEMO_NOW,
        wallet: { available: 0, pending: 0, credited: 0, locked: 0, lockedUntil: null, accountState: "connected" },
        jobs: [
          { id: "job_demo_1", title: "Städning 3 rum", ownerId: "kund-1", workerId: "demo-helper", status: "worker_completed", paymentStatus: "requires_payment", price: 450, updatedAt: DEMO_NOW - 12 * 60000 },
          { id: "job_demo_2", title: "Fönsterputs", ownerId: "kund-2", workerId: "demo-helper", status: "completed", paymentStatus: "succeeded", payoutStatus: "paid", price: 300, paidAt: DEMO_NOW - 26 * 3600000 },
        ],
      };
    }
    return {
      accountId,
      isHelper: isHelperAccount,
      role,
      jobs: posted,
      idVerified,
      idStatus,
      wallet: { available: wallet.available, pending: wallet.pending, credited: wallet.credited, locked: wallet.locked, lockedUntil: wallet.lockedUntil, accountState: wallet.account.state },
    };
  }, [demo, demoMode.customer, accountId, isHelperAccount, role, posted, idVerified, idStatus, wallet.available, wallet.pending, wallet.credited, wallet.locked, wallet.lockedUntil, wallet.account.state]);

  useEffect(() => {
    opener = (options) => {
      const opts: SupportOpenOptions = typeof options === "string" ? { draft: options } : options || {};
      const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
      const isDemo = demoAllowed();
      const state = useVelio.getState();
      const nextEntry = opts.entry || "other";
      setDemo(isDemo);
      setDemoMode({ history: isDemo && params.get("supportView") === "chat", customer: isDemo && params.get("supportRole") === "customer" });
      setEntry(nextEntry);
      setThreadId(null);
      setLocal([]);
      setPicker(false);
      setShowSuggestions(false);
      setAttached(opts.jobId ? { jobId: opts.jobId } : null);
      setDraft(opts.draft || "");
      const initial = opts.entry === "wallet" ? "missing_payment" : opts.chip && opts.chip !== "other" ? opts.chip : null;
      let stored = isDemo ? [] : readAuto(state.accountId);
      if (initial) {
        const helperAccount =
          state.accountMode === "business" ||
          Boolean(state.listing) ||
          Boolean(ownBusiness({ accountId: state.accountId, directory: state.directory, loggedIn: state.loggedIn })) ||
          state.posted.some((job) => state.accountId && job.ownerId !== state.accountId && (job.workerId === state.accountId || job.assignedWorkerId === state.accountId));
        const initialRole = isDemo
          ? params.get("supportRole") === "customer" ? "customer" : "helper"
          : activeSupportRole({ accountMode: state.accountMode, entry: nextEntry, isHelperAccount: helperAccount });
        stored = appendAuto(stored, initial, initialRole);
        if (!isDemo) writeAuto(state.accountId, stored);
        setChip(initial);
      } else {
        setChip(null);
      }
      setAuto(stored);
      setOpen(true);
      if (!isDemo) void refreshWalletBalance();
    };
    if (demoAllowed()) {
      const params = new URLSearchParams(window.location.search);
      const step = params.get("supportView");
      const chipParam = supportChip(params.get("supportChip"));
      if (step === "wallet") opener({ entry: "wallet" });
      else opener({ entry: "profile", ...(chipParam ? { chip: chipParam.id } : {}) });
    }
    return () => {
      opener = () => undefined;
    };
  }, []);

  useEffect(() => {
    if (open && uid && !demo) markRead(uid);
  }, [open, uid, demo, liveMessages.length]);

  type TimelineItem =
    | { type: "message"; id: string; at: number; message: SupportMessage }
    | { type: "auto"; id: string; at: number; auto: AutoMessage };

  const real = demo
    ? [...(demoMode.history ? demoMessages : []), ...local]
    : [...liveMessages, ...local.filter((item) => !liveMessages.some((live) => live.senderRole === item.senderRole && live.text === item.text))];
  // Only the signed-in user's own automatic messages are shown.
  const timeline: TimelineItem[] = [
    ...real.map((message) => ({ type: "message" as const, id: message.id, at: message.createdAtMs, message })),
    ...auto.map((item) => ({ type: "auto" as const, id: item.id, at: item.createdAtMs, auto: item })),
  ];
  timeline.sort((a, b) => a.at - b.at);

  useEffect(() => {
    const list = scrollRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [timeline.length, open, showSuggestions, loading]);

  const attachable = ownJobs(ctx).slice(0, 10);

  if (!open || (!loggedIn && !demo)) return null;

  const close = () => setOpen(false);

  const ask = (id: SupportChipId) => {
    const nextRole = ctx.role || role;
    const next = appendAuto(auto, id, nextRole);
    setAuto(next);
    setChip(id);
    setShowSuggestions(false);
    if (!demo) writeAuto(uid, next);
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

  const suggestions = (
    <div className="mt-5 flex w-full flex-col gap-2.5">
      {SUGGESTIONS.map((item, index) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => ask(item.id)}
            className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-[#E5E7EB] bg-white px-3.5 py-3 text-left shadow-[0_2px_8px_rgba(17,17,17,0.04)] transition active:scale-[0.98]"
            style={{ animation: "velio-fade-up 260ms ease-out " + index * 40 + "ms both" }}
          >
            <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", item.color)}>
              <Icon className="size-[18px]" />
            </span>
            <span className="min-w-0 flex-1 text-[1rem] leading-snug font-semibold whitespace-normal text-[#0B0B0C]">{supportChip(item.id)?.label}</span>
            <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="absolute inset-0 z-[70] flex flex-col overflow-hidden bg-white" style={{ animation: "velio-fade-in 160ms ease-out" }} role="dialog" aria-label="Chatta med VELIO">
      <div className="flex shrink-0 items-center gap-2 border-b border-[#ECEEF1] bg-white px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        <button type="button" aria-label="Tillbaka" onClick={close} className="grid size-10 place-items-center rounded-full active:bg-[#F3F4F6]">
          <ArrowLeft className="size-5" />
        </button>
        <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-[#111111] text-white">
          <Headphones className="size-5" />
          <span className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-white bg-[#22C55E]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[1.0625rem] font-bold text-[#0B0B0C]">VELIO Support</p>
          <p className="truncate text-[0.8125rem] text-[#15803D]">● Svarar oftast samma dag</p>
        </div>
        <button type="button" aria-label="Stäng" onClick={close} className="grid size-10 place-items-center rounded-full active:bg-[#F3F4F6]">
          <X className="size-5" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col bg-white">
        <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto overscroll-contain bg-white px-4 py-4">
          {timeline.length === 0 && !loading ? (
            <div className="my-auto flex w-full flex-col items-center py-2" style={{ animation: "velio-fade-up 260ms ease-out" }}>
              <span className="grid size-14 place-items-center rounded-full bg-[#111111] text-white">
                <Headphones className="size-7" />
              </span>
              <p className="mt-3 text-center text-[1.0625rem] font-bold">Skriv till VELIO</p>
              {suggestions}
            </div>
          ) : null}

          {timeline.map((item) => {
            if (item.type === "auto") {
              const entryItem = item.auto;
              if (entryItem.kind === "question") {
                return (
                  <div key={item.id} className="flex shrink-0 justify-end" style={{ animation: "velio-fade-up 200ms ease-out" }}>
                    <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-[#111111] px-3.5 py-2.5 text-[1rem] leading-snug text-white">
                      <p className="[overflow-wrap:anywhere]">{supportChip(entryItem.chip)?.label}</p>
                      <p className="mt-0.5 text-right text-[0.75rem] text-white/65">{timeLabel(entryItem.createdAtMs)}</p>
                    </div>
                  </div>
                );
              }
              const answer = supportAnswer(entryItem.chip, { ...ctx, role: entryItem.role, now: demo ? DEMO_NOW : Date.now() });
              if (!answer) return null;
              return (
                <div key={item.id} className="flex shrink-0 items-end gap-2" style={{ animation: "velio-fade-up 260ms ease-out" }}>
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#111111] text-white">
                    <Headphones className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 rounded-2xl rounded-bl-sm bg-[#F3F4F6] p-3.5 text-[#0B0B0C]">
                    <p className="mb-2 text-[0.75rem] font-bold text-[#0052FF]">VELIO · Autosvar</p>
                    <div className="flex items-center gap-2.5">
                      <span className={cn("grid size-9 shrink-0 place-items-center rounded-full text-[1.2rem]", TONE[answer.tone].bg)}>{answer.emoji}</span>
                      <p className={cn("min-w-0 text-[1.0625rem] leading-tight font-extrabold", TONE[answer.tone].fg)}>{answer.title}</p>
                    </div>
                    {answer.lines.length ? (
                      <ul className="mt-2.5 space-y-1.5">
                        {answer.lines.map((line) => (
                          <li key={line} className="text-[0.9375rem] leading-snug [overflow-wrap:anywhere]">{line}</li>
                        ))}
                      </ul>
                    ) : null}
                    {answer.jobs.length ? (
                      <ul className="mt-3 space-y-1.5">
                        {answer.jobs.map((job) => (
                          <li key={job.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setAttached({ jobId: job.id, title: job.title });
                                setPicker(false);
                              }}
                              className={cn("flex w-full items-center gap-2.5 rounded-xl border bg-white px-3 py-2.5 text-left active:scale-[0.99]", attached?.jobId === job.id ? "border-[#111111]" : "border-[#ECEEF1]")}
                            >
                              <span className="min-w-0 flex-1">
                                <span className="block text-[0.9375rem] leading-snug font-semibold [overflow-wrap:anywhere]">{job.title}</span>
                                <span className={cn("block text-[0.8125rem] font-medium", TONE[job.tone].fg)}>{job.status}</span>
                              </span>
                              {job.amountSek ? <span className="shrink-0 text-[0.9375rem] font-bold tabular-nums">{job.amountSek.toLocaleString("sv-SE")} kr</span> : null}
                              <Paperclip className="size-4 shrink-0 text-[#9CA3AF]" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </div>
              );
            }
            const message = item.message;
            const mine = message.senderRole !== "admin";
            return (
              <div key={message.id} className={cn("flex shrink-0 items-end gap-2", mine ? "justify-end" : "justify-start")} style={{ animation: "velio-fade-up 200ms ease-out" }}>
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

          {current?.status === "closed" && real.length ? <p className="text-center text-[0.8125rem] text-[#6B7280]">Ärendet är stängt. Skriv igen för att öppna ett nytt.</p> : null}

          {timeline.length > 0 ? (
            <div className="flex shrink-0 flex-col items-center">
              <button type="button" aria-expanded={showSuggestions} onClick={() => setShowSuggestions((value) => !value)} className="px-3 py-2 text-[0.875rem] font-semibold text-[#5B6168] underline-offset-2 hover:underline">
                {showSuggestions ? "Dölj förslag" : "Förslag"}
              </button>
              {showSuggestions ? suggestions : null}
            </div>
          ) : null}
        </div>

        <div className="shrink-0 border-t border-[#ECEEF1] bg-white">
          {picker ? (
            <div className="max-h-56 overflow-y-auto border-b border-[#ECEEF1] px-3 py-2">
              <p className="px-1 pb-1 text-[0.8125rem] font-semibold text-[#5B6168]">Bifoga jobb</p>
              {attachable.map(({ job }) => (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => {
                    setAttached({ jobId: job.id, title: (job.title || job.text || "Jobb").slice(0, 40) });
                    setPicker(false);
                  }}
                  className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-[0.9375rem] font-medium active:bg-[#F3F4F6]"
                >
                  <Paperclip className="size-4 shrink-0 text-[#6B7280]" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{job.title || job.text || "Jobb"}</span>
                </button>
              ))}
            </div>
          ) : null}
          {attached ? (
            <div className="flex items-center gap-2 px-3 pt-2">
              <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-[#EDF2FF] px-3 py-1 text-[0.8125rem] font-semibold text-[#0052FF]">
                <Paperclip className="size-3.5 shrink-0" />
                <span className="truncate">{attached.title || contextTag(attached)}</span>
              </span>
              <button type="button" aria-label="Ta bort jobbet" onClick={() => setAttached(null)} className="grid size-7 shrink-0 place-items-center rounded-full bg-[#F3F4F6]">
                <X className="size-3.5" />
              </button>
            </div>
          ) : null}
          <form
            className="flex items-center gap-2 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
            onSubmit={(event) => {
              event.preventDefault();
              setShowSuggestions(false);
              void send();
            }}
          >
            {attachable.length ? (
              <button type="button" aria-label="Bifoga jobb" aria-expanded={picker} onClick={() => setPicker((value) => !value)} className={cn("grid size-10 shrink-0 place-items-center rounded-full text-[#0B0B0C] active:bg-[#F3F4F6]", picker && "bg-[#F3F4F6]")}>
                <Paperclip className="size-5" />
              </button>
            ) : null}
            <input
              ref={inputRef}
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
    </div>
  );
}
