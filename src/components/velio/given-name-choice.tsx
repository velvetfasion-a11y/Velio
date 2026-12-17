"use client";

import { useState } from "react";
import { useVelio } from "@/lib/velio/store";

function titleCase(word: string) {
  return word
    .split("-")
    .map((part) => (part ? part.charAt(0).toLocaleUpperCase("sv-SE") + part.slice(1).toLocaleLowerCase("sv-SE") : part))
    .join("-");
}

/** The given names on the verified ID document: every word but the last name. */
export function givenNamesOf(verifiedName: string | null | undefined) {
  const words = (verifiedName ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const given = words.length < 2 ? words : words.slice(0, -1);
  const out: string[] = [];
  for (const word of given) {
    const name = titleCase(word.replace(/^[^\p{L}]+|[^\p{L}\p{M}'’-]+$/gu, "")).slice(0, 40);
    if (name && !out.some((seen) => seen.toLocaleLowerCase("sv-SE") === name.toLocaleLowerCase("sv-SE"))) out.push(name);
  }
  return out;
}

/**
 * Settings: a person with several given names on the ID document picks the one that is shown ("Julia" instead of "Osauwense").
 * Only names from the own document can be picked; velio-api checks it again.
 */
export function GivenNameChoice() {
  const idVerified = useVelio((state) => state.idVerified);
  const verifiedName = useVelio((state) => state.verifiedName);
  const firstName = useVelio((state) => state.firstName);
  const showToast = useVelio((state) => state.showToast);
  const [busy, setBusy] = useState<string | null>(null);
  const names = givenNamesOf(verifiedName);
  if (!idVerified || names.length < 2) return null;
  const current = (firstName ?? "").toLocaleLowerCase("sv-SE");

  const choose = async (name: string) => {
    if (busy || name.toLocaleLowerCase("sv-SE") === current) return;
    setBusy(name);
    try {
      const { syncPublicIdentity } = await import("@/lib/firebase/identity-cloud");
      await syncPublicIdentity({ preferredFirstName: name });
      showToast("Sparat");
    } catch {
      showToast("Namnet kunde inte sparas. Försök igen.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="px-4 py-3">
      <span className="block text-[0.8125rem] font-medium text-muted">Förnamn som visas</span>
      <div className="mt-2 flex flex-wrap gap-2">
        {names.map((name) => {
          const active = name.toLocaleLowerCase("sv-SE") === current;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={active}
              disabled={Boolean(busy)}
              onClick={() => void choose(name)}
              className={
                "rounded-full border px-3.5 py-1.5 text-[0.9375rem] font-semibold " +
                (active ? "border-brown bg-brown text-paper" : "border-line bg-white text-ink")
              }
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
