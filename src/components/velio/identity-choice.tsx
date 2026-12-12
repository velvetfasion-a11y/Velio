"use client";

import { BankIdVerify } from "@/components/velio/bankid-verify";
import { StripeIdentityVerify } from "@/components/velio/stripe-identity-verify";
import { useVelio } from "@/lib/velio/store";

/**
 * ID-handling och selfie is first while Production BankID approval is pending.
 * To put BankID back on top: swap the two blocks, pass emphasis="primary" to
 * BankIdVerify, and emphasis="secondary" to StripeIdentityVerify.
 */
export function IdentityChoice({
  onStripeVerified,
  onBankIdVerified,
  stripeHint = "Pass, körkort eller nationellt ID-kort. Selfien måste tas live, inte som ett uppladdat foto.",
  bankCompact = false,
}: {
  onStripeVerified?: (name: string) => void;
  onBankIdVerified?: (name: string) => void;
  stripeHint?: string;
  bankCompact?: boolean;
}) {
  const idVerified = useVelio((state) => state.idVerified);
  const idMethod = useVelio((state) => state.idMethod);
  const stripeDone = idVerified && idMethod === "stripe_identity";
  const bankDone = idVerified && idMethod !== "stripe_identity" && idMethod !== "demo";

  return (
    <div>
      {bankDone ? null : (
        <div>
          <p className="text-sm font-semibold">ID-handling och selfie</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">{stripeHint}</p>
          <div className="mt-3">
            <StripeIdentityVerify onVerified={onStripeVerified} />
          </div>
        </div>
      )}
      {stripeDone ? null : (
        <div className={bankDone ? "" : "mt-6 border-t border-line pt-5"}>
          <p className="text-sm font-semibold">BankID</p>
          <BankIdVerify onVerified={onBankIdVerified} compact={bankCompact} emphasis="secondary" />
        </div>
      )}
    </div>
  );
}
