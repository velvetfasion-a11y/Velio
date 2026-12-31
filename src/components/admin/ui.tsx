"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Lock, MessageSquare, ShieldAlert, X } from "lucide-react";
import { fmtShortDate, parseVelioCard, type AdminChatMessage } from "./types";

/** Smooth animated count-up for numbers (respects prefers-reduced-motion). */
export function CountUp({
  value,
  format = (n) => Math.round(n).toLocaleString("sv-SE"),
  className = "",
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
}) {
  const [shown, setShown] = useState(value);
  const prev = useRef(value);

  useEffect(() => {
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      prev.current = value;
      setShown(value);
      return;
    }
    const start = prev.current;
    const diff = value - start;
    if (diff === 0) return;
    const dur = 420;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(start + diff * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else prev.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return <span className={className}>{format(shown)}</span>;
}

export function StatusPill({
  tone,
  label,
  pulse = false,
}: {
  tone: "ok" | "warn" | "danger" | "info" | "neutral" | "gold";
  label: string;
  pulse?: boolean;
}) {
  const styles: Record<typeof tone, string> = {
    ok: "bg-[#E8F8EE] text-[#15803D] border-[#BBF7D0]",
    warn: "bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]",
    danger: "bg-[#FEE2E2] text-[#DC2626] border-[#FECACA]",
    info: "bg-[#EDF2FF] text-[#0052FF] border-[#DCE5FF]",
    neutral: "bg-[#F3F4F6] text-[#4B5563] border-[#E5E7EB]",
    gold: "bg-[#FFFBEB] text-[#A16207] border-[#FDE68A]",
  };
  const dots: Record<typeof tone, string> = {
    ok: "bg-[#15803D]",
    warn: "bg-[#D97706]",
    danger: "bg-[#DC2626]",
    info: "bg-[#0052FF]",
    neutral: "bg-[#6B7280]",
    gold: "bg-[#D97706]",
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.75rem] font-semibold whitespace-nowrap ${styles[tone]}`}>
      <span className={`size-1.5 rounded-full ${dots[tone]} ${pulse ? "animate-pulse" : ""}`} />
      {label}
    </span>
  );
}

export function MiniBarChart({
  bars,
}: {
  bars: { label: string; primary: number; secondary?: number }[];
}) {
  const max = Math.max(1, ...bars.map((b) => Math.max(0, b.primary) + Math.max(0, b.secondary || 0)));
  return (
    <div className="flex h-28 items-end gap-1.5 pt-2">
      {bars.map((b, idx) => {
        const pH = Math.max(4, Math.round((Math.max(0, b.primary) / max) * 86));
        const sH = b.secondary && b.secondary > 0 ? Math.max(3, Math.round((b.secondary / max) * 86)) : 0;
        return (
          <div key={b.label + idx} className="flex min-w-0 flex-1 flex-col items-center gap-1">
            <div className="flex h-[88px] w-full flex-col justify-end gap-[2px]">
              {sH > 0 ? (
                <div
                  className="w-full rounded-t-[5px] bg-[#D97706] transition-all duration-500"
                  style={{ height: `${sH}px` }}
                />
              ) : null}
              <div
                className={`w-full bg-[#111111] transition-all duration-500 ${sH > 0 ? "rounded-b-[4px]" : "rounded-[5px]"}`}
                style={{ height: `${pH}px` }}
              />
            </div>
            <span className="truncate text-[0.6875rem] font-medium text-[#6B7280]">{b.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function SkeletonCards({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl border border-[#ECEEF1] bg-white p-4">
          <div className="h-3.5 w-1/3 rounded bg-[#F3F4F6]" />
          <div className="mt-3 h-5 w-1/2 rounded bg-[#F3F4F6]" />
        </div>
      ))}
    </div>
  );
}

export function InfoSheet({
  open,
  title,
  items,
  onClose,
}: {
  open: boolean;
  title: string;
  items: { label: string; value: string }[];
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-t-3xl bg-white px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-full bg-[#EDF2FF] text-[#0052FF]">
              <Info className="size-4" />
            </span>
            <h3 className="text-[1.0625rem] font-bold text-[#111111]">{title}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Stäng" className="grid size-9 place-items-center rounded-full bg-[#F3F4F6] text-[#111111]">
            <X className="size-4" />
          </button>
        </div>
        <div className="mt-4 space-y-2.5">
          {items.map((it) => (
            <div key={it.label} className="rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5">
              <p className="text-[0.75rem] font-semibold uppercase tracking-wide text-[#6B7280]">{it.label}</p>
              <p className="mt-0.5 text-[0.875rem] font-medium text-[#111111]">{it.value}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface ConfirmActionConfig {
  title: string;
  tone: "danger" | "warn" | "ok";
  summary: string;
  confirmLabel: string;
  requireReason?: boolean;
  defaultAmountSek?: number;
  maxAmountSek?: number;
  onConfirm: (payload: { reason: string; amountSek?: number }) => Promise<void> | void;
}

export function ConfirmSheet({
  config,
  onClose,
}: {
  config: ConfirmActionConfig | null;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setReason("");
    setErr("");
    setAmount(config?.defaultAmountSek ? String(config.defaultAmountSek) : "");
  }, [config]);

  if (!config) return null;

  const btnStyle =
    config.tone === "danger"
      ? "bg-[#DC2626] text-white"
      : config.tone === "warn"
        ? "bg-[#D97706] text-white"
        : "bg-[#15803D] text-white";

  const Icon = config.tone === "danger" ? ShieldAlert : config.tone === "warn" ? AlertTriangle : CheckCircle2;

  const submit = async () => {
    if (config.requireReason && !reason.trim()) {
      setErr("Ange en kort anledning");
      return;
    }
    const parsedAmt = config.defaultAmountSek !== undefined ? Number(amount) : undefined;
    if (config.defaultAmountSek !== undefined && (!parsedAmt || parsedAmt <= 0 || (config.maxAmountSek && parsedAmt > config.maxAmountSek))) {
      setErr(`Belopp mellan 1 och ${config.maxAmountSek} kr`);
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await config.onConfirm({ reason: reason.trim(), amountSek: parsedAmt });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Kunde inte utföra");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-t-3xl bg-white px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className={`grid size-9 place-items-center rounded-full ${config.tone === "danger" ? "bg-[#FEE2E2] text-[#DC2626]" : config.tone === "warn" ? "bg-[#FEF3C7] text-[#D97706]" : "bg-[#E8F8EE] text-[#15803D]"}`}>
              <Icon className="size-4.5" />
            </span>
            <h3 className="text-[1.125rem] font-bold text-[#111111]">{config.title}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Stäng" className="grid size-9 place-items-center rounded-full bg-[#F3F4F6] text-[#111111]">
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-3 rounded-2xl bg-[#F7F8FA] px-3.5 py-3 text-[0.875rem] font-medium text-[#111111]">
          {config.summary}
        </div>

        {config.defaultAmountSek !== undefined ? (
          <div className="mt-3">
            <label className="text-[0.75rem] font-semibold uppercase tracking-wide text-[#6B7280]">Belopp (kr)</label>
            <input
              type="number"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="mt-1 h-12 w-full rounded-2xl border border-[#E5E7EB] bg-white px-3.5 text-[1.0625rem] font-bold text-[#111111] outline-none focus:border-[#111111]"
            />
          </div>
        ) : null}

        {config.requireReason ? (
          <div className="mt-3">
            <label className="text-[0.75rem] font-semibold uppercase tracking-wide text-[#6B7280]">Anledning</label>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="T.ex. uppdrag utfördes ej"
              className="mt-1 h-12 w-full rounded-2xl border border-[#E5E7EB] bg-white px-3.5 text-[0.9375rem] text-[#111111] outline-none focus:border-[#111111]"
            />
          </div>
        ) : null}

        {err ? <p className="mt-2 text-[0.8125rem] font-semibold text-[#DC2626]">{err}</p> : null}

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button type="button" onClick={onClose} className="h-12 rounded-2xl border border-[#E5E7EB] bg-white text-[0.9375rem] font-semibold text-[#111111]">
            Avbryt
          </button>
          <button type="button" disabled={busy} onClick={submit} className={`h-12 rounded-2xl text-[0.9375rem] font-bold disabled:opacity-50 ${btnStyle}`}>
            {busy ? "Sparar..." : config.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ChatViewerModal({
  open,
  title,
  messages,
  highlightUid,
  onClose,
}: {
  open: boolean;
  title: string;
  messages: AdminChatMessage[];
  highlightUid?: string;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[82dvh] w-full max-w-md flex-col rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#ECEEF1] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <MessageSquare className="size-4 text-[#0052FF]" />
              <h3 className="truncate text-[1rem] font-bold text-[#111111]">{title}</h3>
            </div>
            <p className="mt-0.5 flex items-center gap-1 text-[0.75rem] font-medium text-[#6B7280]">
              <Lock className="size-3" /> Loggad (chat.access)
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Stäng" className="grid size-9 shrink-0 place-items-center rounded-full bg-[#F3F4F6] text-[#111111]">
            <X className="size-4" />
          </button>
        </div>
        <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-4">
          {messages.length === 0 ? (
            <p className="py-8 text-center text-[0.875rem] text-[#6B7280]">Inga meddelanden</p>
          ) : (
            messages.map((m) => {
              const mine = highlightUid && m.senderId === highlightUid;
              const card = parseVelioCard(m.text);
              return (
                <div key={m.id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
                  {card.isCard ? (
                    <div className="max-w-[85%] rounded-2xl border border-[#DCE5FF] bg-[#EDF2FF] px-3.5 py-2.5 text-[#111111]">
                      <p className="text-[0.8125rem] font-bold text-[#0052FF]">{card.label}</p>
                      {card.detail ? <p className="mt-0.5 text-[0.8125rem] font-medium">{card.detail}</p> : null}
                    </div>
                  ) : (
                    <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[0.875rem] ${mine ? "bg-[#111111] text-white" : "bg-[#F3F4F6] text-[#111111]"}`}>
                      {m.text}
                    </div>
                  )}
                  <span className="mt-1 px-1 text-[0.6875rem] text-[#6B7280]">
                    {m.senderId.slice(0, 10)} · {fmtShortDate(m.createdAt)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
