"use client";

import { useState } from "react";
import { firstNameOf } from "@/lib/velio/identity";
import { useVelio } from "@/lib/velio/store";

/**
 * Asked once after sign-in when the account has no first name yet (Google and Apple sign-in carry a full name that we do not use).
 * After the ID check, other people see this name as "Förnamn E." taken from the verified name.
 */
export function FirstNameSheet() {
  const showToast = useVelio((state) => state.showToast);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const first = firstNameOf(value);
    if (!first) {
      setError("Skriv ditt förnamn.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { saveFirstName } = await import("@/lib/firebase/cloud");
      const saved = await saveFirstName(first);
      const state = useVelio.getState();
      useVelio.setState({ firstName: saved, profile: { ...state.profile, name: saved } });
      showToast("Tack, " + saved);
    } catch {
      setError("Förnamnet kunde inte sparas. Försök igen.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-[60] flex flex-col justify-end bg-ink/45">
      <div role="dialog" aria-label="Ditt förnamn" className="sheet-in rounded-t-[1.7rem] bg-paper px-5 pt-2.5 pb-6 shadow-soft">
        <div className="mx-auto mb-4 h-[3px] w-9 rounded-full bg-line" />
        <h2 className="font-serif text-[1.85rem] leading-none font-semibold tracking-tight">Vad heter du?</h2>
        <p className="mt-2 text-[1rem] leading-relaxed text-muted">
          Skriv ditt förnamn. Efter ID-kontrollen visas du för andra som förnamn och första bokstaven i efternamnet, till exempel Anna S. Hela namnet visas först när en bokning är betald.
        </p>
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Ditt förnamn"
          autoComplete="given-name"
          maxLength={40}
          className="mt-4 h-12 w-full rounded-2xl border border-line bg-white px-4 text-[1rem]"
        />
        {error ? <p className="mt-2 text-[1rem] text-[#a33]">{error}</p> : null}
        <button
          type="button"
          disabled={busy}
          onClick={() => void save()}
          className="mt-4 h-12 w-full rounded-full bg-brown text-[1rem] font-semibold text-paper disabled:opacity-60"
        >
          Fortsätt
        </button>
      </div>
    </div>
  );
}
