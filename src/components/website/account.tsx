"use client";

/**
 * Website account layer for velio.nu (Julia's pre-registration site).
 * Reuses the app's own login sheet (LoginScreen), auth bootstrap (store.bootstrapAuth ->
 * ensureAccount, which creates users/{uid} and profiles/{uid}), adult confirmation, first-name
 * sheet and Stripe Identity check. Nothing here is a second auth or verification system.
 */
import { useEffect } from "react";
import { X } from "lucide-react";
import { useVelio } from "@/lib/velio/store";
import { LoginScreen } from "@/components/velio/login";
import { LegalHost } from "@/components/velio/legal-sheet";
import { AdultConfirmation } from "@/components/velio/adult-gate";
import { FirstNameSheet } from "@/components/velio/first-name";
import { IdentityChoice } from "@/components/velio/identity-choice";
import { hasLiveIdentity } from "@/lib/velio/identity-label";

let booted = false;

/** Starts the app's own auth bootstrap once: same Firebase session, same account creation path. */
export function useWebsiteAccount() {
  const bootstrapAuth = useVelio((s) => s.bootstrapAuth);
  useEffect(() => {
    if (booted) return;
    booted = true;
    void bootstrapAuth();
  }, [bootstrapAuth]);
  const authReady = useVelio((s) => s.authReady);
  const loggedIn = useVelio((s) => s.loggedIn);
  const accountId = useVelio((s) => s.accountId);
  const needsAdult = useVelio((s) => s.needsAdultConfirmation);
  const firstName = useVelio((s) => s.firstName);
  const profileName = useVelio((s) => s.profile.name);
  const shortName = useVelio((s) => s.myIdentity?.shortName);
  const idVerified = useVelio((s) => s.idVerified);
  const idMethod = useVelio((s) => s.idMethod);
  const logout = useVelio((s) => s.logout);
  const name = firstName || (profileName && profileName !== "Medlem" ? profileName : "") || "";
  const needsFirstName = loggedIn && shortName === "Medlem" && !firstName;
  return {
    authReady,
    loggedIn,
    accountId,
    needsAdult: loggedIn && needsAdult,
    needsFirstName,
    name,
    idVerified: loggedIn && hasLiveIdentity(idVerified, idMethod),
    logout,
  };
}

function Overlay({ label, onClose, children }: { label: string; onClose?: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return (
    <div className="fixed inset-0 z-[150] flex items-stretch justify-center bg-black/40 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={label}>
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-white sm:h-auto sm:max-h-[92dvh] sm:w-[420px] sm:rounded-[1.7rem] sm:shadow-2xl">
        {onClose ? (
          <button type="button" aria-label="Stäng" onClick={onClose} className="absolute top-3 right-3 z-20 grid size-10 place-items-center rounded-full bg-white/80 text-ink">
            <X className="size-5" />
          </button>
        ) : null}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
        <LegalHost />
      </div>
    </div>
  );
}

/** The app's login sheet, shown over the website. Closes itself once the person is signed in. */
export function WebsiteLogin({ open, onClose }: { open: boolean; onClose: () => void }) {
  const loggedIn = useVelio((s) => s.loggedIn);
  useEffect(() => {
    if (open && loggedIn) onClose();
  }, [open, loggedIn, onClose]);
  if (!open || loggedIn) return null;
  return (
    <Overlay label="Logga in" onClose={onClose}>
      <LoginScreen start="methods" onClose={onClose} />
    </Overlay>
  );
}

/** Same first-login steps the app shows: 18+ confirmation, then first name when the account has none. */
export function WebsiteAccountGates() {
  const account = useWebsiteAccount();
  if (account.needsAdult) {
    return (
      <div className="fixed inset-0 z-[160] bg-white">
        <AdultConfirmation />
      </div>
    );
  }
  if (account.needsFirstName) {
    return (
      <div className="fixed inset-0 z-[160] bg-white">
        <FirstNameSheet />
      </div>
    );
  }
  return null;
}

/** Helper-only ID check: the same Stripe Identity flow as VELIO Business in the app. */
export function WebsiteHelperId({ open, onClose }: { open: boolean; onClose: () => void }) {
  const account = useWebsiteAccount();
  if (!open || !account.loggedIn) return null;
  return (
    <Overlay label="ID-kontroll" onClose={onClose}>
      <div className="px-6 pt-14 pb-8">
        <p className="text-center font-serif text-[1.55rem] tracking-[0.32em] text-ink">VELIO</p>
        <h2 className="mt-6 font-serif text-[2rem] leading-none text-ink">ID-kontroll</h2>
        <p className="mt-2 text-[1rem] leading-relaxed text-muted">Legitimation och selfie behövs för VELIO Business. Gör den här, så är den redan klar i appen.</p>
        <div className="mt-5">
          <IdentityChoice />
        </div>
        {account.idVerified ? (
          <p className="mt-4 rounded-2xl bg-sand px-3 py-3 text-[1rem]" role="status">Klart. Du är ID-verifierad i VELIO.</p>
        ) : null}
        <div className="mt-6 flex flex-col gap-2">
          <a href="/app/" className="flex h-12 items-center justify-center rounded-full bg-[#111111] text-[1rem] font-semibold text-white">Öppna VELIO</a>
          <button type="button" onClick={onClose} className="h-11 text-[1rem] font-semibold text-ink underline">
            {account.idVerified ? "Stäng" : "Senare"}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
