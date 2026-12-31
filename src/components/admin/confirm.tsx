"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Ban, Briefcase, Calendar, Check, CheckCircle2, Download, Eye, FileText, Flag, LoaderCircle,
  MessageSquare, PauseCircle, RotateCcw, Search, Send, ShieldAlert, User, Wallet, X, XCircle,
} from "lucide-react";
import { runConfirmedAdminAction } from "./confirm-guard";

export type ConfirmIcon =
  | "refund" | "cancel" | "payout" | "block" | "pause" | "activate" | "reveal"
  | "send" | "close" | "download" | "report" | "search" | "chat";

export interface ConfirmFact {
  kind: "user" | "job" | "money" | "message" | "info" | "file" | "date";
  value: string;
}

export interface ConfirmActionConfig {
  title: string;
  tone: "danger" | "warn" | "ok";
  summary?: string;
  facts?: ConfirmFact[];
  icon?: ConfirmIcon;
  confirmLabel: string;
  /** Adds the editable refund amount to the confirm button. */
  dynamicAmountLabel?: string;
  requireReason?: boolean;
  optionalReason?: boolean;
  defaultAmountSek?: number;
  maxAmountSek?: number;
  successMessage?: string;
  onConfirm: (payload: { reason: string; amountSek?: number }) => Promise<void> | void;
}

const icons = {
  refund: RotateCcw, cancel: XCircle, payout: Wallet, block: Ban, pause: PauseCircle,
  activate: CheckCircle2, reveal: Eye, send: Send, close: XCircle, download: Download,
  report: Flag, search: Search, chat: MessageSquare,
};
const factIcons = { user: User, job: Briefcase, money: Wallet, message: MessageSquare, info: Flag, file: FileText, date: Calendar };

export function confirmMoney(sek: number): string {
  return sek.toLocaleString("sv-SE", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, " ") + " kr";
}

function parseAmount(value: string): number {
  const clean = value.replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return NaN;
  return Number(clean);
}

type Toast = { id: number; text: string; error: boolean };
interface ConfirmContextValue {
  confirm: (cfg: ConfirmActionConfig) => void;
  open: boolean;
}
const ConfirmContext = createContext<ConfirmContextValue | null>(null);

export function useAdminConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("AdminConfirmProvider saknas");
  return ctx.confirm;
}
export function useAdminConfirmOpen(): boolean {
  return useContext(ConfirmContext)?.open || false;
}

export function AdminConfirmProvider({ children }: { children: ReactNode }) {
  const [entry, setEntry] = useState<{ id: number; config: ConfirmActionConfig } | null>(null);
  const entryRef = useRef(entry);
  const seq = useRef(0);
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const confirm = useCallback((config: ConfirmActionConfig) => {
    if (entryRef.current) return;
    const next = { id: ++seq.current, config };
    entryRef.current = next;
    setEntry(next);
  }, []);
  const close = useCallback(() => {
    entryRef.current = null;
    setEntry(null);
  }, []);
  const notify = useCallback((text: string, error: boolean) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: ++seq.current, text, error });
    timer.current = setTimeout(() => setToast(null), error ? 3800 : 2800);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return (
    <ConfirmContext.Provider value={{ confirm, open: Boolean(entry) }}>
      {children}
      {entry ? <ConfirmSheet key={entry.id} config={entry.config} onClose={close} onNotify={notify} /> : null}
      {toast ? (
        <div role={toast.error ? "alert" : "status"} data-testid="admin-action-toast"
          className={"fixed right-4 bottom-24 left-4 z-[120] mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-full px-4 py-3 text-[0.875rem] font-bold text-white shadow-lg animate-[velioConfirmToast_180ms_ease-out] motion-reduce:animate-none " + (toast.error ? "bg-[#DC2626]" : "bg-[#15803D]")}>
          <style>{"@keyframes velioConfirmToast{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}"}</style>
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-white/20">{toast.error ? <X className="size-3.5" /> : <Check className="size-3.5" />}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{toast.text}</span>
        </div>
      ) : null}
    </ConfirmContext.Provider>
  );
}

export function ConfirmSheet({
  config,
  onClose,
  onNotify,
}: {
  config: ConfirmActionConfig | null;
  onClose: () => void;
  onNotify?: (text: string, error: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState(config?.defaultAmountSek ? String(config.defaultAmountSek) : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const lock = useRef(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => {
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (!config) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!lock.current) onClose();
      } else if (e.key === "Tab" && dialogRef.current) {
        const nodes = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)"));
        if (!nodes.length) { e.preventDefault(); return; }
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus();
        }
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [config, onClose]);

  if (!config) return null;

  const danger = config.tone === "danger";
  const Icon = config.icon ? icons[config.icon] : danger ? ShieldAlert : CheckCircle2;
  const isRefund = config.defaultAmountSek !== undefined;
  const parsedAmt = isRefund ? parseAmount(amount) : undefined;
  const validAmount = !isRefund || Boolean(parsedAmt && parsedAmt > 0 && (!config.maxAmountSek || parsedAmt <= config.maxAmountSek));
  const facts: ConfirmFact[] = config.facts || (config.summary ? [{ kind: "info", value: config.summary }] : []);
  const full = isRefund && parsedAmt === (config.maxAmountSek ?? config.defaultAmountSek);

  const cancel = () => { if (!lock.current) onClose(); };

  const submit = async () => {
    if (lock.current) return;
    if (config.requireReason && !reason.trim()) {
      setErr("Ange en anledning");
      return;
    }
    if (!validAmount) {
      setErr("Max " + confirmMoney(config.maxAmountSek || config.defaultAmountSek || 0));
      return;
    }
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      const result = await runConfirmedAdminAction(() => config.onConfirm({ reason: reason.trim(), amountSek: parsedAmt }));
      onNotify?.(config.successMessage || result.message || "Klart", false);
      onClose();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : "Något gick fel";
      setErr(message);
      onNotify?.(message, true);
      lock.current = false;
      setBusy(false);
    }
  };

  const label = config.dynamicAmountLabel && validAmount && parsedAmt
    ? config.dynamicAmountLabel + " " + confirmMoney(parsedAmt)
    : config.confirmLabel;

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 animate-[velioConfirmFade_150ms_ease-out] motion-reduce:animate-none" onClick={(e) => { e.stopPropagation(); cancel(); }}>
      <style>{"@keyframes velioConfirmFade{from{opacity:0}to{opacity:1}}@keyframes velioConfirmUp{from{transform:translateY(28px);opacity:.5}to{transform:translateY(0);opacity:1}}@keyframes velioConfirmPop{0%{transform:scale(.75)}70%{transform:scale(1.08)}100%{transform:scale(1)}}"}</style>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={config.title}
        data-testid="admin-confirm"
        className="max-h-[92dvh] w-full max-w-md overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-3xl bg-white px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-[#111111] shadow-2xl outline-none animate-[velioConfirmUp_200ms_ease-out] motion-reduce:animate-none mx-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#E5E7EB]" />
        <div className="flex flex-col items-center text-center">
          <span className={"grid size-16 place-items-center rounded-full animate-[velioConfirmPop_220ms_ease-out] motion-reduce:animate-none " + (danger ? "bg-[#FEE2E2] text-[#DC2626]" : "bg-[#FEF3C7] text-[#D97706]")}>
            <Icon className="size-8" strokeWidth={2.2} />
          </span>
          <h3 className="mt-2.5 text-[1.25rem] font-extrabold">{config.title}</h3>
        </div>

        {facts.length ? (
          <div className="mt-4 space-y-2 rounded-2xl bg-[#F7F8FA] px-3.5 py-3">
            {facts.filter((f) => f.value).map((f, i) => {
              const F = factIcons[f.kind];
              return (
                <div key={i} className="flex min-w-0 items-start gap-2.5 text-[0.875rem] font-semibold">
                  <F className={"mt-0.5 size-4 shrink-0 " + (f.kind === "money" && danger ? "text-[#DC2626]" : "text-[#6B7280]")} />
                  <span className={"min-w-0 flex-1 [overflow-wrap:anywhere] " + (f.kind === "message" ? "line-clamp-3 whitespace-pre-wrap font-medium" : "") + (f.kind === "money" ? " text-[1rem] font-extrabold" : "")}>{f.value}</span>
                </div>
              );
            })}
          </div>
        ) : null}

        {isRefund ? (
          <div className="mt-3">
            <div className="mb-2 grid grid-cols-2 gap-2">
              <button type="button" disabled={busy} onClick={() => setAmount(String(config.maxAmountSek ?? config.defaultAmountSek))}
                className={"h-10 rounded-xl text-[0.875rem] font-bold " + (full ? "bg-[#111111] text-white" : "bg-[#F3F4F6] text-[#4B5563]")}>Hela</button>
              <button type="button" disabled={busy} onClick={() => { if (full) setAmount(""); amountRef.current?.focus(); }}
                className={"h-10 rounded-xl text-[0.875rem] font-bold " + (!full ? "bg-[#111111] text-white" : "bg-[#F3F4F6] text-[#4B5563]")}>Delvis</button>
            </div>
            <label className="flex h-12 items-center rounded-2xl border border-[#E5E7EB] bg-white px-3.5">
              <input ref={amountRef} aria-label="Belopp (kr)" type="text" inputMode="decimal" disabled={busy}
                value={amount} onChange={(e) => { setAmount(e.target.value); setErr(""); }}
                className="h-full min-w-0 flex-1 bg-transparent text-[1.0625rem] font-bold text-[#111111] outline-none" />
              <span className="font-semibold text-[#6B7280]">kr</span>
            </label>
          </div>
        ) : null}

        {config.requireReason || config.optionalReason ? (
          <div className="mt-3">
            <input
              aria-label="Anledning"
              disabled={busy}
              value={reason}
              maxLength={500}
              onChange={(e) => { setReason(e.target.value); setErr(""); }}
              placeholder={config.requireReason ? "Anledning *" : "Anledning (valfri)"}
              className="h-12 w-full rounded-2xl border border-[#E5E7EB] px-3.5 text-[max(16px,0.9375rem)] text-[#111111] outline-none focus:border-[#111111]"
            />
          </div>
        ) : null}

        {err ? <p role="alert" className="mt-2 text-center text-[0.8125rem] font-semibold text-[#DC2626]">{err}</p> : null}

        <div className="mt-4 grid grid-cols-[1fr_1.6fr] gap-2.5">
          <button type="button" disabled={busy} onClick={cancel} className="min-h-14 rounded-2xl border border-[#E5E7EB] bg-white px-2 text-[0.9375rem] font-semibold text-[#111111] disabled:opacity-50">
            Avbryt
          </button>
          <button type="button" data-testid="admin-confirm-submit" disabled={busy} aria-busy={busy} onClick={submit}
            className={"flex min-h-14 items-center justify-center gap-2 rounded-2xl px-2 py-2 text-center text-[0.9375rem] leading-tight font-bold text-white transition active:scale-[0.98] disabled:opacity-50 " + (danger ? "bg-[#DC2626]" : "bg-[#D97706]")}>
            {busy ? <LoaderCircle aria-label="Sparar" className="size-5 animate-spin" /> : <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>}
          </button>
        </div>
      </div>
    </div>
  );
}
