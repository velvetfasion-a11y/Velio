"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Headphones, MessageCircle, Send, X } from "lucide-react";
import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { useAdminConfirm } from "./confirm";
import { assertAdminConfirmed, assertAdminRequest } from "./confirm-guard";

/**
 * Admin "Chatta": VELIO starts or continues a two-way support chat with a user.
 * Self-contained so it can sit on the user card and in Mer > Support with one line each.
 * Storage: supportThreads (same threads the user sees in "Chatta med VELIO").
 */

type Msg = { id: string; senderRole?: string; text?: string; createdAt?: string | null };
type Thread = { id: string; status?: string; topic?: string; jobId?: string; paymentId?: string };

function adminDemo() {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return (host === "localhost" || host === "127.0.0.1") && new URLSearchParams(window.location.search).get("demo") === "1";
}

async function supportFetch(path: string, init?: RequestInit) {
  assertAdminRequest(path, init);
  const base = paymentsApiBase();
  const user = firebaseAuth().currentUser;
  if (!base || !user) throw new Error("Inte inloggad");
  const token = await user.getIdToken();
  const res = await fetch(`${base}/api/support/admin/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(init?.headers || {}) },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "Något gick fel");
  return data;
}

function time(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("sv-SE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function AdminSupportChatButton({
  userId,
  userName,
  threadId,
  jobId,
  variant = "dark",
  className = "",
}: {
  userId?: string;
  userName?: string;
  /** Known thread (Mer > Support). */
  threadId?: string;
  jobId?: string;
  variant?: "dark" | "light";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!userId && !threadId) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          (variant === "dark"
            ? "inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[#111111] px-3.5 text-[0.8125rem] font-bold text-white "
            : "inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-[#EDF2FF] px-3 text-[0.75rem] font-semibold text-[#0052FF] ") + className
        }
      >
        <MessageCircle className="size-4" /> Chatta
      </button>
      {open ? <AdminSupportChatSheet userId={userId} userName={userName} threadId={threadId} jobId={jobId} demo={adminDemo()} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const DEMO_MESSAGES: Msg[] = [
  { id: "1", senderRole: "admin", text: "Hej! Vi såg din fråga om utbetalningen. Vi kollar den nu.", createdAt: new Date(Date.now() - 3600000).toISOString() },
  { id: "2", senderRole: "customer", text: "Tack! 🙏", createdAt: new Date(Date.now() - 3000000).toISOString() },
];

function AdminSupportChatSheet({ userId, userName, threadId, jobId, demo, onClose }: { userId?: string; userName?: string; threadId?: string; jobId?: string; demo?: boolean; onClose: () => void }) {
  const [thread, setThread] = useState<Thread | null>(threadId ? { id: threadId } : null);
  const [messages, setMessages] = useState<Msg[]>(demo ? DEMO_MESSAGES : []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!demo);
  const endRef = useRef<HTMLDivElement | null>(null);
  const confirm = useAdminConfirm();

  const load = useCallback(async () => {
    if (demo) return;
    try {
      const data = threadId
        ? null
        : ((await supportFetch(`user/${encodeURIComponent(userId || "")}`)) as { thread: Thread | null; messages: Msg[] });
      if (data) {
        setThread(data.thread);
        setMessages(data.messages || []);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Kunde inte hämta chatten");
    } finally {
      setLoading(false);
    }
  }, [demo, threadId, userId]);

  const loadThread = useCallback(
    async (id: string) => {
      // Thread messages come from the existing admin route.
      const base = paymentsApiBase();
      const user = firebaseAuth().currentUser;
      if (!base || !user) return;
      const token = await user.getIdToken();
      const res = await fetch(`${base}/api/admin/support/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return;
      const data = (await res.json()) as { thread?: Thread; messages?: Msg[] };
      if (data.thread) setThread(data.thread);
      setMessages(data.messages || []);
    },
    [],
  );

  useEffect(() => {
    if (demo) return;
    if (threadId) {
      void loadThread(threadId).finally(() => setLoading(false));
      const timer = window.setInterval(() => void loadThread(threadId), 8000);
      return () => window.clearInterval(timer);
    }
    void load();
    const timer = window.setInterval(() => void load(), 8000);
    return () => window.clearInterval(timer);
  }, [demo, threadId, load, loadThread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  const send = () => {
    const body = text.trim();
    if (!body || busy) return;
    const job = thread?.jobId || jobId;
    confirm({
      title: thread ? "Skicka svar" : "Starta supportchatt",
      tone: "warn", icon: "send",
      facts: [
        { kind: "user", value: userName || "Användare" },
        ...(job ? [{ kind: "job" as const, value: job }] : []),
        { kind: "message", value: body },
      ],
      confirmLabel: "Skicka",
      successMessage: "Skickat",
      onConfirm: () => sendConfirmed(body),
    });
  };

  const sendConfirmed = async (body: string) => {
    assertAdminConfirmed();
    setBusy(true);
    setError("");
    let sent = false;
    try {
      if (demo) {
        setMessages((list) => [...list, { id: String(Date.now()), senderRole: "admin", text: body, createdAt: new Date().toISOString() }]);
      } else if (thread) {
        await supportFetch(`threads/${encodeURIComponent(thread.id)}`, { method: "POST", body: JSON.stringify({ text: body }) });
        sent = true;
        if (threadId) await loadThread(thread.id);
        else await load();
      } else {
        const result = (await supportFetch("start", { method: "POST", body: JSON.stringify({ userId, text: body, ...(jobId ? { jobId } : {}) }) })) as { id: string };
        setThread({ id: result.id });
        sent = true;
        await loadThread(result.id);
      }
      setText("");
    } catch (reason) {
      if (sent) {
        setText("");
        return;
      }
      setError(reason instanceof Error ? reason.message : "Kunde inte skicka");
      throw reason;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        className="flex h-[88dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl bg-[#FAF8F5] sm:h-[80dvh] sm:rounded-3xl"
        style={{ animation: "velio-sheet-up 240ms ease-out" }}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-label="Chatta med användaren"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-[#ECEEF1] bg-white px-3 py-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#111111] text-white">
            <Headphones className="size-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[1rem] font-bold text-[#111111]">{userName || "Användare"}</p>
            <p className="truncate text-[0.75rem] text-[#6B7280]">
              {thread ? (thread.status === "closed" ? "Stängt ärende · skriv för att fortsätta" : "Supportchatt") : "Ny supportchatt"}
              {thread?.jobId ? ` · Jobb: ${thread.jobId}` : ""}
            </p>
          </div>
          <button type="button" aria-label="Stäng" onClick={onClose} className="grid size-9 place-items-center rounded-full bg-[#F3F4F6]">
            <X className="size-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-3">
          {loading ? <p className="text-center text-[0.8125rem] text-[#6B7280]">…</p> : null}
          {!loading && messages.length === 0 ? (
            <div className="flex flex-col items-center pt-10 text-center">
              <span className="grid size-14 place-items-center rounded-full bg-[#EDF2FF] text-[1.6rem]">💬</span>
              <p className="mt-2 text-[0.9375rem] font-semibold text-[#111111]">Starta chatten</p>
            </div>
          ) : null}
          {messages.map((message) => {
            const admin = message.senderRole === "admin";
            return (
              <div key={message.id} className={admin ? "flex justify-end" : "flex justify-start"}>
                <div className={admin ? "max-w-[82%] rounded-2xl rounded-br-sm bg-[#111111] px-3 py-2 text-[0.9375rem] text-white" : "max-w-[82%] rounded-2xl rounded-bl-sm bg-[#ECEEF1] px-3 py-2 text-[0.9375rem] text-[#111111]"}>
                  <p className="whitespace-pre-line [overflow-wrap:anywhere]">{message.text}</p>
                  <p className={admin ? "mt-0.5 text-right text-[0.6875rem] text-white/60" : "mt-0.5 text-right text-[0.6875rem] text-[#6B7280]"}>{time(message.createdAt)}</p>
                </div>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
        {error ? <p className="px-4 pb-1 text-[0.8125rem] font-semibold text-[#DC2626]">{error}</p> : null}
        <form
          className="flex shrink-0 items-center gap-2 border-t border-[#ECEEF1] bg-white px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={thread ? "Skriv svar…" : "Skriv första meddelandet…"}
            aria-label="Meddelande"
            className="min-w-0 flex-1 rounded-full bg-[#F3F4F6] px-4 py-2.5 text-[max(16px,1rem)] outline-none"
          />
          <button type="submit" aria-label="Skicka" disabled={!text.trim() || busy} className="grid size-10 shrink-0 place-items-center rounded-full bg-[#111111] text-white disabled:opacity-35">
            <Send className="size-[18px]" />
          </button>
        </form>
      </div>
    </div>
  );
}
