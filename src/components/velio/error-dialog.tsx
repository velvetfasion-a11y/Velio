"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  closeErrorDialog,
  getErrorDialogState,
  getServerErrorDialogState,
  installGlobalErrorHandlers,
  subscribeErrorDialog,
} from "@/lib/velio/error-dialog";

/**
 * The friendly error popup (VE-20). iOS-alert style: centered white card, soft icon, short title,
 * one-line explanation, black primary button "Försök igen" and a quiet "Stäng".
 * Mounted once in the root layout, so it also covers crashes and the marketing pages.
 */
export function ErrorDialogHost() {
  const dialog = useSyncExternalStore(subscribeErrorDialog, getErrorDialogState, getServerErrorDialogState);
  const cardRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    installGlobalErrorHandlers();
  }, []);

  useEffect(() => {
    if (!dialog.open) return;
    setBusy(false);
    const previous = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => primaryRef.current?.focus(), 30);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!dialog.crash) {
          event.preventDefault();
          closeErrorDialog();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = cardRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled)");
      if (!focusable || !focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!cardRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKey, true);
      if (previous && typeof previous.focus === "function" && document.contains(previous)) previous.focus();
    };
  }, [dialog.open, dialog.seq, dialog.crash]);

  if (!mounted || !dialog.open) return null;

  const onPrimary = () => {
    if (dialog.crash || !dialog.retry) {
      window.location.reload();
      return;
    }
    setBusy(true);
    closeErrorDialog();
    try {
      void Promise.resolve(dialog.retry()).catch(() => undefined);
    } catch {
      // The retried action reports its own failure.
    }
  };

  const node = (
    <div
      className="velio-error-backdrop fixed inset-0 z-[200] flex items-center justify-center bg-[#0B0B0C]/40 px-6 backdrop-blur-[3px]"
      style={{
        paddingTop: "max(env(safe-area-inset-top), 1.5rem)",
        paddingBottom: "max(env(safe-area-inset-bottom), 1.5rem)",
      }}
      onClick={() => closeErrorDialog()}
    >
      <div
        ref={cardRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="velio-error-title"
        aria-describedby="velio-error-body"
        className="velio-error-card w-full max-w-[20.5rem] rounded-[1.75rem] bg-white px-6 pt-7 pb-5 text-center shadow-[0_24px_60px_rgba(11,11,12,0.22)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-4 grid size-14 place-items-center rounded-full bg-[#F3F4F6]" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#111111" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5" />
            <path d="M12 16.2h.01" />
          </svg>
        </div>
        <h2 id="velio-error-title" className="ios-section text-[1.25rem] text-[#111111]">
          {dialog.title}
        </h2>
        <p id="velio-error-body" className="mx-auto mt-2 max-w-[17rem] text-[1rem] leading-snug text-[#5B6168]">
          {dialog.body}
        </p>
        <button
          ref={primaryRef}
          type="button"
          disabled={busy}
          onClick={onPrimary}
          className="velio-tap mt-6 h-[3.25rem] w-full rounded-full bg-[#111111] text-[1.0625rem] font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 active:scale-[0.98]"
        >
          {dialog.primaryLabel}
        </button>
        {dialog.crash ? null : (
          <button
            type="button"
            onClick={() => closeErrorDialog()}
            className="velio-tap mt-1 h-12 w-full rounded-full text-[1.0625rem] font-semibold text-[#5B6168] outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] active:bg-[#F3F4F6]"
          >
            Stäng
          </button>
        )}
      </div>
    </div>
  );
  return createPortal(node, document.body);
}

/**
 * Shared crash screen for app/error.tsx and app/global-error.tsx: opens the same popup with "Ladda om".
 * A stale chunk after a new publish reloads once automatically instead.
 */
export function CrashScreen({ error }: { error: Error & { digest?: string }; reset?: () => void }) {
  useEffect(() => {
    let cancelled = false;
    void import("@/lib/velio/error-dialog").then((mod) => {
      if (cancelled) return;
      if (mod.reloadOnceForChunkError(error)) return;
      mod.showError(error, {
        source: "crash",
        crash: true,
        body: mod.CRASH_BODY,
        primaryLabel: "Ladda om",
        retry: () => window.location.reload(),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [error]);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-white px-6" aria-live="assertive">
      <p className="font-serif text-2xl tracking-[0.28em] text-[#111111]/70">VELIO</p>
    </main>
  );
}
