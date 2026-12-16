"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, Landmark, Lock } from "lucide-react";
import { friendlyFailure } from "@/lib/velio/error-dialog";
import { safeError } from "@/lib/velio/safe-error";
import { hiddenOnboardingPrefill, submitHiddenOnboarding, updateHiddenBank, type HiddenOnboardingResult } from "@/lib/stripe/api";

/**
 * In-app payout registration (VE-24, behind the server flag CONNECT_HIDDEN_ONBOARDING).
 * The helper enters their details and bank account here; velio-api forwards them to the payment
 * partner. No redirect, no partner branding. Only the legally required agreement link is shown.
 * TODO(VE-24, every 6 months): review the fields against the requirements (stripe-api/README.md).
 */

const COUNTRY_CODES = [
  "SE", "NO", "DK", "FI", "IS", "DE", "PL", "GB", "US", "UA", "SY", "IQ", "IR", "AF", "SO", "ER", "TR", "BA", "RS", "HR",
  "RO", "BG", "GR", "IT", "ES", "PT", "FR", "NL", "BE", "AT", "CH", "IE", "EE", "LV", "LT", "CZ", "SK", "HU", "SI", "LU",
  "MT", "CY", "IN", "PK", "BD", "CN", "TH", "VN", "PH", "ET", "EG", "MA", "TN", "LB", "CL", "BR", "CO", "MX", "CA", "AU",
  "NZ", "JP", "KR", "RU", "BY", "XK", "MK", "AL", "GE", "AM", "AZ", "KZ", "NG", "KE", "ZA", "GM", "UG", "PS", "JO", "SA",
];

function countryOptions() {
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(["sv"], { type: "region" });
  } catch {
    names = null;
  }
  const list = COUNTRY_CODES.map((code) => ({ code, name: (names?.of(code) as string | undefined) || code }));
  const [sweden, ...rest] = list;
  return [sweden, ...rest.sort((a, b) => a.name.localeCompare(b.name, "sv"))];
}

type Mode = "onboard" | "bank";
type BankKind = "clearing" | "iban";

const inputClass =
  "w-full rounded-2xl border border-line bg-white px-3.5 py-3 text-[1.0625rem] outline-none focus:border-[#111111] aria-[invalid=true]:border-[#9B2C2C]";

function Input({ label, hint, invalid, ...props }: { label: string; hint?: string; invalid?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="mb-3.5 block">
      <span className="mb-1.5 block text-[0.9375rem] font-semibold">{label}</span>
      <input className={inputClass} aria-invalid={invalid ? "true" : undefined} {...props} />
      {hint ? <span className="mt-1 block text-[0.8125rem] text-muted">{hint}</span> : null}
    </label>
  );
}

export function PayoutConfirmation({ result, onDone }: { result: HiddenOnboardingResult; onDone: () => void }) {
  const ready = result.onboardingStatus === "complete";
  const messages = result.messages || [];
  return (
    <div className="rounded-[1.3rem] border border-line bg-white p-5 text-center" role="status" aria-live="polite">
      <span className="mx-auto grid size-14 place-items-center rounded-full bg-[#EEF7F0] text-[#166534]">
        <CheckCircle2 className="size-7" />
      </span>
      <h3 className="mt-3 text-[1.25rem] font-bold tracking-[-0.01em]">{ready ? "Klart! Du kan få betalt" : "Tack! Vi kontrollerar uppgifterna"}</h3>
      <p className="mt-2 text-[1rem] leading-relaxed text-muted">
        {result.bankLast4 ? (
          <>
            Dina utbetalningar går till bankkontot som slutar på <span className="font-semibold text-ink tabular-nums">•••• {result.bankLast4}</span>.
          </>
        ) : (
          "Ditt utbetalningskonto är sparat."
        )}
        {ready ? " Pengarna kommer när kunden har godkänt jobbet." : " Det brukar gå snabbt. Du kan redan nu ta uppdrag."}
      </p>
      {messages.length ? (
        <ul className="mt-3 space-y-1 rounded-2xl bg-soft px-4 py-3 text-left text-[0.9375rem]">
          {messages.map((message) => (
            <li key={message}>• {message}</li>
          ))}
        </ul>
      ) : null}
      <button type="button" onClick={onDone} className="velio-tap mt-4 h-12 w-full rounded-full bg-[#111111] text-[1rem] font-semibold text-white">
        Klar
      </button>
    </div>
  );
}

export function HiddenPayoutForm({
  mode = "onboard",
  onDone,
  onCancel,
  initialResult = null,
}: {
  mode?: Mode;
  onDone: (result: HiddenOnboardingResult) => void;
  onCancel?: () => void;
  initialResult?: HiddenOnboardingResult | null;
}) {
  const countries = useMemo(countryOptions, []);
  const [form, setForm] = useState({
    givenName: "",
    middleName: "",
    surname: "",
    dob: "",
    nationality: "SE",
    line1: "",
    postalCode: "",
    city: "",
    phone: "",
    clearing: "",
    account: "",
    iban: "",
  });
  const [bankKind, setBankKind] = useState<BankKind>("clearing");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<HiddenOnboardingResult | null>(initialResult);
  // VE-27: review step. The name from BankID is split automatically, and double surnames ("Johansson Berg")
  // or particles ("af Klint") can come out wrong, so the helper checks the three name fields before saving.
  const [reviewing, setReviewing] = useState(false);
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (mode !== "onboard") return;
    let alive = true;
    hiddenOnboardingPrefill()
      .then((prefill) => {
        if (!alive) return;
        setForm((current) => ({
          ...current,
          givenName: current.givenName || prefill.givenName || "",
          middleName: current.middleName || prefill.middleName || "",
          surname: current.surname || prefill.surname || "",
          dob: current.dob || prefill.dob || "",
          phone: current.phone || prefill.phone || "",
          nationality: current.nationality || prefill.nationality || "SE",
        }));
        setVerified(Boolean(prefill.verified));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [mode]);

  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const bankFields: Record<string, string> = bankKind === "iban" ? { iban: form.iban } : { clearing: form.clearing, account: form.account };
  const bankFilled = bankKind === "iban" ? form.iban.trim().length > 0 : form.clearing.trim().length > 0 && form.account.trim().length > 0;
  const personFilled = ["givenName", "surname", "dob", "line1", "postalCode", "city", "phone"].every(
    (key) => form[key as keyof typeof form].trim().length > 0,
  );
  const canSubmit = !busy && bankFilled && (mode === "bank" || (personFilled && accepted));

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSubmit) return;
    if (mode === "onboard" && !reviewing) {
      setReviewing(true);
      setError("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const done =
        mode === "bank"
          ? await updateHiddenBank(bankFields)
          : await submitHiddenOnboarding({
              givenName: form.givenName,
              middleName: form.middleName,
              surname: form.surname,
              dob: form.dob,
              nationality: form.nationality,
              line1: form.line1,
              postalCode: form.postalCode,
              city: form.city,
              phone: form.phone,
              acceptTerms: accepted ? "1" : "",
              ...bankFields,
            });
      setResult(done);
    } catch (reason) {
      setError(friendlyFailure(reason, safeError(reason, "Uppgifterna kunde inte sparas. Försök igen.", "payout"), { retry: () => submit(), source: "payout-form" }));
    } finally {
      setBusy(false);
    }
  };

  if (result) return <PayoutConfirmation result={result} onDone={() => onDone(result)} />;

  return (
    <form onSubmit={(event) => void submit(event)} className="rounded-[1.3rem] border border-line bg-white p-4" aria-label="Utbetalningsuppgifter" noValidate>
      <div className="mb-4 flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-soft">
          <Landmark className="size-5" />
        </span>
        <div>
          <h3 className="text-[1.125rem] font-bold tracking-[-0.01em]">
            {mode === "bank" ? "Byt bankkonto" : reviewing ? "Kontrollera ditt namn" : "Dina uppgifter för utbetalning"}
          </h3>
          <p className="mt-0.5 text-[0.9375rem] leading-snug text-muted">
            {mode === "bank"
              ? "Nya utbetalningar går till kontot du anger här."
              : reviewing
                ? "Stämmer förnamn, mellannamn och efternamn med din legitimation? Ändra om något är fel, till exempel ett dubbelt efternamn."
                : "Uppgifterna behövs enligt lag för att vi ska kunna betala ut till dig."}
          </p>
        </div>
      </div>

      {mode === "onboard" ? (
        <>
          <Input label="Förnamn" autoComplete="given-name" value={form.givenName} onChange={set("givenName")} />
          <Input
            label="Mellannamn (valfritt)"
            autoComplete="additional-name"
            value={form.middleName}
            onChange={set("middleName")}
            hint={reviewing ? "Mellannamn skickas inte till vår betalpartner." : undefined}
          />
          <Input
            label="Efternamn"
            autoComplete="family-name"
            value={form.surname}
            onChange={set("surname")}
            hint="Har du ett dubbelt efternamn, till exempel Johansson Berg, skriv hela efternamnet här."
          />
          {reviewing && verified ? (
            <p className="-mt-1 mb-3.5 text-[0.8125rem] text-muted">Namnet är hämtat från din verifierade identitet.</p>
          ) : null}
        </>
      ) : null}

      {reviewing ? null : (
        <>
      {mode === "onboard" ? (
        <>
          <Input label="Födelsedatum" type="date" autoComplete="bday" value={form.dob} onChange={set("dob")} max={new Date().toISOString().slice(0, 10)} />
          <label className="mb-3.5 block">
            <span className="mb-1.5 block text-[0.9375rem] font-semibold">Medborgarskap</span>
            <select className={inputClass} value={form.nationality} onChange={set("nationality")}>
              {countries.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </select>
          </label>
          <Input label="Gatuadress" autoComplete="street-address" value={form.line1} onChange={set("line1")} />
          <div className="grid grid-cols-[2fr_3fr] gap-3">
            <Input label="Postnummer" inputMode="numeric" autoComplete="postal-code" placeholder="114 32" value={form.postalCode} onChange={set("postalCode")} />
            <Input label="Ort" autoComplete="address-level2" value={form.city} onChange={set("city")} />
          </div>
          <Input label="Mobilnummer" type="tel" inputMode="tel" autoComplete="tel" placeholder="070 123 45 67" value={form.phone} onChange={set("phone")} />
        </>
      ) : null}

      <fieldset className="mb-3.5">
        <legend className="mb-1.5 text-[0.9375rem] font-semibold">Bankkonto</legend>
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-full bg-soft p-1" role="tablist" aria-label="Typ av kontonummer">
          {(["clearing", "iban"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              role="tab"
              aria-selected={bankKind === kind}
              onClick={() => setBankKind(kind)}
              className={
                bankKind === kind
                  ? "h-9 rounded-full bg-white text-[0.9375rem] font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.12)]"
                  : "h-9 rounded-full text-[0.9375rem] font-semibold text-muted"
              }
            >
              {kind === "clearing" ? "Clearing + konto" : "IBAN"}
            </button>
          ))}
        </div>
        {bankKind === "clearing" ? (
          <div className="grid grid-cols-[2fr_3fr] gap-3">
            <Input label="Clearingnummer" inputMode="numeric" placeholder="8327-9" value={form.clearing} onChange={set("clearing")} />
            <Input label="Kontonummer" inputMode="numeric" placeholder="123 456 789-0" value={form.account} onChange={set("account")} />
          </div>
        ) : (
          <Input label="IBAN" autoCapitalize="characters" placeholder="SE12 3456 7890 1234 5678 9012" value={form.iban} onChange={set("iban")} />
        )}
        <p className="-mt-1 text-[0.8125rem] text-muted">Kontot ska stå i ditt namn. Du hittar numret i din bankapp.</p>
      </fieldset>

      {mode === "onboard" ? (
        <label className="mb-4 flex items-start gap-3 rounded-2xl bg-soft px-3.5 py-3">
          <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} className="mt-1 size-5 shrink-0 accent-[#111111]" />
          <span className="text-[0.9375rem] leading-snug">
            Jag godkänner{" "}
            <a href="/terms" target="_blank" rel="noreferrer" className="font-semibold underline">
              Velios villkor för hjälpare
            </a>
            , som inkluderar vår betalpartners{" "}
            <a href="https://stripe.com/legal/connect-account" target="_blank" rel="noreferrer" className="underline">
              avtal för anslutna konton
            </a>
            .
          </span>
        </label>
      ) : null}
        </>
      )}

      {error ? (
        <p className="mb-3 rounded-2xl bg-[#FDF2F2] px-3.5 py-2.5 text-[0.9375rem] text-[#9B2C2C]" role="alert">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={!canSubmit}
        className="velio-tap h-12 w-full rounded-full bg-[#111111] text-[1rem] font-semibold text-white disabled:opacity-40"
      >
        {busy ? "Sparar…" : mode === "bank" ? "Spara bankkonto" : reviewing ? "Bekräfta och spara" : "Granska namnet"}
      </button>
      {reviewing ? (
        <button type="button" onClick={() => setReviewing(false)} className="mt-2 h-11 w-full rounded-full text-[1rem] font-semibold text-muted">
          Tillbaka
        </button>
      ) : onCancel ? (
        <button type="button" onClick={onCancel} className="mt-2 h-11 w-full rounded-full text-[1rem] font-semibold text-muted">
          Avbryt
        </button>
      ) : null}
      <p className="mt-3 flex items-center justify-center gap-1.5 text-[0.8125rem] text-muted">
        <Lock className="size-3.5" /> Krypterat. Velio sparar inte ditt kontonummer.
      </p>
    </form>
  );
}
