"use client";

import { useEffect, useState } from "react";
import { paymentsApiBase } from "@/lib/stripe/config";
import { useVelio } from "@/lib/velio/store";

/** null while unknown. true only when the BankID API reports Idura and the encryption key are both set. */
let cached: boolean | null = null;
let inflight: Promise<boolean> | null = null;

export function fetchBankIdConfigured(): Promise<boolean> {
  if (cached !== null) return Promise.resolve(cached);
  if (inflight) return inflight;
  const base = paymentsApiBase();
  if (!base) {
    cached = false;
    return Promise.resolve(false);
  }
  inflight = fetch(`${base}/api/identity/bankid/status`)
    .then((response) => (response.ok ? response.json() : { configured: false }))
    .then((data: { configured?: boolean }) => {
      cached = data.configured === true;
      return cached;
    })
    .catch(() => {
      cached = false;
      return false;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function useBankIdConfigured(): boolean | null {
  const [configured, setConfigured] = useState<boolean | null>(cached);
  useEffect(() => {
    let alive = true;
    void fetchBankIdConfigured().then((value) => {
      if (alive) setConfigured(value);
    });
    return () => {
      alive = false;
    };
  }, []);
  return configured;
}

/** velio.nu and the GitHub Pages host are production. Anything else (localhost, previews) is sandbox. */
export function isProductionHost() {
  if (typeof window === "undefined") return true;
  const host = window.location.hostname;
  return host === "velio.nu" || host === "www.velio.nu" || host.endsWith(".github.io");
}

let pending: (() => void) | null = null;

/**
 * Runs `action` now, or first asks for BankID when the person is signed in, not verified,
 * and BankID is really configured. Unconfigured BankID never blocks bookings or posts.
 * The caller's sheet stays mounted underneath, so nothing typed is lost.
 */
export function runWithBankId(action: () => void) {
  const state = useVelio.getState();
  if (!state.loggedIn || state.idVerified) {
    action();
    return;
  }
  void fetchBankIdConfigured().then((configured) => {
    const now = useVelio.getState();
    if (!configured || now.idVerified) {
      action();
      return;
    }
    pending = action;
    useVelio.setState({ bankIdGate: true });
  });
}

export function resumeBankIdGate() {
  const action = pending;
  pending = null;
  useVelio.setState({ bankIdGate: false });
  action?.();
}

export function cancelBankIdGate() {
  pending = null;
  useVelio.setState({ bankIdGate: false });
}

/** Asks the API to copy the server-side BankID result onto the public listing badge. Best effort. */
export async function syncBankIdBadge() {
  const base = paymentsApiBase();
  if (!base) return;
  try {
    const { firebaseAuth } = await import("@/lib/firebase/client");
    const token = await firebaseAuth().currentUser?.getIdToken();
    if (!token) return;
    await fetch(`${base}/api/identity/bankid/sync`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  } catch {
    // The badge catches up on the next BankID verification or publish.
  }
}
