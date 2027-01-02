"use client";

import { useEffect, type ReactNode } from "react";
import { ArrowLeft, BadgeCheck, Check, ExternalLink, Info } from "lucide-react";
import { useVelio } from "@/lib/velio/store";
import {
  EMPLOYER_THRESHOLD_KR,
  FSKATT_LINKS,
  FSKATT_TEXT,
  employerFeeKr,
  formatKr,
  formatTaxNumber,
  isValidTaxNumber,
  paidToHelperInYear,
  useFskattUi,
} from "@/lib/velio/fskatt";

/* ───────────── Badge ───────────── */

export function FSkattBadge({ show, compact = false }: { show?: boolean; compact?: boolean }) {
  if (!show) return null;
  return (
    <span
      data-testid="fskatt-badge"
      aria-label="Har F-skatt"
      title="Har F-skatt"
      className={
        "inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#E3F1E6] font-bold text-[#1F3D2B] " +
        (compact ? "px-1.5 py-0.5 text-[0.6875rem] leading-[1.3]" : "px-2 py-0.5 text-[0.75rem] leading-[1.3]")
      }
    >
      <BadgeCheck className={(compact ? "size-3" : "size-3.5") + " shrink-0"} strokeWidth={2.4} aria-hidden="true" />
      {FSKATT_TEXT.badge}
    </span>
  );
}

/** Small link so a customer can check F-skatt themselves at Skatteverket. */
export function FSkattVerifyLink({ show }: { show?: boolean }) {
  if (!show) return null;
  return (
    <a
      href={FSKATT_LINKS.check}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-2 inline-flex min-h-8 items-center gap-1 text-[0.8125rem] leading-[1.3] font-semibold text-[#1F3D2B] underline"
    >
      <BadgeCheck className="size-3.5" aria-hidden="true" />
      {FSKATT_TEXT.verify}
      <ExternalLink className="size-3" aria-hidden="true" />
    </a>
  );
}

/* ───────────── Helper toggle (onboarding / edit profile, preview step) ───────────── */

export function FSkattToggle({
  on,
  number,
  onToggle,
  onNumber,
}: {
  on: boolean;
  number: string;
  onToggle: (value: boolean) => void;
  onNumber: (value: string) => void;
}) {
  const invalid = on && number.trim() !== "" && !isValidTaxNumber(number);
  return (
    <div className="rounded-2xl border border-line bg-paper p-4" data-testid="fskatt-toggle">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onToggle(!on)}
        className="flex min-h-12 w-full items-center gap-3 text-left"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#E3F1E6] text-[#1F3D2B]">
          <BadgeCheck className="size-5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[1rem] leading-[1.3] font-bold text-[#111111]">{FSKATT_TEXT.toggle}</span>
          <span className="mt-0.5 block text-[0.8125rem] leading-[1.35] text-[#6B7280]">{FSKATT_TEXT.toggleHint}</span>
        </span>
        <span
          aria-hidden="true"
          className={"relative h-7 w-12 shrink-0 rounded-full transition-colors " + (on ? "bg-[#1F3D2B]" : "bg-[#D1D5DB]")}
        >
          <span
            className={
              "absolute top-0.5 grid size-6 place-items-center rounded-full bg-white shadow transition-[left] " +
              (on ? "left-[1.375rem]" : "left-0.5")
            }
          >
            {on ? <Check className="size-3.5 text-[#1F3D2B]" strokeWidth={3} /> : null}
          </span>
        </span>
      </button>
      {on ? (
        <div className="mt-3 border-t border-line pt-3">
          <label className="block text-[0.875rem] leading-[1.3] font-semibold text-[#111111]" htmlFor="velio-fskatt-number">
            {FSKATT_TEXT.numberLabel}
          </label>
          <input
            id="velio-fskatt-number"
            inputMode="numeric"
            autoComplete="off"
            value={number}
            onChange={(event) => onNumber(event.target.value.slice(0, 14))}
            onBlur={() => {
              if (isValidTaxNumber(number)) onNumber(formatTaxNumber(number));
            }}
            placeholder="ÅÅMMDD-XXXX"
            aria-invalid={invalid}
            className="mt-1.5 h-12 w-full rounded-xl border border-line bg-white px-3.5 text-[1rem] leading-[1.3] text-[#111111] outline-none focus:border-[#1F3D2B]"
          />
          <p className={"mt-1.5 text-[0.8125rem] leading-[1.35] " + (invalid ? "font-semibold text-[#9B2C2C]" : "text-[#6B7280]")}>
            {invalid ? FSKATT_TEXT.numberInvalid : FSKATT_TEXT.numberHint}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/* ───────────── Customer heads-up in the payment sheet ───────────── */

export function EmployerHeadsUp({
  helperId,
  helperName,
  jobId,
  amountKr,
  extra = false,
  onLeave,
}: {
  helperId: string;
  helperName?: string;
  jobId?: string;
  amountKr: number;
  /** Extra charge or tip: the job itself is already counted in the yearly total. */
  extra?: boolean;
  onLeave?: () => void;
}) {
  const accountId = useVelio((state) => state.accountId);
  const posted = useVelio((state) => state.posted);
  const directory = useVelio((state) => state.directory);
  const openService = useVelio((state) => state.openService);
  const serviceId = useVelio((state) => state.serviceId);
  const openGuide = useFskattUi((state) => state.openGuide);
  const setOnlyFskatt = useFskattUi((state) => state.setOnlyFskatt);

  if (!helperId || !accountId || helperId === accountId) return null;
  const helper = directory.find((person) => person.id === helperId);
  if (helper?.hasFSkatt) return null;
  const year = new Date().getFullYear();
  const before = paidToHelperInYear(posted, accountId, helperId, year, extra ? undefined : jobId);
  const total = before + Math.max(0, Math.round(amountKr || 0));
  if (total < EMPLOYER_THRESHOLD_KR) return null;

  const job = posted.find((item) => item.id === jobId);
  const target = job?.serviceId ?? serviceId;

  return (
    <section
      aria-labelledby="velio-employer-title"
      data-testid="employer-headsup"
      className="mt-4 rounded-[1.25rem] border border-[#C9DCCF] bg-[#F4F8F5] p-3.5 text-left"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-white text-[#1F3D2B]">
          <Info className="size-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id="velio-employer-title" className="text-[1rem] leading-[1.3] font-extrabold text-[#1F3D2B]">
            {FSKATT_TEXT.cardTitle}
          </h3>
          <p className="mt-1 text-[0.875rem] leading-[1.4] text-[#3F4742]">{FSKATT_TEXT.cardBody}</p>
          <p className="mt-1 text-[0.8125rem] leading-[1.35] font-semibold text-[#1F3D2B] tabular-nums">
            I år till {(helperName || helper?.name || "hjälparen").split(" ")[0]}: {formatKr(total)}
          </p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2">
        <button
          type="button"
          onClick={() => openGuide(total, helperName || helper?.name || "")}
          className="velio-tap flex h-11 items-center justify-center rounded-full bg-[#1F3D2B] px-2 text-[0.9375rem] leading-[1.3] font-bold text-white"
        >
          {FSKATT_TEXT.how}
        </button>
        <button
          type="button"
          onClick={() => {
            setOnlyFskatt(true);
            onLeave?.();
            if (target) openService(target);
          }}
          className="velio-tap flex h-11 items-center justify-center rounded-full border-2 border-[#1F3D2B] bg-white px-2 text-center text-[0.9375rem] leading-[1.3] font-bold text-[#1F3D2B]"
        >
          {FSKATT_TEXT.showFskatt}
        </button>
      </div>
    </section>
  );
}

/* ───────────── Guide "Så gör du som arbetsgivare" ───────────── */

function Step({ n, icon, title, children }: { n: number; icon: string; title: string; children?: ReactNode }) {
  return (
    <li className="flex items-start gap-3 rounded-[1.25rem] border border-[#ECEEF1] bg-white p-3.5">
      <span className="relative grid size-14 shrink-0 place-items-center rounded-2xl bg-[#E3F1E6] text-[1.75rem] leading-none" aria-hidden="true">
        {icon}
        <span className="absolute -top-1.5 -left-1.5 grid size-6 place-items-center rounded-full bg-[#1F3D2B] text-[0.8125rem] leading-none font-extrabold text-white">
          {n}
        </span>
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-[1.0625rem] leading-[1.3] font-extrabold text-[#111111]">{title}</p>
        {children}
      </div>
    </li>
  );
}

function LinkRow({ href, icon, label }: { href: string; icon: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="velio-tap flex min-h-12 items-center gap-3 rounded-2xl border border-[#ECEEF1] bg-white px-3.5 py-2.5 text-[#1F3D2B]"
    >
      <span className="text-[1.35rem] leading-none" aria-hidden="true">{icon}</span>
      <span className="min-w-0 flex-1 text-[0.9375rem] leading-[1.3] font-bold">{label}</span>
      <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
    </a>
  );
}

export function EmployerGuideHost() {
  const guide = useFskattUi((state) => state.guide);
  const closeGuide = useFskattUi((state) => state.closeGuide);

  useEffect(() => {
    if (!guide) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeGuide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [guide, closeGuide]);

  if (!guide) return null;
  const fee = employerFeeKr(guide.totalKr);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="velio-employer-guide-title"
      data-testid="employer-guide"
      className="absolute inset-0 z-[95] flex flex-col overflow-hidden bg-white"
    >
      <div className="flex items-center gap-1 px-2 pt-3 pb-1">
        <button type="button" aria-label="Tillbaka" onClick={closeGuide} className="grid size-11 place-items-center rounded-full text-[#1F3D2B]">
          <ArrowLeft className="size-5" />
        </button>
        <span className="text-[1rem] leading-[1.3] font-bold text-[#1F3D2B]">Tillbaka</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-8">
        <div className="flex flex-col items-center pt-1 text-center">
          <span className="grid size-24 place-items-center rounded-full bg-[#E3F1E6] text-[3rem] leading-none" aria-hidden="true">🧾</span>
          <h1 id="velio-employer-guide-title" className="mt-2 text-[1.6rem] leading-[1.25] font-extrabold tracking-[-0.02em] text-[#111111]">
            {FSKATT_TEXT.guideTitle}
          </h1>
        </div>

        <ol className="mt-4 space-y-2.5">
          <Step n={1} icon="🧮" title="Vi räknar">
            <p className="mt-0.5 text-[0.9375rem] leading-[1.35] text-[#3F4742] tabular-nums">
              {formatKr(guide.totalKr)} → ca {formatKr(fee)} i avgift
            </p>
            <p className="text-[0.8125rem] leading-[1.35] text-[#6B7280]">31,42 % · dra även av skatt, oftast 30 %</p>
          </Step>
          <Step n={2} icon="🔑" title="Logga in på Skatteverket med BankID">
            <a href={FSKATT_LINKS.skatteverket} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 text-[0.9375rem] leading-[1.3] font-bold text-[#1F3D2B] underline">
              skatteverket.se <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </Step>
          <Step n={3} icon="📝" title="Lämna förenklad arbetsgivardeklaration">
            <p className="mt-0.5 text-[0.9375rem] leading-[1.35] text-[#3F4742]">En per hjälpare och månad · blankett SKV 4805</p>
          </Step>
          <Step n={4} icon="📅" title="Senast den 12:e månaden efter">
            <p className="mt-0.5 text-[0.9375rem] leading-[1.35] text-[#3F4742]">Betala till ditt skattekonto</p>
          </Step>
        </ol>

        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-[#F4F8F5] px-3.5 py-3">
          <span className="text-[1.6rem] leading-none" aria-hidden="true">✅</span>
          <p className="text-[0.875rem] leading-[1.35] font-semibold text-[#1F3D2B]">Hjälpare med F-skatt: du behöver inte göra något.</p>
        </div>

        <h2 className="mt-5 text-[1rem] leading-[1.3] font-extrabold text-[#111111]">Läs mer hos Skatteverket</h2>
        <div className="mt-2 space-y-2">
          <LinkRow href={FSKATT_LINKS.hirePrivate} icon="🏠" label="Anlita en privatperson" />
          <LinkRow href={FSKATT_LINKS.simplified} icon="📄" label="Förenklad arbetsgivardeklaration" />
          <LinkRow href={FSKATT_LINKS.check} icon="🔎" label="Kontrollera F-skatt" />
        </div>

        <p className="mt-4 text-[0.75rem] leading-[1.35] text-[#6B7280]">{FSKATT_TEXT.disclaimer}</p>

        <button
          type="button"
          onClick={closeGuide}
          className="velio-tap mt-5 flex h-12 w-full items-center justify-center rounded-full bg-[#1F3D2B] text-[1rem] leading-[1.3] font-bold text-white"
        >
          Okej
        </button>
      </div>
    </div>
  );
}

/* ───────────── Browse chip when "Visa hjälpare med F-skatt" is on ───────────── */

export function FSkattFilterChip() {
  const only = useFskattUi((state) => state.onlyFskatt);
  const setOnly = useFskattUi((state) => state.setOnlyFskatt);
  if (!only) return null;
  return (
    <button
      type="button"
      onClick={() => setOnly(false)}
      aria-label="Visa alla hjälpare"
      data-testid="fskatt-filter-chip"
      className="mb-3 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#1F3D2B] px-3 text-[0.8125rem] leading-[1.3] font-bold text-white"
    >
      <BadgeCheck className="size-3.5" aria-hidden="true" />
      {FSKATT_TEXT.filterChip}
      <span aria-hidden="true">✕</span>
    </button>
  );
}
