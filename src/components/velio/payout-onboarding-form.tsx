"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, Camera, CheckCircle2, Clock, Landmark, Lock } from "lucide-react";
import { friendlyFailure } from "@/lib/velio/error-dialog";
import { safeError } from "@/lib/velio/safe-error";
import {
  hiddenOnboardingPrefill,
  submitHiddenDocument,
  submitHiddenOnboarding,
  updateHiddenBank,
  type HiddenOnboardingResult,
  type IdDocumentType,
  type PayoutVerification,
} from "@/lib/stripe/api";
import { compressDataUrl } from "@/lib/velio/image";
import { formatPersonnummerInput, validatePayoutPersonnummer } from "@/lib/velio/personnummer";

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

type Mode = "onboard" | "bank" | "document";
type BankKind = "clearing" | "iban";

const inputClass =
  "w-full rounded-2xl border border-line bg-white px-3.5 py-3 text-[1.0625rem] outline-none focus:border-[#111111] aria-[invalid=true]:border-[#9B2C2C]";

function Input({ label, hint, invalid, ...props }: { label: string; hint?: string; invalid?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="mb-3.5 block">
      <span className="mb-1.5 block text-[0.9375rem] font-semibold">{label}</span>
      <input className={inputClass} aria-invalid={invalid ? "true" : undefined} {...props} />
      {hint ? <span className={invalid ? "mt-1 block text-[0.8125rem] text-[#9B2C2C]" : "mt-1 block text-[0.8125rem] text-muted"}>{hint}</span> : null}
    </label>
  );
}

/** VE-36: the three states a helper sees. */
export function payoutStatusOf(status: (PayoutVerification & { onboardingStatus?: string }) | null | undefined): "ready" | "verifying" | "needs_info" | "rejected" | "none" {
  if (!status) return "none";
  const verification = String(status.verification || "");
  if (verification === "rejected") return "rejected";
  if (verification === "needs_info") return "needs_info";
  if (verification === "ready") return "ready";
  if (verification === "verifying") return "verifying";
  return status.onboardingStatus === "complete" ? "ready" : status.onboardingStatus === "pending" ? "verifying" : "none";
}

export function PayoutStatusBadge({ status }: { status: ReturnType<typeof payoutStatusOf> }) {
  if (status === "none") return null;
  const look = {
    ready: { text: "Klar för utbetalning", className: "bg-[#EEF7F0] text-[#166534]", Icon: CheckCircle2 },
    verifying: { text: "Verifieras", className: "bg-soft text-ink", Icon: Clock },
    needs_info: { text: "Behöver komplettering", className: "bg-[#FDF6E7] text-[#8A5A00]", Icon: AlertCircle },
    rejected: { text: "Stoppat", className: "bg-[#FDF2F2] text-[#9B2C2C]", Icon: AlertCircle },
  }[status];
  const { Icon } = look;
  return (
    <span className={"inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.8125rem] font-semibold " + look.className}>
      <Icon className="size-3.5" />
      {look.text}
    </span>
  );
}

/** Swedish lines for what is missing: Stripe's reasons first, then the requirement texts. */
export function payoutStatusLines(status: (PayoutVerification & { messages?: string[] }) | null | undefined) {
  return [...new Set([...(status?.verificationErrors || []), ...(status?.messages || [])])];
}

export function PayoutConfirmation({ result, onDone, onUploadId }: { result: HiddenOnboardingResult; onDone: () => void; onUploadId?: () => void }) {
  const state = payoutStatusOf(result);
  const ready = state === "ready";
  const needsInfo = state === "needs_info" || state === "rejected";
  const messages = payoutStatusLines(result);
  const needsDocument = (result.needs || []).includes("document");
  return (
    <div className="rounded-[1.3rem] border border-line bg-white p-5 text-center" role="status" aria-live="polite">
      <span
        className={
          needsInfo
            ? "mx-auto grid size-14 place-items-center rounded-full bg-[#FDF6E7] text-[#8A5A00]"
            : ready
              ? "mx-auto grid size-14 place-items-center rounded-full bg-[#EEF7F0] text-[#166534]"
              : "mx-auto grid size-14 place-items-center rounded-full bg-soft text-ink"
        }
      >
        {needsInfo ? <AlertCircle className="size-7" /> : ready ? <CheckCircle2 className="size-7" /> : <Clock className="size-7" />}
      </span>
      <div className="mt-3 flex justify-center">
        <PayoutStatusBadge status={state} />
      </div>
      <h3 className="mt-2 text-[1.25rem] font-bold tracking-[-0.01em]">
        {ready ? "Klart! Du kan få betalt" : needsInfo ? "Vi behöver lite mer" : "Tack! Vi kontrollerar uppgifterna"}
      </h3>
      <p className="mt-2 text-[1rem] leading-relaxed text-muted">
        {result.bankLast4 ? (
          <>
            Dina utbetalningar går till bankkontot som slutar på <span className="font-semibold text-ink tabular-nums">•••• {result.bankLast4}</span>.
          </>
        ) : (
          "Ditt utbetalningskonto är sparat."
        )}
        {ready ? " Pengarna kommer när kunden har godkänt jobbet." : needsInfo ? "" : " Det brukar gå snabbt. Du kan redan nu ta uppdrag."}
      </p>
      {messages.length ? (
        <ul className="mt-3 space-y-1 rounded-2xl bg-soft px-4 py-3 text-left text-[0.9375rem]">
          {messages.map((message) => (
            <li key={message}>• {message}</li>
          ))}
        </ul>
      ) : null}
      {needsDocument && onUploadId ? (
        <button type="button" onClick={onUploadId} className="velio-tap mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#111111] text-[1rem] font-semibold text-white">
          <Camera className="size-4" /> Ladda upp legitimation
        </button>
      ) : null}
      <button
        type="button"
        onClick={onDone}
        className={
          needsDocument && onUploadId
            ? "mt-2 h-11 w-full rounded-full text-[1rem] font-semibold text-muted"
            : "velio-tap mt-4 h-12 w-full rounded-full bg-[#111111] text-[1rem] font-semibold text-white"
        }
      >
        {needsDocument && onUploadId ? "Senare" : "Klar"}
      </button>
    </div>
  );
}

const DOCUMENT_TYPES: { type: IdDocumentType; label: string; back: boolean }[] = [
  { type: "id_card", label: "ID-kort", back: true },
  { type: "driving_license", label: "Körkort", back: true },
  { type: "passport", label: "Pass", back: false },
];

function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Bilden kunde inte läsas. Ta en ny bild."));
    reader.readAsDataURL(file);
  });
}

/** Photo (camera or library on iPhone) -> JPEG data URL small enough to send (max ~1,3 MB, 2000 px). */
async function photoForUpload(file: File) {
  if (file.size > 30 * 1024 * 1024) throw new Error("Bilden är för stor. Ta en ny bild med kameran.");
  const raw = await readFile(file);
  if (file.type === "application/pdf") {
    if (raw.length > 10_000_000) throw new Error("Filen är för stor (max 7 MB).");
    return raw;
  }
  const small = await compressDataUrl(raw, 1_800_000, 2000);
  if (!small) throw new Error("Bilden kunde inte läsas. Ta en ny bild med kameran.");
  return small;
}

function PhotoTile({ label, value, onPick, busy }: { label: string; value: string; onPick: (file: File) => void; busy?: boolean }) {
  return (
    <label className="velio-tap relative block cursor-pointer overflow-hidden rounded-2xl border border-dashed border-line bg-soft">
      <input
        type="file"
        accept="image/*,application/pdf"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onPick(file);
        }}
      />
      {value && value.startsWith("data:image/") ? (
        <img src={value} alt={label} className="aspect-[3/2] w-full object-cover" />
      ) : (
        <span className="grid aspect-[3/2] w-full place-items-center px-2 text-center text-[0.9375rem] font-semibold text-muted">
          <span className="flex flex-col items-center gap-1.5">
            <Camera className="size-6" />
            {busy ? "Läser bilden…" : value ? "PDF vald" : label}
          </span>
        </span>
      )}
      {value ? (
        <span className="absolute bottom-2 right-2 rounded-full bg-white/95 px-2.5 py-1 text-[0.8125rem] font-semibold shadow-sm">Ta om</span>
      ) : null}
    </label>
  );
}

/**
 * VE-36: ID document step. Pass, nationellt ID-kort or körkort; front and back (passport: front only).
 * Photos go to velio-api, which sends them straight to the payment partner. Velio never stores them.
 */
export function IdDocumentForm({
  onDone,
  onCancel,
  reasons = [],
}: {
  onDone: (result: HiddenOnboardingResult) => void;
  onCancel?: () => void;
  reasons?: string[];
}) {
  const [type, setType] = useState<IdDocumentType>("id_card");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [reading, setReading] = useState<"" | "front" | "back">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const needsBack = DOCUMENT_TYPES.find((item) => item.type === type)?.back !== false;
  const canSubmit = !busy && !reading && Boolean(front) && (!needsBack || Boolean(back));

  const pick = (side: "front" | "back") => async (file: File) => {
    setError("");
    setReading(side);
    try {
      const data = await photoForUpload(file);
      if (side === "front") setFront(data);
      else setBack(data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Bilden kunde inte läsas. Ta en ny bild.");
    } finally {
      setReading("");
    }
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError("");
    try {
      const done = await submitHiddenDocument({ documentType: type, documentFront: front, ...(needsBack ? { documentBack: back } : {}) });
      onDone(done);
    } catch (reason) {
      setError(friendlyFailure(reason, safeError(reason, "Bilderna kunde inte skickas. Försök igen.", "payout"), { retry: () => submit(), source: "payout-id" }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="rounded-[1.3rem] border border-line bg-white p-4" aria-label="Legitimation" noValidate>
      <div className="mb-4 flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-soft">
          <Camera className="size-5" />
        </span>
        <div>
          <h3 className="text-[1.125rem] font-bold tracking-[-0.01em]">Visa din legitimation</h3>
          <p className="mt-0.5 text-[0.9375rem] leading-snug text-muted">
            Enligt lag behöver vår betalpartner kontrollera vem du är innan vi kan betala ut. Det tar en minut.
          </p>
        </div>
      </div>
      {reasons.length ? (
        <ul className="mb-3.5 space-y-1 rounded-2xl bg-[#FDF6E7] px-3.5 py-2.5 text-[0.9375rem] text-[#8A5A00]">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}
      <div className="mb-3.5 grid grid-cols-3 gap-1 rounded-full bg-soft p-1" role="tablist" aria-label="Typ av legitimation">
        {DOCUMENT_TYPES.map((item) => (
          <button
            key={item.type}
            type="button"
            role="tab"
            aria-selected={type === item.type}
            onClick={() => {
              setType(item.type);
              if (!item.back) setBack("");
            }}
            className={
              type === item.type
                ? "h-9 rounded-full bg-white text-[0.9375rem] font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.12)]"
                : "h-9 rounded-full text-[0.9375rem] font-semibold text-muted"
            }
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className={needsBack ? "mb-3 grid grid-cols-2 gap-3" : "mb-3 grid grid-cols-1 gap-3"}>
        <PhotoTile label={type === "passport" ? "Sidan med foto" : "Framsida"} value={front} onPick={pick("front")} busy={reading === "front"} />
        {needsBack ? <PhotoTile label="Baksida" value={back} onPick={pick("back")} busy={reading === "back"} /> : null}
      </div>
      <p className="mb-3.5 text-[0.8125rem] leading-snug text-muted">
        Hela {type === "passport" ? "sidan" : "kortet"} ska synas. Skarp bild i färg, utan blixt och reflexer. Legitimationen ska vara giltig.
      </p>
      {error ? (
        <p className="mb-3 rounded-2xl bg-[#FDF2F2] px-3.5 py-2.5 text-[0.9375rem] text-[#9B2C2C]" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={!canSubmit} className="velio-tap h-12 w-full rounded-full bg-[#111111] text-[1rem] font-semibold text-white disabled:opacity-40">
        {busy ? "Skickar…" : "Skicka legitimation"}
      </button>
      {onCancel ? (
        <button type="button" onClick={onCancel} className="mt-2 h-11 w-full rounded-full text-[1rem] font-semibold text-muted">
          Senare
        </button>
      ) : null}
      <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[0.8125rem] text-muted">
        <Lock className="size-3.5 shrink-0" /> Bilderna skickas krypterat till vår betalpartner. Velio sparar dem inte.
      </p>
    </form>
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
    personalNumber: "",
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
  // VE-36: the ID step comes after the details when the payment partner asks for it (or straight away in "document" mode).
  const [documentStep, setDocumentStep] = useState(mode === "document");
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
    setForm((current) => ({ ...current, [key]: key === "personalNumber" ? formatPersonnummerInput(event.target.value) : event.target.value }));
  const pnCheck = validatePayoutPersonnummer(form.personalNumber);
  const pnDigits = form.personalNumber.replace(/\D/g, "");
  // Shown once all 12 digits are typed, so the helper is not told off while typing.
  const pnError = pnDigits.length >= 12 && !pnCheck.ok ? pnCheck.message : "";

  const bankFields: Record<string, string> = bankKind === "iban" ? { iban: form.iban } : { clearing: form.clearing, account: form.account };
  const bankFilled = bankKind === "iban" ? form.iban.trim().length > 0 : form.clearing.trim().length > 0 && form.account.trim().length > 0;
  const personFilled =
    ["givenName", "surname", "line1", "postalCode", "city", "phone"].every((key) => form[key as keyof typeof form].trim().length > 0) && pnCheck.ok;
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
              personalNumber: pnCheck.ok ? pnCheck.digits : form.personalNumber,
              nationality: form.nationality,
              line1: form.line1,
              postalCode: form.postalCode,
              city: form.city,
              phone: form.phone,
              acceptTerms: accepted ? "1" : "",
              ...bankFields,
            });
      setResult(done);
      if (mode === "onboard" && (done.needs || []).includes("document")) setDocumentStep(true);
    } catch (reason) {
      setError(friendlyFailure(reason, safeError(reason, "Uppgifterna kunde inte sparas. Försök igen.", "payout"), { retry: () => submit(), source: "payout-form" }));
    } finally {
      setBusy(false);
    }
  };

  if (documentStep) {
    return (
      <IdDocumentForm
        reasons={result ? (result.verificationErrors || []) : initialResult?.verificationErrors || []}
        onCancel={() => (mode !== "document" && result ? setDocumentStep(false) : onCancel?.())}
        onDone={(done) => {
          setResult(done);
          setDocumentStep(false);
        }}
      />
    );
  }
  if (result) return <PayoutConfirmation result={result} onDone={() => onDone(result)} onUploadId={() => setDocumentStep(true)} />;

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
          <Input
            label="Personnummer"
            inputMode="numeric"
            autoComplete="off"
            placeholder="ÅÅÅÅMMDD-XXXX"
            maxLength={13}
            value={form.personalNumber}
            onChange={set("personalNumber")}
            invalid={Boolean(pnError)}
            hint={pnError || "Skickas krypterat till vår betalpartner för att bekräfta vem du är. Velio sparar det inte."}
          />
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
