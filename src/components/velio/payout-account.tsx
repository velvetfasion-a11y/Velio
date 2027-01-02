"use client";

import { friendlyFailure } from "@/lib/velio/error-dialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Landmark } from "lucide-react";
import { connectOnboardingLink, createAccountSession, createConnectAccount, manageConnectAccount } from "@/lib/stripe/api";
import { paymentsMode, stripePublishableKey } from "@/lib/stripe/config";
import { refreshWalletBalance } from "@/lib/velio/wallet-sync";
import type { WalletState } from "@/lib/velio/wallet";
import { safeError } from "@/lib/velio/safe-error";
import { HiddenPayoutForm } from "@/components/velio/payout-onboarding-form";

/**
 * "Utbetalningskonto & kort". Three states:
 * none (Lägg till) and pending (Fortsätt) open Stripe Connect onboarding, connected (Ändra) opens the Stripe dashboard.
 */
export function PayoutAccountCard({ account, autoStart = false, onClose }: { account: WalletState["account"]; autoStart?: boolean; onClose?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<ReactNode>(null);
  const mode = paymentsMode();
  const started = useRef(false);

  const onboard = async () => {
    const created = await createConnectAccount();
    const hiddenNeeds = created.hiddenOnboarding && created.onboardingMode === "hidden" ? created.needs || [] : [];
    if (created.onboardingStatus === "complete" && !hiddenNeeds.length) {
      await refreshWalletBalance();
      return;
    }
    // Server flag CONNECT_HIDDEN_ONBOARDING: the in-app form replaces Stripe's onboarding.
    if (created.hiddenOnboarding) {
      // VE-36: when only the ID photos are missing, open that step directly.
      const needs = created.onboardingMode === "hidden" ? created.needs || [] : [];
      const onlyDocument = needs.length > 0 && needs.every((need) => need === "document");
      setPanel(
        <HiddenPayoutForm
          mode={onlyDocument ? "document" : "onboard"}
          initialResult={onlyDocument ? created : null}
          onCancel={() => {
            setPanel(null);
            onClose?.();
          }}
          onDone={closeAndRefresh}
        />,
      );
      return;
    }
    // Embedded onboarding needs a publishable key from the same Stripe mode as velio-api, otherwise use the hosted page.
    const sameMode = typeof created.livemode === "boolean" ? created.livemode === (mode === "live") : true;
    if (!sameMode) {
      const link = await connectOnboardingLink();
      if (!link.url) throw new Error("Stripe-länken kunde inte skapas");
      window.location.assign(link.url);
      return;
    }
    const [{ loadConnectAndInitialize }, kit] = await Promise.all([import("@stripe/connect-js"), import("@stripe/react-connect-js")]);
    const instance = loadConnectAndInitialize({
      publishableKey: stripePublishableKey(),
      fetchClientSecret: async () => (await createAccountSession()).clientSecret,
      appearance: {
        overlays: "dialog",
        variables: { colorPrimary: "#1F3D2B", colorText: "#111111", buttonBorderRadius: "999px", fontFamily: "Inter, -apple-system, sans-serif" },
      },
    });
    const { ConnectComponentsProvider, ConnectAccountOnboarding } = kit;
    setPanel(
      <ConnectComponentsProvider connectInstance={instance}>
        <ConnectAccountOnboarding
          onExit={() => {
            setPanel(null);
            void refreshWalletBalance();
          }}
        />
      </ConnectComponentsProvider>,
    );
  };

  const closeAndRefresh = () => {
    setPanel(null);
    void refreshWalletBalance();
    onClose?.();
  };

  const act = async () => {
    setError("");
    if (mode === "demo") {
      setError("Utbetalningar öppnas när kontot är kopplat.");
      return;
    }
    setBusy(true);
    try {
      if (account.state === "connected") {
        const { url, inApp } = await manageConnectAccount();
        if (inApp) {
          // Accounts made with the in-app form change their bank account here, not in a Stripe dashboard.
          setPanel(
            <HiddenPayoutForm
              mode="bank"
              onCancel={() => {
                setPanel(null);
                onClose?.();
              }}
              onDone={closeAndRefresh}
            />,
          );
          return;
        }
        if (!url) throw new Error("Stripe-länken kunde inte skapas");
        window.location.assign(url);
        return;
      }
      await onboard();
    } catch (reason) {
      setError(friendlyFailure(reason, safeError(reason, "Det gick inte att öppna Stripe", "payout"), { source: "payout-account" }));
    } finally {
      setBusy(false);
    }
  };

  // From the wallet's "Kom igång" row: open the setup page directly.
  useEffect(() => {
    if (!autoStart || started.current) return;
    started.current = true;
    void act();
    // Only when mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  const connected = account.state === "connected";
  const title = connected ? (account.kind === "card" ? "Kort" : "Bankkonto") : "Inget konto kopplat";
  const detail = connected
    ? account.last4
      ? `•••• ${account.last4}`
      : "Kopplat"
    : account.state === "pending"
      ? "Registreringen är inte klar"
      : "Lägg till konto eller kort för uttag";
  const label = connected ? "Ändra" : account.state === "pending" ? "Fortsätt" : "Lägg till";

  return (
    <section className="mt-3 rounded-[1rem] border border-[#E3E5E4] bg-white p-4" aria-label="Utbetalningskonto och kort">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[1rem] font-semibold tracking-wide text-[#1F3D2B]">Utbetalningskonto &amp; kort</h3>
        <span
          className={
            connected
              ? "rounded-full bg-[#EEF7F0] px-2.5 py-1 text-[0.8125rem] font-semibold text-[#166534]"
              : "rounded-full bg-soft px-2.5 py-1 text-[0.8125rem] font-semibold text-muted"
          }
        >
          {connected ? "Kopplat" : account.state === "pending" ? "Pågår" : "Ej kopplat"}
        </span>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-soft">
          <Landmark className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{title}</p>
          <p className="text-[0.9375rem] leading-snug text-muted tabular-nums">{detail}</p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void act()}
          className={
            connected
              ? "h-10 shrink-0 rounded-full border border-line bg-paper px-5 text-[1rem] font-semibold disabled:opacity-50"
              : "h-10 shrink-0 rounded-full bg-[#1F3D2B] px-5 text-[1rem] font-semibold text-white"
          }
        >
          {busy ? "Öppnar…" : label}
        </button>
      </div>
      {error ? <p className="mt-2 text-[1rem] text-[#9B2C2C]">{error}</p> : null}
      {panel ? <div className="mt-4">{panel}</div> : null}
    </section>
  );
}
