import { IdentityChoice } from "@/components/velio/identity-choice";
import { useVelio } from "@/lib/velio/store";
import { ScreenHeader } from "@/components/velio/ui";

export function VerifyIdScreen() {
  const go = useVelio((state) => state.go);
  const idVerified = useVelio((state) => state.idVerified);
  return (
    <div className="px-5 pt-4 pb-8">
      <ScreenHeader title="ID-kontroll" />
      <p className="mt-2 text-[1rem] leading-relaxed text-muted">
        Legitimation och selfie behövs för VELIO Business.
      </p>
      <div className="mt-5">
        <IdentityChoice onStripeVerified={() => go("profile")} onBankIdVerified={() => go("profile")} />
      </div>
      {idVerified ? (
        <button type="button" onClick={() => go("profile")} className="mt-4 h-12 w-full rounded-full bg-brown text-[1rem] font-semibold text-paper">
          Tillbaka till profilen
        </button>
      ) : null}
    </div>
  );
}
