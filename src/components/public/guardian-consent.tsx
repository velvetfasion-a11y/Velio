"use client";

import { useEffect, useState } from "react";
import { answerGuardianConsent, viewGuardianConsent, type GuardianView } from "@/lib/velio/youth-api";
import { SUPPORT_EMAIL } from "@/lib/velio/legal-entity";
import { href } from "@/lib/velio/seo";

/**
 * /vardnadshavare/?t=<token>: the guardian of a 16-17-year-old reads the tasks, limits and risks in plain Swedish
 * and approves or declines (stripe-api/lib/youth.js). Works signed out; the helper's own account cannot answer.
 */
export function GuardianConsent() {
  const [token, setToken] = useState("");
  const [view, setView] = useState<GuardianView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState("");

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("t") || "";
    setToken(t);
    if (!t) {
      setError("Länken saknar kod. Öppna länken från meddelandet igen.");
      return;
    }
    viewGuardianConsent(t)
      .then(setView)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Länken fungerar inte."));
  }, []);

  const answer = async (decision: "approve" | "decline" | "revoke") => {
    setBusy(true);
    setError("");
    try {
      const next = await answerGuardianConsent({ token, decision, guardianName: name.trim(), confirm });
      setView(next);
      setDone(decision === "approve" ? "Tack! Du har godkänt." : decision === "decline" ? "Du har tackat nej. Inget mer händer." : "Godkännandet är återkallat och profilen är dold.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Något gick fel. Försök igen.");
    } finally {
      setBusy(false);
    }
  };

  const teen = view?.teenFirstName || "Ditt barn";
  return (
    <article className="mx-auto max-w-2xl px-5 py-10 sm:py-14">
      <h1 className="ios-title text-[2rem] sm:text-[2.4rem]">Godkännande för ung hjälpare</h1>
      {error ? <p role="alert" className="mt-6 rounded-2xl bg-[#FDECEC] px-4 py-3 text-[1rem] text-[#9B1C1C]">{error}</p> : null}
      {!view && !error ? <p className="mt-6 text-muted">Hämtar…</p> : null}
      {view ? (
        <div className="mt-5 space-y-6 text-[1.0625rem] leading-relaxed">
          <p>
            Hej{view.guardianName ? " " + view.guardianName.split(" ")[0] : ""}! <strong>{teen}</strong>
            {view.teenAge ? " (" + view.teenAge + " år)" : ""} vill bli ung hjälpare på Velio, en app där grannar hjälper varandra med enkla uppdrag mot betalning. Eftersom {teen} är under 18 år behöver du som vårdnadshavare godkänna det.
          </p>
          {done ? <p className="rounded-2xl bg-[#F0FAF4] px-4 py-3 font-semibold text-[#1F7A4D]">{done}</p> : null}

          <section>
            <h2 className="mb-2 text-xl font-semibold">Uppdrag som är tillåtna</h2>
            <ul className="list-disc space-y-1 pl-5">{view.allowed.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
          <section>
            <h2 className="mb-2 text-xl font-semibold">Uppdrag som Velio stoppar</h2>
            <ul className="list-disc space-y-1 pl-5">{view.blocked.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
          <section>
            <h2 className="mb-2 text-xl font-semibold">Arbetstider och regler</h2>
            <ul className="list-disc space-y-1 pl-5">{view.limits.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
          <section>
            <h2 className="mb-2 text-xl font-semibold">Bra att veta om riskerna</h2>
            <ul className="list-disc space-y-1 pl-5">{view.risks.map((item) => <li key={item}>{item}</li>)}</ul>
            <p className="mt-3 text-[1rem] text-muted">
              Läs gärna hela <a className="underline" href={href("/terms")}>användarvillkoren</a> och <a className="underline" href={href("/privacy")}>integritetspolicyn</a>. Frågor? Mejla{" "}
              <a className="underline" href={"mailto:" + SUPPORT_EMAIL}>{SUPPORT_EMAIL}</a>.
            </p>
          </section>

          {view.status === "pending" && !done ? (
            <section className="rounded-3xl border border-line bg-cream p-5">
              <label className="mb-4 block">
                <span className="mb-1.5 block font-medium">Ditt för- och efternamn</span>
                <input
                  className="w-full rounded-2xl border border-line bg-white px-3.5 py-3 text-[1.0625rem] outline-none focus:border-brown"
                  value={name}
                  autoComplete="name"
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="mb-5 flex items-start gap-3">
                <input type="checkbox" className="mt-1.5 size-5" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} />
                <span>Jag är vårdnadshavare för {teen} och godkänner att {teen} är ung hjälpare på Velio enligt reglerna ovan.</span>
              </label>
              <button
                type="button"
                disabled={busy || !confirm || name.trim().split(/\s+/).length < 2}
                onClick={() => void answer("approve")}
                className="velio-tap flex min-h-12 w-full items-center justify-center rounded-full bg-brown px-4 py-3.5 text-[1.0625rem] font-semibold text-paper disabled:opacity-40"
              >
                {busy ? "Sparar…" : "Godkänn"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void answer("decline")}
                className="velio-tap mt-3 flex min-h-12 w-full items-center justify-center rounded-full border border-line bg-white px-4 py-3.5 text-[1.0625rem] font-semibold"
              >
                Avböj
              </button>
              <p className="mt-4 text-[0.9375rem] text-muted">Vi sparar ditt svar, tiden och namnet du skriver som underlag. Du kan återkalla ditt godkännande när som helst via samma länk.</p>
            </section>
          ) : null}

          {view.status === "approved" ? (
            <section className="rounded-3xl border border-line p-5">
              <p className="font-semibold">Du har godkänt.</p>
              <p className="mt-1 text-[1rem] text-muted">Vill du ändra dig kan du återkalla godkännandet. Då döljs {teen}s profil och {teen} kan inte ta nya uppdrag.</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void answer("revoke")}
                className="velio-tap mt-4 flex min-h-12 w-full items-center justify-center rounded-full border border-line bg-white px-4 py-3.5 text-[1.0625rem] font-semibold"
              >
                Återkalla godkännandet
              </button>
            </section>
          ) : null}
          {view.status === "declined" && !done ? <p className="font-semibold">Du har tackat nej.</p> : null}
          {view.status === "revoked" && !done ? <p className="font-semibold">Godkännandet är återkallat.</p> : null}
          {view.status === "expired" || view.status === "replaced" ? <p className="font-semibold">Länken gäller inte längre. Be {teen} skicka en ny länk från appen.</p> : null}
        </div>
      ) : null}
    </article>
  );
}
