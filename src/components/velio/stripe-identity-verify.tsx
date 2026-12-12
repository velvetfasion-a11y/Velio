"use client";

import { useEffect, useState } from "react";
import { loadStripe } from "@stripe/stripe-js/pure";
import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase, stripePublishableKey } from "@/lib/stripe/config";
import { useVelio } from "@/lib/velio/store";
import { identityPrimaryButtonClass, identitySecondaryButtonClass } from "@/components/velio/ui";

const STRIPE_IDENTITY_UNAVAILABLE = "ID-kontrollen är inte aktiverad ännu. Inget dokument har skickats.";

function readableIdentityError(input: { code?: string; message?: string }, fallback: string) {
  const code = input.code || "";
  const message = input.message || "";
  if (code === "stripe_identity_unavailable" || /stripe_identity_unavailable|not set up to use Identity/i.test(`${code} ${message}`)) {
    return STRIPE_IDENTITY_UNAVAILABLE;
  }
  return message || fallback;
}

type Start = {
  configured?: boolean;
  clientSecret?: string;
  sessionId?: string;
  message?: string;
  error?: string;
};

type Complete = {
  configured?: boolean;
  status?: "verified" | "processing" | "requires_input" | "canceled" | "failed";
  name?: string;
  ageBand?: string;
  message?: string;
  error?: string;
};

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

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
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
  const verifiedName = useVelio((state) => state.verifiedName);
  const openLogin = useVelio((state) => state.openLogin);
  const [phase, setPhase] = useState<"idle" | "wait" | "soon" | "done" | "failed">(idVerified && idMethod === "stripe_identity" ? "done" : "idle");
  const [error, setError] = useState("");

  useEffect(() => {
    const key = stripePublishableKey();
    if (key) void loadStripe(key);
  }, []);

  const confirm = async () => {
    let last: Complete = {};
    for (let attempt = 0; attempt < 5; attempt += 1) {
      last = await postStripe<Complete>("/api/identity/stripe/complete");
      if (last.status === "verified") return last;
      if (last.status === "canceled" || last.status === "requires_input" || last.status === "failed") return last;
      await sleep(1500);
    }
    return last;
  };

  const start = async () => {
    setError("");
    setPhase("wait");
    try {
      const key = stripePublishableKey();
      if (!key) {
        setPhase("soon");
        return;
      }
      const started = await postStripe<Start>("/api/identity/stripe/start");
      if (!started.configured || !started.clientSecret) {
        setPhase("soon");
        setError(started.message || "");
        return;
      }
      const stripe = await loadStripe(key);
      if (!stripe) throw new Error("ID-kontrollen kunde inte startas");
      const result = await stripe.verifyIdentity(started.clientSecret);
      if (result.error) {
        setPhase("failed");
        setError(readableIdentityError({ message: result.error.message }, "ID-kontrollen avbröts."));
        return;
      }
      const done = await confirm();
      if (done.status === "verified") {
        useVelio.setState({
          idVerified: true,
          idMethod: "stripe_identity",
          idStatus: "verified",
          verifiedName: done.name || null,
          ...(done.ageBand === "adult" || done.ageBand === "youth_16_17" || done.ageBand === "minor_13_15" || done.ageBand === "under_13"
            ? { ageBand: done.ageBand }
            : {}),
        });
        setPhase("done");
        onVerified?.(done.name || "");
        return;
      }
      setPhase("failed");
      setError(done.message || "ID-kontrollen är inte klar ännu.");
    } catch (reason) {
      const message = readableIdentityError(
        { message: reason instanceof Error ? reason.message : "" },
        "ID-kontrollen kunde inte startas",
      );
      if (/kommer snart|failed to fetch|networkerror|load failed/i.test(message)) {
        setPhase("soon");
        return;
      }
      setPhase("failed");
      setError(message);
    }
  };

  if (!loggedIn) {
    return (
      <button type="button" onClick={() => openLogin("methods")} className={buttonClass}>
        Logga in och verifiera med ID-handling
      </button>
    );
  }

  if (phase === "done" || (idVerified && idMethod === "stripe_identity")) {
    return (
      <p className="rounded-2xl bg-sand px-3 py-3 text-sm">
        ID-handlingen är kontrollerad{verifiedName ? ` · ${verifiedName}` : ""}. Bilderna sparas inte i VELIO.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {phase === "soon" ? (
        <p className="rounded-2xl bg-sand px-3 py-3 text-sm leading-relaxed">
          ID-kontrollen är inte aktiverad ännu. Inget dokument skickas innan dess.
        </p>
      ) : null}
      {phase === "wait" ? (
        <div role="status" aria-live="polite" className="flex h-12 items-center justify-center gap-2.5 rounded-full bg-[#F7C948] text-[15px] font-semibold text-[#1a1a1a]">
          <span className="size-4 animate-spin rounded-full border-2 border-[#1a1a1a]/30 border-t-[#1a1a1a]" aria-hidden />
          Laddar…
        </div>
      ) : (
        <button type="button" onClick={() => void start()} className={buttonClass}>
          {phase === "failed" ? "Försök med ID-handling igen" : "Verifiera med ID-handling och selfie"}
        </button>
      )}
      {error ? <p className="text-sm text-red-800">{error}</p> : null}
      <p className="text-xs leading-snug text-muted">
        Pass, körkort eller nationellt ID-kort, plus en selfie som tas i kameran. VELIO sparar att kontrollen är klar, inte bilderna.
      </p>
    </div>
  );
}
