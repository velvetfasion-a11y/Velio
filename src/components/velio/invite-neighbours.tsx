"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Share } from "lucide-react";
import { useVelio } from "@/lib/velio/store";
import { inviteUrl, shareInvite, type InviteResult } from "@/lib/velio/invite-neighbours";
import "./invite-neighbours.css";

export function InviteNeighbours() {
  const accountId = useVelio((state) => state.accountId);
  const busy = useRef(false);
  const [notice, setNotice] = useState<InviteResult | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const share = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const result = await shareInvite(accountId);
      if (result === "copied" || result === "failed") {
        if (timer.current) clearTimeout(timer.current);
        setNotice(result);
        timer.current = setTimeout(() => setNotice(null), result === "failed" ? 8000 : 2600);
      }
    } finally {
      busy.current = false;
    }
  };

  return (
    <>
      <button type="button" className="velio-invite" onClick={() => void share()}>
        <span className="velio-invite-icon" aria-hidden="true">
          <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 15.5 16 5l12 10.5" />
            <path d="M7 13v14h18V13" />
            <circle cx="12.5" cy="16.5" r="2.2" />
            <circle cx="19.5" cy="16.5" r="2.2" />
            <path d="M9 23.5c.4-2.2 1.7-3.2 3.5-3.2 1.4 0 2.5.6 3.1 1.8" />
            <path d="M16 22.1c.6-1.2 1.9-1.8 3.5-1.8 1.8 0 3.1 1 3.5 3.2" />
          </svg>
        </span>
        <span className="velio-invite-text">
          <span className="velio-invite-title">Tipsa dina grannar</span>
          <span className="velio-invite-subtitle">Dela VELIO med en länk</span>
        </span>
        <span className="velio-invite-share" aria-hidden="true"><Share size={18} strokeWidth={2} /></span>
      </button>
      {notice ? createPortal(
        <div className="velio-invite-notice" role="status" aria-live="polite">
          <div className="velio-invite-toast">
            {notice === "copied" ? (
              <><Check size={18} aria-hidden="true" /> Länk kopierad</>
            ) : (
              <label className="velio-invite-manual">
                Kopiera länken
                <input readOnly value={inviteUrl(accountId)} onFocus={(event) => event.currentTarget.select()} />
              </label>
            )}
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
