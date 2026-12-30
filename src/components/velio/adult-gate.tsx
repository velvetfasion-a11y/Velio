"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useVelio } from "@/lib/velio/store";
import { ADULT_ONLY_MESSAGE } from "@/lib/velio/adult-only";

export function AdultConfirmation() {
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const accountId = useVelio((s) => s.accountId);
  const logout = useVelio((s) => s.logout);
  const submit = async () => {
    if (!checked || !accountId || busy) return;
    setBusy(true);
    setError("");
    try {
      const [{ firebaseDb, firebaseAuth }, { doc, serverTimestamp, updateDoc }] = await Promise.all([
        import("@/lib/firebase/client"),
        import("firebase/firestore"),
      ]);
      if (firebaseAuth().currentUser?.uid !== accountId) throw new Error("account_changed");
      await updateDoc(doc(firebaseDb(), "users", accountId), {
        adultConfirmed: true,
        adultConfirmedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      useVelio.setState({ needsAdultConfirmation: false });
    } catch {
      setError("Det gick inte att spara. Försök igen.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-white px-6">
      <div role="dialog" aria-modal="true" aria-label="Skapa konto" className="w-full max-w-sm">
        <h1 className="font-serif text-[2rem] text-ink">Skapa konto</h1>
        <label className="mt-5 flex min-h-12 items-center gap-3 text-[1rem] text-ink">
          <input type="checkbox" required checked={checked} onChange={(e) => setChecked(e.target.checked)} className="size-5 accent-[#111111]" />
          <span>Jag har fyllt 18 år</span>
        </label>
        {error ? <p role="alert" className="mt-3 text-red-700">{error}</p> : null}
        <button type="button" disabled={!checked || busy} onClick={() => void submit()} className="mt-5 h-12 w-full rounded-full bg-[#111111] font-semibold text-white disabled:opacity-40">
          Fortsätt
        </button>
        <button type="button" disabled={busy} onClick={() => logout()} className="mt-3 h-11 w-full text-ink underline">
          Logga ut
        </button>
      </div>
    </div>
  );
}

export function AdultGate() {
  const loggedIn = useVelio((s) => s.loggedIn);
  const accountId = useVelio((s) => s.accountId);
  const ageBand = useVelio((s) => s.ageBand);
  const idVerified = useVelio((s) => s.idVerified);
  const needs = useVelio((s) => s.needsAdultConfirmation);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Retry on the server when a verified ID check did not return a birth date,
  // and update the age status when someone previously under 18 has turned 18.
  useEffect(() => {
    if (!loggedIn || !accountId || !idVerified || ageBand === "adult") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const [{ firebaseAuth }, { paymentsApiBase }] = await Promise.all([
            import("@/lib/firebase/client"),
            import("@/lib/stripe/config"),
          ]);
          const user = firebaseAuth().currentUser;
          const base = paymentsApiBase();
          if (cancelled || !user || user.uid !== accountId || !base) return;
          const token = await user.getIdToken();
          if (cancelled) return;
          await fetch(base + "/api/support/identity/age", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
            body: "{}",
          });
        } catch {
          /* The server retries later; never ask for a self-entered birth date. */
        }
      })();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loggedIn, accountId, idVerified, ageBand]);

  if (!mounted || !loggedIn) return null;
  if (ageBand === "under_18") {
    return createPortal(
      <div role="alertdialog" aria-modal="true" aria-label={ADULT_ONLY_MESSAGE} className="fixed inset-0 z-[2147483647] flex items-center justify-center bg-white px-2">
        <p className="whitespace-nowrap text-center text-[clamp(0.75rem,4.1vw,1.25rem)] font-semibold text-[#111111]">{ADULT_ONLY_MESSAGE}</p>
      </div>,
      document.body,
    );
  }
  if (needs && ageBand !== "adult") return createPortal(<AdultConfirmation />, document.body);
  return null;
}
