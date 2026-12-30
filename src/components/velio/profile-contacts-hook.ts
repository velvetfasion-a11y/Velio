"use client";

import { useEffect, useState } from "react";
import { useVelio } from "@/lib/velio/store";
import { isCloudActive } from "@/lib/firebase/session";
import { resolveProfileContacts, type ContactAuth } from "@/lib/velio/profile-contacts";

type Source = "users" | "profiles" | "businesses";
type Status = "loading" | "ready" | "error";
type State = {
  uid: string;
  attempt: number;
  data: Partial<Record<Source, Record<string, unknown>>>;
  status: Record<Source, Status>;
  auth: ContactAuth;
};

const SOURCES: Source[] = ["users", "profiles", "businesses"];

/** Reads the current account directly, so the card never depends on a stale persisted profile. */
export function useProfileContacts() {
  const loggedIn = useVelio((s) => s.loggedIn);
  const accountId = useVelio((s) => s.accountId);
  const profile = useVelio((s) => s.profile);
  const [state, setState] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const unsubs: Array<() => void> = [];
    void (async () => {
      try {
        const { isCloudActive } = await import("@/lib/firebase/session");
        if (cancelled) return;
        if (!loggedIn || !accountId || !isCloudActive()) {
          setActive(false);
          setState(null);
          return;
        }
        setActive(true);
        const [{ firebaseAuth, firebaseDb }, { doc, onSnapshot }, { onUserChanged }] = await Promise.all([
          import("@/lib/firebase/client"),
          import("firebase/firestore"),
          import("@/lib/firebase/profile-auth"),
        ]);
        if (cancelled) return;
        const auth = firebaseAuth();
        const current = auth.currentUser?.uid === accountId ? auth.currentUser : null;
        setState({
          uid: accountId,
          attempt,
          data: {},
          status: { users: "loading", profiles: "loading", businesses: "loading" },
          auth: current ? { email: current.email, phoneNumber: current.phoneNumber, providerData: current.providerData.map((p) => ({ email: p.email, phoneNumber: p.phoneNumber })) } : null,
        });
        const update = (fn: (s: State) => State) => {
          if (cancelled) return;
          setState((s) => (s && s.uid === accountId && s.attempt === attempt ? fn(s) : s));
        };
        unsubs.push(onUserChanged(auth, (user) => {
          if (!user || user.uid !== accountId) {
            update((s) => ({ ...s, auth: null, data: {} }));
            return;
          }
          update((s) => ({
            ...s,
            auth: { email: user.email, phoneNumber: user.phoneNumber, providerData: user.providerData.map((p) => ({ email: p.email, phoneNumber: p.phoneNumber })) },
          }));
        }));
        for (const source of SOURCES) {
          unsubs.push(onSnapshot(
            doc(firebaseDb(), source, accountId),
            { includeMetadataChanges: true },
            (snap) => update((s) => ({
              ...s,
              data: { ...s.data, [source]: snap.exists() ? snap.data() : undefined },
              status: { ...s.status, [source]: snap.metadata.fromCache ? "loading" : "ready" },
            })),
            () => update((s) => ({ ...s, status: { ...s.status, [source]: "error" } })),
          ));
        }
        const timer = window.setTimeout(() => update((s) => ({
          ...s,
          status: {
            users: s.status.users === "loading" ? "error" : s.status.users,
            profiles: s.status.profiles === "loading" ? "error" : s.status.profiles,
            businesses: s.status.businesses === "loading" ? "error" : s.status.businesses,
          },
        })), 8000);
        unsubs.push(() => window.clearTimeout(timer));
      } catch {
        if (!cancelled) {
          setActive(true);
          setState({
            uid: accountId ?? "",
            attempt,
            data: {},
            status: { users: "error", profiles: "error", businesses: "error" },
            auth: null,
          });
        }
      }
    })();
    return () => {
      cancelled = true;
      for (const unsub of unsubs) unsub();
    };
  }, [loggedIn, accountId, attempt]);

  const current = state && state.uid === accountId && state.attempt === attempt ? state : null;
  const cloud = isCloudActive() || active;
  const resolved = cloud && loggedIn
    ? resolveProfileContacts({ ...current?.data, auth: current?.auth })
    : resolveProfileContacts({ local: { phone: profile.phone, email: profile.email } });

  const settled = cloud && loggedIn
    ? Boolean(current) && SOURCES.every((s) => current!.status[s] === "ready")
    : true;
  const phone = Boolean(resolved.phone);
  const email = Boolean(resolved.email);
  const unknown = (!phone || !email) && !settled;
  const failed = unknown && Boolean(current) && SOURCES.some((s) => current!.status[s] === "error");

  return {
    phone,
    email,
    phoneValue: resolved.phone,
    emailValue: resolved.email,
    loading: unknown && !failed,
    failed,
    retry: () => setAttempt((n) => n + 1),
  };
}
