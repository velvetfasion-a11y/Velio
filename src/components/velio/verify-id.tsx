import { BankIdVerify } from "@/components/velio/bankid-verify";
import { StripeIdentityVerify } from "@/components/velio/stripe-identity-verify";
import { useVelio } from "@/lib/velio/store";
import { ScreenHeader } from "@/components/velio/ui";

export function VerifyIdScreen() {
  const go = useVelio((state) => state.go);
  const idVerified = useVelio((state) => state.idVerified);
  return (
    <div className="px-5 pt-4 pb-8">
      <ScreenHeader title="Verifiera dig" />
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Identiteten behövs för VELIO Business. Använd BankID, eller en ID-handling med en selfie som tas i kameran.
      </p>
      <BankIdVerify onVerified={() => go("profile")} />
      <div className="mt-6 border-t border-line pt-5">
        <p className="text-sm font-semibold">ID-handling och selfie</p>
        <p className="mt-1 text-sm leading-relaxed text-muted">Pass, körkort eller nationellt ID-kort. Selfien måste tas live, inte som ett uppladdat foto.</p>
        <div className="mt-3">
          <StripeIdentityVerify onVerified={() => go("profile")} />
        </div>
      </div>
      {idVerified ? (
        <button type="button" onClick={() => go("profile")} className="mt-4 h-12 w-full rounded-full bg-brown text-sm font-semibold text-paper">
          Tillbaka till profilen
        </button>
      ) : null}
    </div>
  );
}
