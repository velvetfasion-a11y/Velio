"use client";

import { useEffect, useState } from "react";
import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";

/**
 * Customer side: can the helper behind an offer receive payouts yet?
 * velio-api answers with booleans only (action "payout_ready" on create-payment-intent) and refreshes the helper's
 * status from the payment partner. Unknown (loading or request failed) = null, and the pay button stays enabled:
 * the backend guard still refuses a payment to a helper who cannot be paid.
 */
export const HELPER_PAYOUT_PENDING_TEXT = "Hjälparen håller på att slutföra sin utbetalningsinfo";

const cache = new Map<string, { ready: boolean; at: number }>();
const TTL_MS = 60_000;

export async function fetchOfferPayoutReadiness(offerIds: string[]): Promise<Record<string, boolean>> {
  const base = paymentsApiBase();
  const user = firebaseAuth().currentUser;
  if (!base || !user || !offerIds.length) return {};
  const token = await user.getIdToken().catch(() => "");
  if (!token) return {};
  const response = await fetch(`${base}/api/create-payment-intent`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "payout_ready", offerIds }),
  });
  if (!response.ok) return {};
  const data = (await response.json().catch(() => ({}))) as { offers?: Record<string, boolean> };
  return data.offers && typeof data.offers === "object" ? data.offers : {};
}

/**
 * offerId -> false when the helper cannot be paid yet, true when ready, undefined while unknown.
 * Re-checks when the app comes back to the foreground (the helper may have finished meanwhile).
 */
export function useOfferPayoutReadiness(offerIds: string[]): Record<string, boolean | undefined> {
  const key = [...new Set(offerIds.filter(Boolean))].sort().join(",");
  const [state, setState] = useState<Record<string, boolean | undefined>>(() => {
    const initial: Record<string, boolean | undefined> = {};
    for (const id of key ? key.split(",") : []) {
      const hit = cache.get(id);
      if (hit && Date.now() - hit.at < TTL_MS) initial[id] = hit.ready;
    }
    return initial;
  });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setTick((value) => value + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  useEffect(() => {
    const ids = key ? key.split(",") : [];
    if (!ids.length) return;
    let cancelled = false;
    const stale = tick > 0 ? ids : ids.filter((id) => {
      const hit = cache.get(id);
      return !hit || Date.now() - hit.at >= TTL_MS;
    });
    if (!stale.length) {
      setState(Object.fromEntries(ids.map((id) => [id, cache.get(id)?.ready])));
      return;
    }
    void fetchOfferPayoutReadiness(stale)
      .then((offers) => {
        if (cancelled) return;
        const now = Date.now();
        for (const [id, ready] of Object.entries(offers)) if (typeof ready === "boolean") cache.set(id, { ready, at: now });
        setState((prev) => {
          const next = { ...prev };
          for (const id of ids) {
            const hit = cache.get(id);
            if (hit) next[id] = hit.ready;
          }
          return next;
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [key, tick]);
  return state;
}

/** Single offer helper. */
export function useOfferPayoutReady(offerId: string | undefined): boolean | undefined {
  const map = useOfferPayoutReadiness(offerId ? [offerId] : []);
  return offerId ? map[offerId] : undefined;
}

