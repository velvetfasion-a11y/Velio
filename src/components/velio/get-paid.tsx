"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Wallet } from "lucide-react";
import { connectOnboardingLink, connectStatus, createAccountSession, createConnectAccount, type ConnectStatus } from "@/lib/stripe/api";
import { paymentsMode, showTestBadge, stripePublishableKey } from "@/lib/stripe/config";

export function GetPaidCard() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<ConnectStatus | null>(null);
  const [panel, setPanel] = useState<React.ReactNode>(null);
  const mode = paymentsMode();
  const complete = status?.onboardingStatus === "complete";

  // Always ask Stripe (through velio-api) instead of trusting a cached flag: a missed webhook or a
  // return from hosted onboarding must never leave the worker stuck on "not completed".
  const refresh = useCallback(async () => {
    if (mode === "demo") return;
    try {
      setStatus(await connectStatus());
    } catch {
      // Not signed in yet or the API is unreachable; the button still works.
    }
  }, [mode]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const start = async () => {
    setError("");
    if (mode === "demo") {
      setOpen(true);
      return;
    }
    setBusy(true);
    try {
      const account = await createConnectAccount();
      setStatus(account);
      if (account.onboardingStatus === "complete") return;
      // Embedded onboarding needs a publishable key from the same Stripe mode as velio-api.
      // On a mismatch (e.g. pk_test on the site, live API) use Stripe's hosted onboarding instead.
      const sameMode = typeof account.livemode === "boolean" ? account.livemode === (mode === "live") : true;
      if (!sameMode) {
        const link = await connectOnboardingLink();
        if (!link.url) throw new Error("Stripe-länken kunde inte skapas");
        window.location.assign(link.url);
        return;
      }
      const [{ loadConnectAndInitialize }, kit] = await Promise.all([
        import("@stripe/connect-js"),
        import("@stripe/react-connect-js"),
      ]);
      const instance = loadConnectAndInitialize({
        publishableKey: stripePublishableKey(),
        fetchClientSecret: async () => {
          const session = await createAccountSession();
          return session.clientSecret;
        },
        appearance: {
          overlays: "dialog",
          variables: {
            colorPrimary: "#6B4226",
            colorText: "#1A1A1A",
            buttonBorderRadius: "999px",
            fontFamily: "Inter, -apple-system, sans-serif",
          },
        },
      });
      const { ConnectComponentsProvider, ConnectAccountOnboarding } = kit;
      setPanel(
        <ConnectComponentsProvider connectInstance={instance}>
          <ConnectAccountOnboarding
            onExit={() => {
              setOpen(false);
              void refresh();
            }}
          />
        </ConnectComponentsProvider>,
      );
      setOpen(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Utbetalningar kunde inte öppnas");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-5 rounded-[1.2rem] border border-line bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-wide text-[#6B4226]">FÅ BETALT</p>
          <h3 className="mt-1 text-lg font-semibold">Utbetalning till ditt konto</h3>
        </div>
        {showTestBadge() ? <span className="rounded-full bg-[#F3EEE8] px-2.5 py-1 text-[11px] font-semibold text-[#6B4226]">Testläge</span> : null}
      </div>
      {complete ? (
        <p className="mt-3 flex items-center gap-2 rounded-2xl bg-[#EEF7F0] px-3 py-3 text-sm font-semibold text-[#166534]">
          <CheckCircle2 className="size-4" />
          Klart. Du kan ta emot betalningar och utbetalningar.
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {status?.accountId ? "Din Stripe-registrering är inte klar än. Fortsätt där du slutade." : "Du får betalt när jobbet är klart."}
          </p>
          {status?.accountState === "rejected" ? (
            <p className="mt-2 text-sm text-[#9B2C2C]">Stripe har stoppat kontot. Kontakta supporten så hjälper vi dig.</p>
          ) : null}
          <ol className="mt-3 space-y-1 text-sm text-muted">
            <li>1. Koppla kontot</li>
            <li>2. Bekräfta uppgifterna</li>
            <li>3. Ta emot utbetalningar</li>
          </ol>
          <button
            type="button"
            disabled={busy}
            onClick={() => void start()}
            className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#6B4226] text-sm font-semibold text-white disabled:opacity-60"
          >
            <Wallet className="size-4" />
            {busy ? "Öppnar Stripe…" : status?.accountId ? "Slutför registreringen" : "Få betalt"}
          </button>
        </>
      )}
      {error ? <p className="mt-2 text-sm text-[#9B2C2C]">{error}</p> : null}
      {open && mode === "demo" ? (
        <p className="mt-3 rounded-2xl bg-sand px-3 py-3 text-sm leading-relaxed text-muted">
          Testläge. Kontokopplingen visas här i appen när testnyckeln och betaltjänsten är på plats. Ingen uppgift lämnar den här sidan.
        </p>
      ) : null}
      {open && mode !== "demo" && !complete ? <div className="mt-4">{panel}</div> : null}
    </section>
  );
}
