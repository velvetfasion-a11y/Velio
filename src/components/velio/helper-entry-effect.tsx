"use client";

import { useEffect, useRef } from "react";
import { useVelio } from "@/lib/velio/store";
import {
  clearPendingHelperLogin,
  openBecomeHelper,
  pendingHelperLogin,
} from "@/lib/velio/helper-entry";

let initialLink: { fromWebsite: boolean } | null | undefined;

function captureLink() {
  if (initialLink !== undefined) return initialLink;
  initialLink = null;
  if (typeof window === "undefined") return initialLink;
  const url = new URL(window.location.href);
  if (url.searchParams.get("hjalpare") === "1") {
    let fromWebsite = false;
    try {
      const ref = document.referrer ? new URL(document.referrer) : null;
      fromWebsite = Boolean(ref && ref.origin === window.location.origin && !ref.pathname.includes("/app"));
    } catch {
      /* Open normally. */
    }
    initialLink = { fromWebsite };
    url.searchParams.delete("hjalpare");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }
  return initialLink;
}

/** Continues website and marketing links, and returns here after a visitor signs in. */
export function HelperEntryEffect() {
  const authReady = useVelio((s) => s.authReady);
  const loggedIn = useVelio((s) => s.loggedIn);
  const accountId = useVelio((s) => s.accountId);
  const loginOpen = useVelio((s) => s.loginOpen);
  const needsAdult = useVelio((s) => s.needsAdultConfirmation);
  const bankIdAfterLogin = useVelio((s) => s.bankIdAfterLogin);
  const needsFirstName = useVelio((s) => s.myIdentity?.shortName === "Medlem" && !s.firstName);
  const cancelTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    captureLink();
    window.clearTimeout(cancelTimer.current);
    if (!authReady) return;

    const link = initialLink;
    const pending = pendingHelperLogin();

    if (!loggedIn || !accountId) {
      if (link) {
        initialLink = null;
        void openBecomeHelper(link);
      } else if (pending && !loginOpen && !bankIdAfterLogin) {
        // Allow a moment for a successful login to update the account.
        cancelTimer.current = window.setTimeout(() => {
          const s = useVelio.getState();
          if (!s.loggedIn && !s.loginOpen) clearPendingHelperLogin();
        }, 1000);
      }
      return;
    }

    if (!link && !pending) return;
    if (needsAdult || needsFirstName || bankIdAfterLogin) return;
    const options = link ?? pending ?? {};
    initialLink = null;
    clearPendingHelperLogin();
    void openBecomeHelper(options);
    return () => window.clearTimeout(cancelTimer.current);
  }, [authReady, loggedIn, accountId, loginOpen, needsAdult, needsFirstName, bankIdAfterLogin]);

  return null;
}
