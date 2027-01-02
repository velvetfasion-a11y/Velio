"use client";
import { openBecomeHelper } from "@/lib/velio/helper-entry";

import { useEffect } from "react";
import { ownBusiness, useVelio } from "@/lib/velio/store";
import type { ServiceId } from "@/lib/velio/data";

export type HelperPrefill = { trades: ServiceId[]; place: string; detail: string; lat: number; lng: number };

export function helperPrefillKey(uid: string) {
  return "velio-preregistration-helper:" + uid;
}

export function readHelperPrefill(uid: string | null): HelperPrefill | null {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(helperPrefillKey(uid));
    return raw ? (JSON.parse(raw) as HelperPrefill) : null;
  } catch {
    return null;
  }
}

/** Applies each website pre-registration once per device, in /app and in the iOS app. */
export function PreregistrationEffect() {
  const loggedIn = useVelio((s) => s.loggedIn);
  const accountId = useVelio((s) => s.accountId);
  const needsAdult = useVelio((s) => s.needsAdultConfirmation);
  const needsFirstName = useVelio((s) => s.myIdentity?.shortName === "Medlem" && !s.firstName);

  useEffect(() => {
    if (!loggedIn || !accountId || needsAdult || needsFirstName) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    let unstore: (() => void) | undefined;

    void (async () => {
      try {
        const [{ firebaseAuth, firebaseDb }, { doc, runTransaction }, pre] = await Promise.all([
          import("@/lib/firebase/client"),
          import("firebase/firestore"),
          import("@/lib/velio/preregistration"),
        ]);
        if (cancelled) return;
        const uid = accountId;
        const key = pre.preregistrationAppliedKey(uid);
        let pending: ReturnType<typeof pre.parsePreregistration> = null;
        let timer: number | undefined;

        const readApplied = (): { id?: string; location?: string } => {
          try { return JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch { return {}; }
        };

        const apply = () => {
          const p = pending;
          if (!p || cancelled) return;
          const s = useVelio.getState();
          if (!s.loggedIn || s.accountId !== uid || firebaseAuth().currentUser?.uid !== uid) return;
          if (s.needsAdultConfirmation || s.bankIdAfterLogin) return;
          const applied = readApplied();
          if (applied.id === p.id) { pending = null; return; }

          // Don't interrupt another flow or an explicit link. Try again when the person is back home.
          const home = s.screen === "home" && !s.sheet && !s.checkoutOpen && s.accountMode !== "business";
          const wantsOnboarding = p.role === "helper" && !ownBusiness(s);
          if (wantsOnboarding && !home && !initialExplicit) return;

          let location = applied.location;
          const loc = pre.preregistrationLocation(p);
          const patch: Partial<typeof s> = {};
          if (loc) {
            const currentIsPreviousDefault = Boolean(applied.location && s.userLocation?.label === applied.location);
            if (!s.activeAddressId && (!s.locationOn || !s.userLocation || currentIsPreviousDefault)) {
              patch.userLocation = loc;
              patch.locationOn = true;
              location = loc.label;
            }
          }
          const routeToHelper = wantsOnboarding && home && !initialExplicit;
          try {
            if (p.role === "helper" && loc) {
              const prefill: HelperPrefill = {
                trades: pre.preregistrationServiceIds(p) as ServiceId[],
                place: loc.label,
                detail: p.zip,
                lat: loc.lat,
                lng: loc.lng,
              };
              localStorage.setItem(helperPrefillKey(uid), JSON.stringify(prefill));
            }
            localStorage.setItem(key, JSON.stringify({ id: p.id, location }));
          } catch {
            /* Apply anyway for this session. */
          }
          pending = null;
          if (Object.keys(patch).length) useVelio.setState(patch);
          if (routeToHelper) void openBecomeHelper();
        };

        const load = async () => {
          try {
            const db = firebaseDb();
            const ref = doc(db, "users", uid);
            const snap = await runTransaction(db, (tx) => tx.get(ref));
            if (cancelled || !snap.exists()) return;
            const p = pre.parsePreregistration(snap.data().preregistration);
            pending = p && readApplied().id !== p.id ? p : null;
            if (!pending) return;
            window.clearTimeout(timer);
            // Let startup links and address sync settle first.
            timer = window.setTimeout(apply, 800);
          } catch {
            /* Offline: try again the next time the app opens. */
          }
        };
        const onVisible = () => {
          if (document.visibilityState === "visible") void load();
        };
        document.addEventListener("visibilitychange", onVisible);
        unsubscribe = () => document.removeEventListener("visibilitychange", onVisible);
        void load();

        unstore = useVelio.subscribe((s, prev) => {
          if (!pending) return;
          if (s.sheet !== prev.sheet || s.screen !== prev.screen || s.checkoutOpen !== prev.checkoutOpen ||
              s.accountMode !== prev.accountMode || s.bankIdAfterLogin !== prev.bankIdAfterLogin) {
            window.clearTimeout(timer);
            timer = window.setTimeout(apply, 300);
          }
        });

        const stopTimer = () => window.clearTimeout(timer);
        const stop = unsubscribe;
        const stopStore = unstore;
        unsubscribe = () => { stop?.(); stopTimer(); };
        unstore = stopStore;
      } catch {
        /* Firebase unavailable: the app keeps working as before. */
      }
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
      unstore?.();
    };
  }, [loggedIn, accountId, needsAdult, needsFirstName]);

  return null;
}

const initialExplicit = typeof window !== "undefined" && (() => {
  const p = new URLSearchParams(window.location.search);
  return ["tjanst", "hjalpare", "connect", "payment_intent", "redirect_status"].some((k) => p.has(k)) || window.location.hash.length > 1;
})();
