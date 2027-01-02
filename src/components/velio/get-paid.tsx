"use client";

import { friendlyFailure } from "@/lib/velio/error-dialog";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Wallet } from "lucide-react";
import { connectOnboardingLink, connectStatus, hostedPayoutLink, createAccountSession, createConnectAccount, type ConnectStatus } from "@/lib/stripe/api";
import { paymentsMode, showTestBadge, stripePublishableKey } from "@/lib/stripe/config";
import { safeError } from "@/lib/velio/safe-error";
import { GET_PAID_ANCHOR_ID } from "@/lib/velio/payout-cta";
import { HiddenPayoutForm, PayoutStatusBadge, payoutStatusLines, payoutStatusOf } from "@/components/velio/payout-onboarding-form";

export function GetPaidCard() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<ConnectStatus | null>(null);
  const [panel, setPanel] = useState<React.ReactNode>(null);
  const mode = paymentsMode();
  // VE-36: Verifieras / Klar för utbetalning / Behöver komplettering for accounts made with the in-app form.
  // For those, "Klart" needs payouts to be enabled too (Stripe can review an account after transfers are active).
  const hiddenState = status?.hiddenOnboarding && status.onboardingMode === "hidden" ? payoutStatusOf(status) : "none";
  const complete = hiddenState !== "none" ? hiddenState === "ready" : status?.onboardingStatus === "complete";
  const statusLines = hiddenState === "needs_info" || hiddenState === "rejected" ? payoutStatusLines(status) : [];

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

  // The in-app form covers identity, ID photo, personnummer, bank and terms. Anything else Stripe still asks for
  // (needs "support") goes to the hosted onboarding page for this helper's own account.
  const needsHosted = Boolean(
    status?.hiddenOnboarding &&
      status.onboardingMode === "hidden" &&
      status.accountId &&
      hiddenState !== "ready" &&
      hiddenState !== "rejected" &&
      (status.needs || []).includes("support"),
  );
  const openHosted = async () => {
    setError("");
    setBusy(true);
    try {
      const link = await hostedPayoutLink();
      if (!link.url) throw new Error("Sidan kunde inte öppnas");
      window.location.assign(link.url);
    } catch (reason) {
      setError(friendlyFailure(reason, safeError(reason, "Utbetalningar kunde inte öppnas", "payout"), { source: "get-paid" }));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setError("");
    if (mode === "demo") {
      setError("Utbetalningar öppnas när kontot är kopplat.");
      return;
    }
    setBusy(true);
    try {
      const account = await createConnectAccount();
      setStatus(account);
      const hiddenNeeds = account.hiddenOnboarding && account.onboardingMode === "hidden" ? account.needs || [] : [];
      if (account.onboardingStatus === "complete" && !hiddenNeeds.length) return;
      // Server flag CONNECT_HIDDEN_ONBOARDING: the in-app form replaces Stripe's onboarding.
      if (account.hiddenOnboarding) {
        // Only the ID photos are missing: go straight to that step instead of the whole form.
        const onlyDocument = hiddenNeeds.length > 0 && hiddenNeeds.every((need) => need === "document");
        setPanel(
          <HiddenPayoutForm
            mode={onlyDocument ? "document" : "onboard"}
            initialResult={onlyDocument ? account : null}
            onCancel={() => setOpen(false)}
            onDone={() => {
              setOpen(false);
              void refresh();
            }}
          />,
        );
        setOpen(true);
        return;
      }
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
            colorPrimary: "#1F3D2B",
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
      setError(friendlyFailure(reason, safeError(reason, "Utbetalningar kunde inte öppnas", "payout"), { source: "get-paid" }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id={GET_PAID_ANCHOR_ID} className="mt-5 scroll-mt-4 rounded-[1.2rem] border border-line bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[0.8125rem] font-semibold tracking-wide text-[#1F3D2B]">FÅ BETALT</p>
          <h3 className="mt-1 text-lg font-semibold">Utbetalning till ditt konto</h3>
        </div>
        {hiddenState !== "none" ? <PayoutStatusBadge status={hiddenState} /> : null}
        {showTestBadge() ? <span className="rounded-full bg-[#F3EEE8] px-2.5 py-1 text-[0.8125rem] font-semibold text-[#6B4226]">Testläge</span> : null}
      </div>
      {!complete && mode !== "demo" && hiddenState !== "verifying" && status?.accountState !== "rejected" ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void (needsHosted ? openHosted() : start())}
          className="mt-3 block w-full rounded-2xl bg-[#FFFBEB] px-3 py-2.5 text-left text-[1rem] leading-snug font-semibold text-[#92400E] disabled:opacity-60"
          role="status"
        >
          Påminnelse: slutför din utbetalningsinfo. Kunder kan inte betala dig förrän den är klar.
          <span className="mt-1 block font-bold text-[#111111] underline underline-offset-2">Lägg till utbetalningsinfo →</span>
        </button>
      ) : null}
      {complete ? (
        <p className="mt-3 flex items-center gap-2 rounded-2xl bg-[#EEF7F0] px-3 py-3 text-[1rem] font-semibold text-[#166534]">
          <CheckCircle2 className="size-4" />
          Klart. Du kan få betalt.
        </p>
      ) : (
        <>
          <p className="mt-2 text-[1rem] leading-relaxed text-muted">
            {hiddenState === "verifying"
              ? "Vi kontrollerar dina uppgifter. Det brukar gå snabbt, och du kan redan nu ta uppdrag."
              : hiddenState === "needs_info"
                ? "Vi behöver lite mer innan vi kan betala ut till dig."
                : status?.accountId
                  ? "Registreringen är inte klar. Fortsätt där du slutade."
                  : "Beloppet syns i ditt saldo när kunden betalar."}
          </p>
          {status?.accountState === "rejected" ? (
            <p className="mt-2 text-[1rem] text-[#9B2C2C]">
              {status.hiddenOnboarding ? "Kontot är stoppat." : "Stripe har stoppat kontot."} Kontakta supporten så hjälper vi dig.
            </p>
          ) : null}
          {statusLines.length ? (
            <ul className="mt-2 space-y-1 text-[1rem] text-[#8A5A00]">
              {statusLines.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : status?.hiddenOnboarding && hiddenState === "none" && status.messages?.length ? (
            <ul className="mt-2 space-y-1 text-[1rem] text-[#9B2C2C]">
              {status.messages.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : null}
          {hiddenState === "none" ? (
            <ol className="mt-3 space-y-1 text-[1rem] text-muted">
              <li>1. Koppla kontot</li>
              <li>2. Bekräfta uppgifterna</li>
              <li>3. Ta emot utbetalningar</li>
            </ol>
          ) : null}
          {needsHosted ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void openHosted()}
              className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#1F3D2B] text-[1.0625rem] font-semibold text-white disabled:opacity-50"
            >
              <Wallet className="size-4" />
              {busy ? "Öppnar…" : "Komplettera på den säkra sidan"}
            </button>
          ) : hiddenState === "verifying" ? (
            <button type="button" onClick={() => void refresh()} className="mt-3 h-11 w-full rounded-full border border-line text-[1rem] font-semibold">
              Uppdatera status
            </button>
          ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void start()}
            className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#1F3D2B] text-[1.0625rem] font-semibold text-white disabled:opacity-50"
          >
            <Wallet className="size-4" />
            {busy
              ? status?.hiddenOnboarding
                ? "Öppnar…"
                : "Öppnar Stripe…"
              : hiddenState === "needs_info"
                ? "Komplettera"
                : status?.accountId
                  ? "Slutför registreringen"
                  : "Få betalt"}
          </button>
          )}
        </>
      )}
      {error ? <p className="mt-2 text-[1rem] text-[#9B2C2C]">{error}</p> : null}
      {open && mode !== "demo" && !complete ? <div className="mt-4">{panel}</div> : null}
    </section>
  );
}
