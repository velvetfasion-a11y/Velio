"use client";

import { StripeIdentityVerify } from "@/components/velio/stripe-identity-verify";
import { useVelio } from "@/lib/velio/store";

/**
 * Only ID-handling och selfie while Production BankID waits on Swedbank.
 * BankIdVerify is not mounted, so the screen never flashes BankID, Väntar,
 * Starta BankID, or the test-mode instructions.
 * To bring it back once Swedbank approves Production BankID, import
 * BankIdVerify from "@/components/velio/bankid-verify" and render it under
 * the Stripe block:
 *   <BankIdVerify onVerified={onBankIdVerified} compact={bankCompact} emphasis="primary" />
 * and pass emphasis="secondary" to StripeIdentityVerify.
 */
export function IdentityChoice({
  onStripeVerified,
  stripeHint = "Pass, körkort eller nationellt ID-kort. Selfien måste tas live, inte som ett uppladdat foto.",
}: {
  onStripeVerified?: (name: string) => void;
  /** Passed through again when BankIdVerify is rendered after Production BankID approval. */
  onBankIdVerified?: (name: string) => void;
  stripeHint?: string;
  /** Passed through again when BankIdVerify is rendered after Production BankID approval. */
  bankCompact?: boolean;
}) {
  const idVerified = useVelio((state) => state.idVerified);
  const idMethod = useVelio((state) => state.idMethod);
  const bankDone = idVerified && idMethod !== "stripe_identity" && idMethod !== "demo";

  if (bankDone) {
    return <p className="rounded-2xl bg-sand px-3 py-3 text-[1rem]">Identiteten är redan verifierad.</p>;
  }

  return (
    <div>
      <p className="text-[1rem] font-semibold">ID-handling och selfie</p>
      <p className="mt-1 text-[1rem] leading-relaxed text-muted">{stripeHint}</p>
      <div className="mt-3">
        <StripeIdentityVerify onVerified={onStripeVerified} emphasis="primary" />
      </div>
    </div>
  );
}
