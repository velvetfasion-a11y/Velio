"use client";

import { friendlyFailure } from "@/lib/velio/error-dialog";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { loadStripe } from "@stripe/stripe-js/pure";
import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase, stripePublishableKey } from "@/lib/stripe/config";
import { useVelio } from "@/lib/velio/store";
import { identityPrimaryButtonClass, identitySecondaryButtonClass } from "@/components/velio/ui";

const STRIPE_IDENTITY_UNAVAILABLE = "ID-kontrollen är inte aktiverad ännu. Inget dokument har skickats.";

/** Live checks often take 15–45s and sometimes longer. First request is immediate, then every 3s, up to 60 times (3 minutes). */
const COMPLETE_ATTEMPTS = 60;
const COMPLETE_INTERVAL_MS = 3000;

function readableIdentityError(input: { code?: string; message?: string }, fallback: string) {
  const code = input.code || "";
  const message = input.message || "";
  if (code === "stripe_identity_unavailable" || /stripe_identity_unavailable|not set up to use Identity/i.test(`${code} ${message}`)) {
    return STRIPE_IDENTITY_UNAVAILABLE;
  }
  return message || fallback;
}

type Complete = {
  configured?: boolean;
  status?: "verified" | "processing" | "requires_input" | "canceled" | "failed";
  name?: string;
  ageBand?: string;
  message?: string;
  error?: string;
};

type Start = Complete & {
  clientSecret?: string;
  sessionId?: string;
};

type Phase = "idle" | "wait" | "checking" | "processing" | "soon" | "done" | "failed";

async function postStripe<T>(path: string): Promise<T> {
  const base = paymentsApiBase();
  if (!base) throw new Error("ID-kontroll kommer snart");
  const token = await firebaseAuth().currentUser?.getIdToken();
  if (!token) throw new Error("Logga in igen");
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!response.ok) throw new Error(readableIdentityError({ code: data.code, message: data.error }, "ID-kontrollen kunde inte startas"));
  return data;
}

function ageBandOf(value: string | undefined) {
  if (value === "adult" || value === "youth_16_17" || value === "minor_13_15" || value === "under_13") return value;
  return null;
}

function sleep(ms: number, current: () => boolean) {
  return new Promise<void>((resolve) => {
    const endsAt = Date.now() + ms;
    const step = () => {
      if (!current() || Date.now() >= endsAt) {
        resolve();
        return;
      }
      window.setTimeout(step, Math.min(200, endsAt - Date.now()));
    };
    step();
  });
}

export function StripeIdentityVerify({
  onVerified,
  emphasis = "primary",
}: {
  onVerified?: (name: string) => void;
  /** Yellow pill. Pass "secondary" if BankID is restored as the main option. */
  emphasis?: "primary" | "secondary";
}) {
  const buttonClass = emphasis === "primary" ? identityPrimaryButtonClass : identitySecondaryButtonClass;
  const loggedIn = useVelio((state) => state.loggedIn);
  const idVerified = useVelio((state) => state.idVerified);
  const idMethod = useVelio((state) => state.idMethod);
  const idStatus = useVelio((state) => state.idStatus);
  const verifiedName = useVelio((state) => state.verifiedName);
  const openLogin = useVelio((state) => state.openLogin);
  const activeRef = useRef(true);
  const pollGen = useRef(0);
  const recheckRef = useRef<() => Promise<void>>(async () => {});
  const [phase, setPhase] = useState<Phase>(idVerified && idMethod === "stripe_identity" ? "done" : "idle");
  const [error, setError] = useState("");
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const resumePending = loggedIn && !idVerified && (idStatus === "pending" || idStatus === "processing");

  useEffect(() => {
    const key = stripePublishableKey();
    if (key) void loadStripe(key);
  }, []);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const beginPoll = () => {
    const generation = ++pollGen.current;
    const current = () => activeRef.current && pollGen.current === generation;
    return { generation, current };
  };

  const acceptVerified = (done: { name?: string; ageBand?: string }) => {
    if (!activeRef.current) return;
    const ageBand = ageBandOf(done.ageBand);
    useVelio.setState({
      idVerified: true,
      idMethod: "stripe_identity",
      idStatus: "verified",
      verifiedName: done.name || null,
      ...(ageBand ? { ageBand } : {}),
    });
    setPhase("done");
    onVerified?.(done.name || "");
  };

  const confirm = async (current: () => boolean) => {
    let last: Complete = {};
    for (let attempt = 0; attempt < COMPLETE_ATTEMPTS; attempt += 1) {
      if (!current()) return last;
      if (attempt > 0) {
        await sleep(COMPLETE_INTERVAL_MS, current);
        if (!current()) return last;
      }
      last = await postStripe<Complete>("/api/identity/stripe/complete");
      if (!current()) return last;
      if (last.status === "verified") {
        acceptVerified(last);
        return last;
      }
      if (last.status !== "processing") return last;
    }
    return last;
  };

  const settle = (done: Complete, generation: number) => {
    if (!activeRef.current || pollGen.current !== generation || done.status === "verified") return;
    if (done.status === "processing") {
      setError("");
      setPhase("processing");
      return;
    }
    setPhase("failed");
    setError(done.message || "ID-kontrollen är inte klar ännu.");
  };

  const fail = (reason: unknown, generation: number) => {
    if (!activeRef.current || pollGen.current !== generation) return;
    const message = readableIdentityError(
      { message: reason instanceof Error ? reason.message : "" },
      "ID-kontrollen kunde inte startas",
    );
    if (/kommer snart/i.test(message)) {
      setPhase("soon");
      return;
    }
    setPhase("failed");
    // Network and unexpected failures: friendly popup instead of "inte aktiverad ännu".
    setError(friendlyFailure(reason, message, { source: "stripe-identity" }));
  };

  const recheck = async () => {
    const { generation, current } = beginPoll();
    setError("");
    setPhase("checking");
    try {
      settle(await confirm(current), generation);
    } catch (reason) {
      fail(reason, generation);
    }
  };

  const start = async () => {
    const { generation, current } = beginPoll();
    setError("");
    setPhase("wait");
    try {
      const key = stripePublishableKey();
      if (!key) {
        setPhase("soon");
        return;
      }
      const started = await postStripe<Start>("/api/identity/stripe/start");
      if (!current()) return;
      if (started.status === "verified") {
        acceptVerified(started);
        return;
      }
      if (started.status === "processing") {
        setPhase("checking");
        settle(await confirm(current), generation);
        return;
      }
      if (!started.configured || !started.clientSecret) {
        setPhase("soon");
        setError(started.message || "");
        return;
      }
      const stripe = await loadStripe(key);
      if (!current()) return;
      if (!stripe) throw new Error("ID-kontrollen kunde inte startas");
      const result = await stripe.verifyIdentity(started.clientSecret);
      if (!current()) return;
      if (result.error) {
        setPhase("failed");
        setError(friendlyFailure(result.error.message, readableIdentityError({ message: result.error.message }, "ID-kontrollen avbröts."), { source: "stripe-identity" }) || readableIdentityError({ message: result.error.message }, "ID-kontrollen avbröts."));
        return;
      }
      setPhase("checking");
      settle(await confirm(current), generation);
    } catch (reason) {
      fail(reason, generation);
    }
  };

  recheckRef.current = recheck;

  useLayoutEffect(() => {
    if (!loggedIn || idVerified) return;
    if (idStatus !== "pending" && idStatus !== "processing") return;
    // Only the idle screen auto-resumes, so a finished poll or a real failure is not restarted.
    if (phaseRef.current !== "idle") return;
    void recheckRef.current();
  }, [idStatus, idVerified, loggedIn]);

  if (!loggedIn) {
    return (
      <button type="button" onClick={() => openLogin("methods")} className={buttonClass}>
        Logga in och verifiera med ID-handling
      </button>
    );
  }

  if (phase === "done" || (idVerified && idMethod === "stripe_identity")) {
    return (
      <p className="rounded-2xl bg-sand px-3 py-3 text-[1rem]">
        ID-handlingen är kontrollerad{verifiedName ? ` · ${verifiedName}` : ""}. Bilderna sparas inte i VELIO.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {phase === "soon" ? (
        <p className="rounded-2xl bg-sand px-3 py-3 text-[1rem] leading-relaxed">
          ID-kontrollen är inte igång än.
        </p>
      ) : null}
      {phase === "processing" ? (
        <div>
          <p role="status" aria-live="polite" className="rounded-2xl bg-sand px-3 py-3 text-[1rem] leading-relaxed">
            Granskas fortfarande. Du behöver inte skanna igen.
          </p>
          <button type="button" onClick={() => void recheck()} className={`${buttonClass} mt-3`}>
            Uppdatera status
          </button>
          <button type="button" onClick={() => void start()} className="mt-2 block w-full text-center text-[0.8125rem] text-muted underline">
            Starta om kontrollen
          </button>
        </div>
      ) : phase === "wait" || phase === "checking" || (phase === "idle" && resumePending) ? (
        <div className="space-y-2">
          <div role="status" aria-live="polite" className="flex h-12 items-center justify-center gap-2.5 rounded-full bg-[#F7C948] text-[1rem] font-semibold text-[#1a1a1a]">
            <span className="size-4 animate-spin rounded-full border-2 border-[#1a1a1a]/30 border-t-[#1a1a1a]" aria-hidden />
            {phase === "wait" ? "Laddar…" : "Kontrollerar ID…"}
          </div>
          {phase === "wait" ? null : <p className="text-center text-[0.8125rem] leading-snug text-muted">Det tar vanligtvis 10–30 sekunder.</p>}
        </div>
      ) : (
        <button type="button" onClick={() => void start()} className={buttonClass}>
          {phase === "failed" ? "Försök med ID-kontrollen igen" : "Starta ID-kontrollen"}
        </button>
      )}
      {error && (phase === "failed" || phase === "soon") ? <p className="text-[1rem] text-red-800">{error}</p> : null}
      <p className="text-[0.8125rem] leading-snug text-muted">
        Pass, körkort eller ID-kort och en selfie. VELIO sparar inte bilderna.
      </p>
    </div>
  );
}
