"use client";

import { useEffect, useState } from "react";
import { paymentsApiBase } from "@/lib/stripe/config";
import { useVelio } from "@/lib/velio/store";

export type BankIdStatus = {
  configured: boolean;
  /** Which BankID environment the Idura broker talks to. "test" = BankID test server (CUST app needed). */
  environment: "test" | "production" | "unconfigured" | string;
  isTestMode: boolean;
  brokerDomain?: string;
};

const unknownStatus: BankIdStatus = { configured: false, environment: "unconfigured", isTestMode: false };

/** null while unknown. configured is true only when the BankID API reports Idura and the encryption key are both set. */
let cachedStatus: BankIdStatus | null = null;
let inflight: Promise<BankIdStatus> | null = null;

export function fetchBankIdStatus(): Promise<BankIdStatus> {
  if (cachedStatus !== null) return Promise.resolve(cachedStatus);
  if (inflight) return inflight;
  const base = paymentsApiBase();
  if (!base) {
    cachedStatus = unknownStatus;
    return Promise.resolve(cachedStatus);
  }
  inflight = fetch(`${base}/api/identity/bankid/status`)
    .then((response) => (response.ok ? response.json() : { configured: false }))
    .then((data: { configured?: boolean; environment?: string; isTestMode?: boolean; brokerDomain?: string }) => {
      const environment = typeof data.environment === "string" ? data.environment : "unconfigured";
      cachedStatus = {
        configured: data.configured === true,
        environment,
        isTestMode: data.isTestMode === true || environment === "test",
        ...(typeof data.brokerDomain === "string" ? { brokerDomain: data.brokerDomain } : {}),
      };
      return cachedStatus;
    })
    .catch(() => {
      cachedStatus = unknownStatus;
      return cachedStatus;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function fetchBankIdConfigured(): Promise<boolean> {
  return fetchBankIdStatus().then((status) => status.configured);
}

export function useBankIdStatus(): BankIdStatus | null {
  const [status, setStatus] = useState<BankIdStatus | null>(cachedStatus);
  useEffect(() => {
    let alive = true;
    void fetchBankIdStatus().then((value) => {
      if (alive) setStatus(value);
    });
    return () => {
      alive = false;
    };
  }, []);
  return status;
}

export function useBankIdConfigured(): boolean | null {
  const status = useBankIdStatus();
  return status === null ? null : status.configured;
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
