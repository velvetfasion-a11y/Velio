"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, ArrowLeft, ArrowRight, Camera, Check, CheckCircle2, ChevronDown, CircleHelp, Clock, Globe, Landmark, Lock, ShieldCheck, UserRound } from "lucide-react";
import { useVelio } from "@/lib/velio/store";
import { openSupportChat } from "@/components/velio/support-sheet";
import { refreshWalletBalance } from "@/lib/velio/wallet-sync";
import { BANK_ERRORS, normalizeBankAccount } from "@/lib/velio/se-bank-account";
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
  "h-12 w-full min-w-0 rounded-[0.8rem] border border-[#D9DCDA] bg-white px-3 text-[1rem] outline-none focus:border-[#1F3D2B] aria-[invalid=true]:border-[#9B2C2C]";

function Input({ label, hint, invalid, ...props }: { label: string; hint?: string; invalid?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="mb-3 block min-w-0">
      <span className="mb-1 block text-[0.9375rem] font-semibold">{label}</span>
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
        {ready ? " Beloppet syns i ditt saldo när kunden betalar." : needsInfo ? "" : " Det brukar gå snabbt. Du kan redan nu ta uppdrag."}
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

function parseSavedAddress(line: string) {
  const parts = line.split(",").map((part) => part.trim()).filter((part) => part && !/^(sverige|sweden|se)$/i.test(part));
  const street = parts[0] && /\d/.test(parts[0]) ? parts[0] : "";
  let postalCode = "";
  let city = "";
  for (const part of parts.slice(1)) {
    const match = part.match(/^(?:(\d{3})\s?(\d{2})\s+)?([^\d]+)$/);
    if (match) {
      postalCode = match[1] ? match[1] + " " + match[2] : "";
      city = match[3].trim();
      break;
    }
    if (/^\d{3}\s?\d{2}$/.test(part)) postalCode = part.replace(/\s/g, "").replace(/^(\d{3})(\d{2})$/, "$1 $2");
  }
  return { line1: street, postalCode, city };
}

/** One payout setup page for every entry point, in the same design as "Ta ut pengar". */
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
  const go = useVelio((state) => state.go);
  const countries = useMemo(countryOptions, []);
  const id = useId();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [form, setForm] = useState(() => {
    const state = useVelio.getState();
    const home =
      (state.addresses || []).find((address) => address.primary) ||
      (state.addresses || []).find((address) => /^(hem|home)$/i.test(address.label || ""));
    const address = home ? parseSavedAddress(home.line || "") : { line1: "", postalCode: "", city: "" };
    const names = String(state.verifiedName || "").trim().split(/\s+/).filter(Boolean);
    const bankId = state.bankIdPersonalNumber ? formatPersonnummerInput(state.bankIdPersonalNumber) : "";
    return {
      givenNames: names.length > 1 ? names.slice(0, -1).join(" ") : "",
      surname: names.length > 1 ? names[names.length - 1] : "",
      personalNumber: validatePayoutPersonnummer(bankId).ok ? bankId : "",
      nationality: "SE",
      ...address,
      phone: state.profile?.phone || "",
      clearing: "",
      account: "",
      iban: "",
    };
  });
  const touched = useRef<Set<string>>(new Set());
  const nameParts = useRef<{ combined: string; givenName: string; middleName: string } | null>(null);
  const [bankKind, setBankKind] = useState<BankKind>("clearing");
  const [bankOpen, setBankOpen] = useState(false);
  const [bankConfirmed, setBankConfirmed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [sheet, setSheet] = useState<"bank" | "submit" | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<HiddenOnboardingResult | null>(initialResult);
  const [documentStep, setDocumentStep] = useState(mode === "document");

  useEffect(() => {
    setTarget((document.querySelector(".velio-frame") as HTMLElement | null) || document.body);
  }, []);

  useEffect(() => {
    if (mode !== "onboard") return;
    let alive = true;
    hiddenOnboardingPrefill()
      .then((prefill) => {
        if (!alive) return;
        const combined = [prefill.givenName, prefill.middleName].filter(Boolean).join(" ");
        if (combined) nameParts.current = { combined, givenName: prefill.givenName || "", middleName: prefill.middleName || "" };
        setForm((current) => ({
          ...current,
          givenNames: !touched.current.has("givenNames") && combined ? combined : current.givenNames,
          surname: !touched.current.has("surname") && prefill.surname ? prefill.surname : current.surname,
          phone: !touched.current.has("phone") && prefill.phone ? prefill.phone : current.phone,
          nationality: !touched.current.has("nationality") && prefill.nationality ? prefill.nationality : current.nationality,
        }));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [mode]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      if (sheet) setSheet(null);
      else if (!result && !documentStep) onCancel?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet, busy, result, documentStep, onCancel]);

  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    touched.current.add(key);
    const value = key === "personalNumber" ? formatPersonnummerInput(event.target.value) : event.target.value;
    setForm((current) => ({ ...current, [key]: value }));
    setError("");
  };

  const pnCheck = validatePayoutPersonnummer(form.personalNumber);
  const pnDigits = form.personalNumber.replace(/\D/g, "");
  const pnError = pnDigits.length >= 12 && !pnCheck.ok ? pnCheck.message : "";

  const bankFields: Record<string, string> =
    bankKind === "iban"
      ? { iban: form.iban.replace(/\s/g, "").toUpperCase() }
      : { clearing: form.clearing.replace(/[\s.-]/g, ""), account: form.account.replace(/[\s.-]/g, "") };

  let bank: { ok: boolean; last4: string; message: string } = { ok: false, last4: "", message: "Fyll i ditt bankkonto." };
  try {
    const normalized =
      bankKind === "iban"
        ? form.iban.trim()
          ? normalizeBankAccount({ iban: form.iban })
          : null
        : form.clearing.trim() && form.account.trim()
          ? normalizeBankAccount({ clearing: form.clearing, account: form.account })
          : null;
    if (normalized) bank = { ok: true, last4: normalized.last4, message: "" };
  } catch (reason) {
    bank = { ok: false, last4: "", message: reason instanceof Error ? reason.message : BANK_ERRORS.account };
  }
  const bankMask = bankKind === "iban" ? "SE•• •••• " + bank.last4 : "•••• " + bank.last4;
  const detailsReady =
    pnCheck.ok &&
    Boolean(form.nationality) &&
    Boolean(form.line1.trim()) &&
    /^\d{5}$/.test(form.postalCode.replace(/\s/g, "")) &&
    Boolean(form.city.trim());

  const validate = () => {
    if (mode === "onboard") {
      if (!form.givenNames.trim()) {
        setError("Fyll i för- och mellannamn.");
        return false;
      }
      if (!form.surname.trim()) {
        setError("Fyll i ditt efternamn.");
        return false;
      }
      if (!accepted) {
        setError("Godkänn villkoren för att fortsätta.");
        return false;
      }
      if (!detailsReady) {
        setDetailsOpen(true);
        setError(!pnCheck.ok ? pnCheck.message || "Fyll i ditt personnummer." : "Fyll i gatuadress, postnummer och ort.");
        return false;
      }
      if (!form.phone.trim()) {
        setError("Fyll i ditt mobilnummer.");
        return false;
      }
    }
    if (!bank.ok) {
      setBankOpen(true);
      setError(bank.message);
      return false;
    }
    setError("");
    return true;
  };

  const scrollMessage = () => {
    setTimeout(() => document.getElementById(id + "-error")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  };

  const save = async () => {
    if (busy || !validate()) return;
    setBusy(true);
    setError("");
    const words = form.givenNames.trim().split(/\s+/).filter(Boolean);
    const original = nameParts.current;
    // First word = first name, the rest = middle names (existing backend contract; Stripe gets the first name only).
    const keep = original && original.combined === form.givenNames;
    const givenName = keep && original ? original.givenName : words[0] || "";
    const middleName = keep && original ? original.middleName : words.slice(1).join(" ");
    try {
      const done =
        mode === "bank"
          ? await updateHiddenBank(bankFields)
          : await submitHiddenOnboarding({
              givenName,
              middleName,
              surname: form.surname.trim(),
              personalNumber: pnCheck.ok ? pnCheck.digits : form.personalNumber,
              nationality: form.nationality,
              line1: form.line1,
              postalCode: form.postalCode,
              city: form.city,
              phone: form.phone,
              acceptTerms: accepted ? "1" : "",
              ...bankFields,
            });
      setForm((current) => ({ ...current, clearing: "", account: "", iban: "", personalNumber: "" }));
      setSheet(null);
      setResult(done);
      if (mode === "onboard" && (done.needs || []).includes("document")) setDocumentStep(true);
      void refreshWalletBalance();
    } catch (reason) {
      setSheet(null);
      setError(friendlyFailure(reason, safeError(reason, "Uppgifterna kunde inte sparas. Försök igen.", "payout"), { source: "payout-form" }));
      scrollMessage();
    } finally {
      setBusy(false);
    }
  };

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    if (!validate()) {
      scrollMessage();
      return;
    }
    setBankOpen(false);
    // The bank was already confirmed and no full number has been shown since: send it.
    if (bankConfirmed) void save();
    else setSheet("submit");
  };

  const close = () => {
    if (busy) return;
    if (result) onDone(result);
    else onCancel?.();
  };

  let body: React.ReactNode;
  if (documentStep) {
    body = (
      <IdDocumentForm
        reasons={result ? result.verificationErrors || [] : initialResult?.verificationErrors || []}
        onCancel={() => (mode !== "document" && result ? setDocumentStep(false) : onCancel?.())}
        onDone={(done) => {
          setResult(done);
          setDocumentStep(false);
        }}
      />
    );
  } else if (result) {
    body = <PayoutConfirmation result={result} onDone={() => onDone(result)} onUploadId={() => setDocumentStep(true)} />;
  } else {
    body = (
      <form onSubmit={submit} aria-label="Utbetalningsuppgifter" noValidate autoComplete="off">
        <div className="relative mb-5 overflow-hidden rounded-[1.25rem] bg-[#1F3D2B] px-5 py-5 text-white">
          <svg aria-hidden className="pointer-events-none absolute inset-y-0 right-0 h-full w-[62%]" viewBox="0 0 240 130" preserveAspectRatio="none" fill="none">
            {Array.from({ length: 12 }).map((_, i) => (
              <path
                key={i}
                d={"M" + (-10 + i * 3) + " " + (120 - i * 2) + " C " + (70 + i * 2) + " " + (130 - i * 6) + ", " + (120 + i * 2) + " " + (20 + i * 5) + ", 250 " + (10 + i * 7)}
                stroke="#7FD1A0"
                strokeOpacity={0.16 + (i % 4) * 0.05}
              />
            ))}
          </svg>
          <div className="relative flex items-center gap-3">
            <ShieldCheck className="size-9 shrink-0" strokeWidth={1.6} />
            <div className="min-w-0">
              <h1 className="text-[1.65rem] leading-tight font-extrabold tracking-[-0.02em]">{mode === "bank" ? "Byt bankkonto" : "Koppla bankkonto"}</h1>
              <p className="mt-1 flex items-center gap-1.5 text-[0.875rem] text-white/80">
                <Lock className="size-3.5" /> Krypterat
              </p>
            </div>
          </div>
        </div>

        {mode === "onboard" ? (
          <>
            <Input label="För- och mellannamn" autoComplete="given-name" maxLength={121} value={form.givenNames} onChange={set("givenNames")} />
            <Input
              label="Efternamn"
              autoComplete="family-name"
              maxLength={60}
              value={form.surname}
              onChange={set("surname")}
              hint="Skriv hela dubbla efternamn, t.ex. Johansson Berg."
            />
            <label className="mb-5 flex items-start gap-3 rounded-[1rem] bg-[#F5F6F5] px-3.5 py-3">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(event) => {
                  setAccepted(event.target.checked);
                  setError("");
                }}
                className="mt-0.5 size-5 shrink-0 accent-[#1F3D2B]"
                data-setup-terms
              />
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

            <div className="mb-4 overflow-hidden rounded-[1rem] border border-[#E3E5E4] bg-white">
              <button
                type="button"
                aria-expanded={detailsOpen}
                aria-controls={id + "-details"}
                onClick={() => setDetailsOpen((value) => !value)}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left"
                data-setup-details-toggle
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#E3F1E6] text-[#1F3D2B]">
                  {detailsReady ? <Check className="size-5" /> : <UserRound className="size-5" strokeWidth={1.8} />}
                </span>
                <span className="min-w-0 flex-1 text-[0.9375rem] leading-snug font-semibold">Fler uppgifter (krävs för utbetalning)</span>
                <ChevronDown className={"size-5 shrink-0 text-[#5B6168] transition-transform " + (detailsOpen ? "rotate-180" : "")} />
              </button>
              {detailsOpen ? (
                <div id={id + "-details"} className="border-t border-[#ECEEED] px-4 pt-3 pb-1">
                  <Input
                    label="Personnummer"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="ÅÅÅÅMMDD-XXXX"
                    maxLength={13}
                    value={form.personalNumber}
                    onChange={set("personalNumber")}
                    invalid={Boolean(pnError)}
                    hint={pnError || "Skickas krypterat till vår betalpartner. Velio sparar det inte."}
                  />
                  <label className="mb-3 block">
                    <span className="mb-1 block text-[0.9375rem] font-semibold">Medborgarskap</span>
                    <select className={inputClass} value={form.nationality} onChange={set("nationality")}>
                      {countries.map((country) => (
                        <option key={country.code} value={country.code}>
                          {country.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Input label="Gatuadress" autoComplete="street-address" value={form.line1} onChange={set("line1")} />
                  <div className="grid grid-cols-2 gap-3">
                    <Input label="Postnummer" inputMode="numeric" autoComplete="postal-code" placeholder="114 32" value={form.postalCode} onChange={set("postalCode")} />
                    <Input label="Ort" autoComplete="address-level2" value={form.city} onChange={set("city")} />
                  </div>
                </div>
              ) : null}
            </div>

            <Input label="Mobilnummer" type="tel" inputMode="tel" autoComplete="tel" placeholder="070 123 45 67" value={form.phone} onChange={set("phone")} />
          </>
        ) : null}

        <div className="mt-5 overflow-hidden rounded-[1rem] border border-[#E3E5E4] bg-white">
          <button
            type="button"
            aria-expanded={bankOpen}
            aria-controls={id + "-bank"}
            disabled={busy}
            onClick={() => setBankOpen((value) => !value)}
            className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left"
            data-setup-bank-toggle
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#E3F1E6] text-[#1F3D2B]">
              <Landmark className="size-5" strokeWidth={1.8} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[1.0625rem] font-bold tabular-nums" data-setup-bank-label>
                {bank.ok && !bankOpen ? bankMask : "Bankkonto eller IBAN"}
              </span>
              <span className="flex items-center gap-1 text-[0.875rem] text-[#5B6168]">
                <Lock className="size-3.5" />
                {bank.ok && bankConfirmed ? "Bekräftat" : "Kontot ska stå i ditt namn."}
              </span>
            </span>
            <ChevronDown className={"size-5 shrink-0 text-[#5B6168] transition-transform " + (bankOpen ? "rotate-180" : "")} />
          </button>

          {bankOpen ? (
            <div id={id + "-bank"} className="border-t border-[#ECEEED] px-4 pt-3 pb-4">
              {bankConfirmed && bank.ok ? (
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 text-[1rem] font-semibold tabular-nums">{bankMask}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setBankConfirmed(false);
                      setForm((current) => ({ ...current, clearing: "", account: "", iban: "" }));
                    }}
                    className="h-10 shrink-0 rounded-full border border-[#D9DCDA] px-4 text-[0.9375rem] font-semibold text-[#1F3D2B]"
                  >
                    Byt konto
                  </button>
                </div>
              ) : (
                <>
                  <div className="mb-4 grid grid-cols-2 gap-1 rounded-[0.9rem] bg-[#F1F2F2] p-1" role="tablist" aria-label="Kontotyp">
                    {(["clearing", "iban"] as const).map((kind) => {
                      const active = bankKind === kind;
                      const Icon = kind === "clearing" ? Landmark : Globe;
                      return (
                        <button
                          key={kind}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            setBankKind(kind);
                            setError("");
                          }}
                          className={
                            "flex h-12 items-center justify-center gap-2 rounded-[0.7rem] text-[1rem] font-semibold transition " +
                            (active ? "bg-white text-[#1F3D2B] shadow-[0_1px_4px_rgba(17,17,17,0.10)]" : "text-[#4B5563]")
                          }
                        >
                          <Icon className="size-5" strokeWidth={1.8} />
                          {kind === "clearing" ? "Bankkonto" : "IBAN"}
                        </button>
                      );
                    })}
                  </div>
                  {bankKind === "clearing" ? (
                    <div className="grid grid-cols-2 gap-3">
                      <Input label="Clearingnummer" inputMode="numeric" autoComplete="off" placeholder="XXXX" value={form.clearing} onChange={set("clearing")} />
                      <Input label="Kontonummer" inputMode="numeric" autoComplete="off" placeholder="XXX XXX XXXX" value={form.account} onChange={set("account")} />
                    </div>
                  ) : (
                    <Input label="IBAN" autoCapitalize="characters" autoComplete="off" placeholder="SEXX XXXX XXXX XXXX XXXX XXXX" value={form.iban} onChange={set("iban")} />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!bank.ok) {
                        setError(bank.message);
                        return;
                      }
                      setError("");
                      setSheet("bank");
                    }}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-[0.8rem] bg-[#E3F1E6] text-[0.9375rem] font-semibold text-[#1F3D2B]"
                    data-setup-bank-done
                  >
                    <Check className="size-4" /> Klar
                  </button>
                </>
              )}
            </div>
          ) : null}
        </div>
        {error ? (
          <p id={id + "-error"} className="mt-3 rounded-2xl bg-[#FDF2F2] px-3.5 py-3 text-[0.9375rem] text-[#9B2C2C]" role="alert">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="velio-tap mt-5 flex h-14 w-full items-center justify-center gap-2 rounded-[0.9rem] bg-[#1F3D2B] text-[1.0625rem] font-bold text-white"
          data-setup-submit
        >
          {busy ? "Sparar…" : "Spara bankuppgifter"} <ArrowRight className="size-5" />
        </button>
        {onCancel ? (
          <button type="button" disabled={busy} onClick={onCancel} className="mt-2 h-11 w-full rounded-full text-[1rem] font-semibold text-[#5B6168]">
            Avbryt
          </button>
        ) : null}
      </form>
    );
  }

  if (!target) return null;
  return createPortal(
    <div
      className={
        (target === document.body ? "fixed velio-safe-top" : "absolute") +
        " inset-0 z-[65] overflow-x-hidden overflow-y-auto overscroll-contain bg-white pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pb-[calc(2rem+env(safe-area-inset-bottom))] text-left text-[#111111]"
      }
      role="dialog"
      aria-modal="true"
      aria-label={mode === "bank" ? "Byt bankkonto" : "Koppla bankkonto"}
      data-payout-setup-page
      onSubmit={(event) => event.stopPropagation()}
    >
      <div className="mx-auto w-full max-w-lg pt-2">
        <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center pt-1">
          <button type="button" aria-label="Tillbaka" onClick={close} className="grid size-11 place-items-center justify-self-start rounded-full">
            <ArrowLeft className="size-6" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={() => {
              close();
              if (!busy) go("home");
            }}
            className="justify-self-center font-serif text-[1.7rem] leading-none font-medium tracking-[0.28em]"
          >
            VELIO
          </button>
          <button
            type="button"
            aria-label="Hjälp"
            onClick={() => openSupportChat({ entry: "wallet" })}
            className="grid size-11 place-items-center justify-self-end rounded-full"
          >
            <CircleHelp className="size-7" strokeWidth={1.6} />
          </button>
        </div>
        {body}
      </div>

      {sheet ? (
        <div className="fixed inset-0 z-10 flex items-end justify-center" role="dialog" aria-modal="true" aria-label="Spara bankuppgifter">
          <button type="button" aria-label="Stäng" disabled={busy} onClick={() => setSheet(null)} className="absolute inset-0 bg-black/40" />
          <div className="relative w-full max-w-lg rounded-t-[1.5rem] bg-white px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-center">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D9DCDA]" />
            <span className="mx-auto grid size-14 place-items-center rounded-full bg-[#E3F1E6] text-[#1F3D2B]">
              <Landmark className="size-7" strokeWidth={1.8} />
            </span>
            <p className="mt-3 text-[1.25rem] font-bold tabular-nums" data-setup-confirm-question>
              Spara kontot •••• {bank.last4} för framtida uttag?
            </p>
            {sheet === "submit" && mode === "onboard" ? (
              <p className="mt-2 text-[0.9375rem] break-words text-[#5B6168]">
                {form.givenNames.trim()} {form.surname.trim()}
              </p>
            ) : null}
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button type="button" disabled={busy} onClick={() => setSheet(null)} className="min-h-12 rounded-full border border-[#D9DCDA] text-[1rem] font-semibold">
                Avbryt
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (sheet === "bank") {
                    setBankConfirmed(true);
                    setBankOpen(false);
                    setSheet(null);
                  } else {
                    void save();
                  }
                }}
                className="min-h-12 rounded-full bg-[#1F3D2B] text-[1rem] font-semibold text-white"
                data-setup-confirm
              >
                {busy ? "Sparar…" : "Spara"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>,
    target,
  );
}
