"use client";

import { useEffect, useState } from "react";
import { BadgeCheck, Clock, MessageSquare, ShieldCheck } from "lucide-react";
import { BottomSheet, Btn, Field } from "@/components/velio/ui";
import { useVelio } from "@/lib/velio/store";
import { TOO_YOUNG_MESSAGE, YOUTH_LIMITS, YOUTH_TASKS_ALLOWED } from "@/lib/velio/youth";
import { declareYouthDob, requestGuardianConsent, smsLink, youthStatus, type GuardianRequestResult, type YouthStatus } from "@/lib/velio/youth-api";

/**
 * "Ung hjälpare": age check and guardian approval for 16-17-year-old helpers (see src/lib/velio/youth.ts).
 * Approval is a one-time link the guardian opens (/vardnadshavare). BankID can replace the link later.
 */
export function YouthSheet() {
  const setSheet = useVelio((state) => state.setSheet);
  const showToast = useVelio((state) => state.showToast);
  const close = () => setSheet(null);
  const [status, setStatus] = useState<YouthStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dob, setDob] = useState("");
  const [guardian, setGuardian] = useState({ name: "", email: "", phone: "" });
  const [sent, setSent] = useState<GuardianRequestResult | null>(null);
  const [again, setAgain] = useState(false);

  useEffect(() => {
    let live = true;
    youthStatus()
      .then((next) => live && setStatus(next))
      .catch((reason: unknown) => live && setError(reason instanceof Error ? reason.message : "Något gick fel."));
    return () => {
      live = false;
    };
  }, []);

  const saveDob = async () => {
    setBusy(true);
    setError("");
    try {
      setStatus(await declareYouthDob(dob.trim()));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Något gick fel.");
    } finally {
      setBusy(false);
    }
  };

  const ask = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await requestGuardianConsent(guardian);
      setSent(result);
      setAgain(false);
      setStatus(await youthStatus());
      showToast(result.emailed ? "Förfrågan är skickad till din vårdnadshavare." : "Skicka länken till din vårdnadshavare.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Något gick fel.");
    } finally {
      setBusy(false);
    }
  };

  const approval = status?.approval.status ?? "none";
  const form = (
    <div>
      <p className="mb-4 text-[1rem] leading-relaxed text-muted">
        Du är under 18 år, så en vårdnadshavare behöver godkänna innan du kan skicka offerter och ta uppdrag. Vi skickar en länk där hen läser vad som gäller och svarar.
      </p>
      <Field label="Vårdnadshavarens för- och efternamn" autoComplete="off" value={guardian.name} onChange={(event) => setGuardian({ ...guardian, name: event.target.value })} />
      <Field label="Vårdnadshavarens e-post" type="email" inputMode="email" autoComplete="off" value={guardian.email} onChange={(event) => setGuardian({ ...guardian, email: event.target.value })} />
      <Field label="Vårdnadshavarens mobilnummer" type="tel" inputMode="tel" autoComplete="off" placeholder="070-123 45 67" value={guardian.phone} onChange={(event) => setGuardian({ ...guardian, phone: event.target.value })} />
      <Btn disabled={busy || !guardian.name.trim() || !guardian.email.trim() || !guardian.phone.trim()} onClick={() => void ask()}>
        {busy ? "Skickar…" : "Skicka förfrågan"}
      </Btn>
    </div>
  );

  return (
    <BottomSheet title="Ung hjälpare" onClose={close}>
      {error ? <p role="alert" className="mb-4 rounded-2xl bg-[#FDECEC] px-4 py-3 text-[1rem] text-[#9B1C1C]">{error}</p> : null}
      {!status && !error ? <p className="py-6 text-center text-muted">Hämtar…</p> : null}

      {status?.age === "too_young" ? (
        <div className="py-2">
          <p className="text-[1.0625rem] leading-relaxed">{TOO_YOUNG_MESSAGE}</p>
          <p className="mt-3 text-[1rem] text-muted">Du kan fortfarande använda VELIO för att boka hjälp tillsammans med en vuxen.</p>
          <Btn className="mt-5" variant="secondary" onClick={close}>Stäng</Btn>
        </div>
      ) : null}

      {status?.age === "unknown" ? (
        <div>
          <p className="mb-4 text-[1rem] leading-relaxed text-muted">ID-kontrollen gav inget födelsedatum. Ange ditt födelsedatum en gång, så vet vi vilka regler som gäller för dig.</p>
          <Field label="Födelsedatum (ÅÅÅÅ-MM-DD)" inputMode="numeric" placeholder="2008-05-31" value={dob} onChange={(event) => setDob(event.target.value)} />
          <Btn disabled={busy || !/^\d{4}-\d{2}-\d{2}$/.test(dob.trim())} onClick={() => void saveDob()}>
            {busy ? "Sparar…" : "Spara"}
          </Btn>
        </div>
      ) : null}

      {status?.age === "adult" ? (
        <div className="py-2">
          <p className="text-[1.0625rem]">Du är över 18 år. Inget godkännande behövs.</p>
          <Btn className="mt-5" variant="secondary" onClick={close}>Stäng</Btn>
        </div>
      ) : null}

      {status?.age === "youth" ? (
        <div>
          <div className="mb-4 flex items-center gap-3 rounded-2xl border border-line bg-cream px-4 py-3">
            {approval === "approved" ? <BadgeCheck className="size-6 text-[#1F7A4D]" /> : approval === "pending" ? <Clock className="size-6 text-[#8A6D1E]" /> : <ShieldCheck className="size-6 text-muted" />}
            <div className="min-w-0">
              <p className="font-semibold">
                {approval === "approved"
                  ? "Godkänd av vårdnadshavare"
                  : approval === "pending"
                    ? "Väntar på godkännande"
                    : approval === "declined"
                      ? "Vårdnadshavaren tackade nej"
                      : approval === "revoked"
                        ? "Godkännandet är återkallat"
                        : "Godkännande behövs"}
              </p>
              {status.approval.guardianName ? (
                <p className="truncate text-[0.9375rem] text-muted">
                  {status.approval.guardianName}
                  {status.approval.guardianEmail ? " · " + status.approval.guardianEmail : ""}
                </p>
              ) : null}
            </div>
          </div>

          {approval === "pending" && !again ? (
            <div>
              {sent ? (
                <div className="mb-4">
                  <p className="mb-3 text-[1rem] leading-relaxed text-muted">
                    {sent.emailed ? "Vi har mejlat länken. Du kan också skicka den med SMS:" : "Skicka länken till din vårdnadshavare med SMS. Hen öppnar den på sin egen telefon och svarar där."}
                  </p>
                  <a href={smsLink(sent.guardianPhone, sent.shareText)} className="velio-tap flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-brown px-4 py-3.5 text-[1.0625rem] font-semibold text-paper">
                    <MessageSquare className="size-5" /> Skicka SMS till vårdnadshavaren
                  </a>
                </div>
              ) : (
                <p className="mb-4 text-[1rem] leading-relaxed text-muted">Din vårdnadshavare har fått en länk. När hen har godkänt kan du skicka offerter och din profil syns för kunder.</p>
              )}
              <Btn variant="secondary" onClick={() => setAgain(true)}>Skicka en ny länk</Btn>
            </div>
          ) : null}

          {approval !== "approved" && (approval !== "pending" || again) ? form : null}

          {approval === "approved" ? (
            <p className="mb-4 text-[1rem] leading-relaxed text-muted">Du kan skicka offerter på uppdrag som passar unga hjälpare.</p>
          ) : null}

          <div className="mt-6 rounded-2xl bg-cream px-4 py-3">
            <p className="mb-2 font-semibold">Det här kan du ta som ung hjälpare</p>
            <ul className="list-disc space-y-1 pl-5 text-[0.9375rem] text-muted">
              {YOUTH_TASKS_ALLOWED.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p className="mt-3 mb-2 font-semibold">Regler</p>
            <ul className="list-disc space-y-1 pl-5 text-[0.9375rem] text-muted">
              {YOUTH_LIMITS.map((item) => (
                <li key={item}>{item}</li>
              ))}
              <li>
                {status?.payoutsEnabled
                  ? "Utbetalningskontot öppnar du när din vårdnadshavare har godkänt."
                  : "Utbetalningskonto för hjälpare under 18 år går inte att öppna än. Stripe kräver att en vårdnadshavare står som ansvarig för kontot."}
              </li>
            </ul>
          </div>
        </div>
      ) : null}
    </BottomSheet>
  );
}
