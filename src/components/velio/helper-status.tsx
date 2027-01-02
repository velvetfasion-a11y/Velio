"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { leaveHelperEntry, openHelperFirstStep } from "@/lib/velio/helper-entry";
import "./helper-status.css";

export function HelperStatus() {
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") leaveHelperEntry();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="velio-helper-status-title" className="velio-helper-status absolute inset-0 z-40">
      <div className="px-5 pt-4">
        <div className="flex items-center justify-between text-[0.8125rem] font-semibold text-muted">
          <button type="button" onClick={leaveHelperEntry} className="text-[1rem] font-semibold text-brown">
            Tillbaka
          </button>
        </div>
      </div>
      <div className="velio-helper-status-center">
        <div className="velio-helper-status-mark" aria-hidden="true">
          <svg viewBox="0 0 120 120" fill="none">
            <circle className="velio-helper-status-circle" cx="60" cy="60" r="54" pathLength="1" />
            <path className="velio-helper-status-check" d="M36 61.5 52.5 77.5 85 43.5" pathLength="1" />
          </svg>
        </div>
        <h1 id="velio-helper-status-title">Du är redan hjälpare</h1>
      </div>
      <div className="velio-helper-status-actions">
        <button type="button" className="velio-helper-status-primary" onClick={leaveHelperEntry}>
          Gå tillbaka
        </button>
        <button
          type="button"
          className="velio-helper-status-secondary"
          disabled={editing}
          aria-busy={editing}
          onClick={() => {
            setEditing(true);
            void openHelperFirstStep({ edit: true }).finally(() => setEditing(false));
          }}
        >
          {editing ? <LoaderCircle size={18} className="velio-helper-status-spinner" aria-hidden="true" /> : null}
          Ändra uppgifter
        </button>
      </div>
    </div>
  );
}
