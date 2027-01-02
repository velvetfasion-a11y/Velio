"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { SUPPORT_EMAIL, LEGAL_UPDATED, companyLine } from "@/lib/velio/legal-entity";

export type LegalKind = "privacy" | "terms";

type Section = { title: string; text: string };

/** Short in-app version. The full texts are on velio.nu/terms and velio.nu/privacy and say the same. */
function sections(kind: LegalKind): Section[] {
  if (kind === "terms") {
    return [
      { title: "VELIO", text: "VELIO förmedlar kontakt mellan kunder och utförare. Uppdraget avtalas direkt mellan dem. VELIO är inte arbetsgivare." },
      { title: "Ålder", text: "Kunder och hjälpare ska ha fyllt 18 år." },
      { title: "Bokning och betalning", text: "Ett uppdrag gäller den tid och det pris som båda har bekräftat. Betalning sker i appen via Stripe (kort, Apple Pay eller Klarna). Hjälparens belopp syns i saldot direkt och kan tas ut efter 30 minuter av säkerhetsskäl. Direktutbetalning kostar 15 kr + 1,5 %. Utförare godkänner också Stripes villkor för anslutna konton, stripe.com/se/legal/connect-account. En avgift för kortbetalningen dras från dricksen innan den betalas ut till hjälparen. Bestrider kunden en betalning efter utbetalningen står VELIO för förlusten, utom vid bedrägeri eller brott mot villkoren från utföraren." },
      { title: "Avbokning", text: "Avbokning görs från uppdraget. Redan betalt? Mejla " + SUPPORT_EMAIL + "." },
      { title: "Uppförande", text: "Falska uppgifter, trakasserier och betalning vid sidan av appen är inte tillåtet. Du kan blockera användare och rapportera problem (vilket kontaktar VELIO) i chatten." },
      { title: "Utförarens ansvar", text: "Utföraren ansvarar för arbetet, tillstånd, försäkring och sin egen skatt, F-skatt och moms." },
      { title: "Kontakt", text: "Hjälp & support under Profil, eller " + SUPPORT_EMAIL + "." },
    ];
  }
  return [
    { title: "Ansvarig", text: companyLine() + " driver VELIO (velio.nu) och är personuppgiftsansvarig." },
    { title: "Uppgifter", text: "Namn, e-post, telefon, profil, uppdrag, meddelanden, plats när du själv delar den, samt eventuellt uppladdat CV (aldrig publikt, används enbart för matchning och kan raderas när som helst)." },
    { title: "ID-kontroll", text: "Du verifierar dig med ID-handling och selfie via Stripe Identity. Bilderna lagras hos Stripe. VELIO sparar bara det verifierade namnet." },
    { title: "Betalning", text: "Stripe hanterar betalningar och utbetalningar. VELIO sparar aldrig ditt kortnummer." },
    { title: "Aviseringar", text: "Vi skickar push-aviseringar om meddelanden och uppdrag. Du kan stänga av dem i telefonens inställningar." },
    { title: "Leverantörer", text: "Google Firebase, Stripe, Vercel och Twilio behandlar uppgifter för vår räkning. Sker det utanför EU/EES används EU-kommissionens standardavtalsklausuler eller EU–US Data Privacy Framework." },
    { title: "Dina rättigheter", text: "Du kan begära tillgång, rättelse eller radering via Hjälp & support eller " + SUPPORT_EMAIL + ". Du kan klaga hos Integritetsskyddsmyndigheten, imy.se." },
  ];
}

export function LegalDoc({ kind }: { kind: LegalKind }) {
  return (
    <div>
      <h2 className="font-serif text-[1.7rem] leading-none">{kind === "privacy" ? "Integritetspolicy" : "Användarvillkor"}</h2>
      <p className="mt-2 text-[0.875rem] text-muted">Uppdaterad {LEGAL_UPDATED}</p>
      <div className="mt-3 space-y-3">
        {sections(kind).map((item) => (
          <div key={item.title}>
            <h3 className="text-[1rem] font-semibold">{item.title}</h3>
            <p className="text-[1rem] leading-relaxed text-muted">{item.text}</p>
          </div>
        ))}
      </div>
      <a href={kind === "privacy" ? "https://velio.nu/privacy" : "https://velio.nu/terms"} target="_blank" rel="noopener noreferrer" className="mt-4 block text-[1rem] font-semibold text-brown underline">
        Hela texten
      </a>
    </div>
  );
}

let opener: (kind: LegalKind) => void = () => undefined;

/** Opens the terms or privacy text over whatever screen is showing, also before sign-in. */
export function openLegal(kind: LegalKind) {
  opener(kind);
}

export function LegalHost() {
  const [kind, setKind] = useState<LegalKind | null>(null);
  useEffect(() => {
    opener = (next) => setKind(next);
    return () => {
      opener = () => undefined;
    };
  }, []);
  if (!kind) return null;
  return (
    <div role="dialog" aria-label={kind === "privacy" ? "Integritetspolicy" : "Användarvillkor"} className="absolute inset-0 z-[80] flex flex-col bg-white">
      <div className="flex items-center px-3 pt-3">
        <button type="button" aria-label="Stäng" onClick={() => setKind(null)} className="grid size-10 place-items-center">
          <X className="size-5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 pt-2 pb-8">
        <LegalDoc kind={kind} />
      </div>
    </div>
  );
}
