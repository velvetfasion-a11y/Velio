"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ExternalLink, ReceiptText } from "lucide-react";
import { useVelio } from "@/lib/velio/store";
import {
  TAX_LINKS,
  TAX_TEXT,
  declarationDeadline,
  dismissTaxNotice,
  earningsInYear,
  formatKr,
  isTaxNoticeDismissed,
  taxNoteId,
  taxNoticeTarget,
  type TaxNoticeTarget,
} from "@/lib/velio/tax-notice";
import { FSKATT_LINKS, FSKATT_TEXT } from "@/lib/velio/fskatt";

/* ───────────── Guide open state (shared by Business home and the notification list) ───────────── */

let guideYear: number | null = null;
const guideListeners = new Set<() => void>();

export function openTaxGuide(year?: number) {
  guideYear = year ?? new Date().getFullYear();
  guideListeners.forEach((fn) => fn());
}

export function closeTaxGuide() {
  guideYear = null;
  guideListeners.forEach((fn) => fn());
}

function useGuideYear() {
  const [year, setYear] = useState<number | null>(guideYear);
  useEffect(() => {
    const fn = () => setYear(guideYear);
    guideListeners.add(fn);
    fn();
    return () => {
      guideListeners.delete(fn);
    };
  }, []);
  return year;
}

function useDismissTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((n) => n + 1);
    window.addEventListener("velio-tax-notice-change", fn);
    window.addEventListener("storage", fn);
    return () => {
      window.removeEventListener("velio-tax-notice-change", fn);
      window.removeEventListener("storage", fn);
    };
  }, []);
  return tick;
}

/* ───────────── Illustration: a declaration with a green check (original drawing, no logos) ───────────── */

export function TaxIllustration({ size = 96 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" role="img" aria-label="Deklaration med grön bock" className="shrink-0">
      <circle cx="60" cy="60" r="56" fill="#E3F1E6" />
      <rect x="32" y="20" width="52" height="70" rx="7" fill="#FFFFFF" stroke="#1F3D2B" strokeWidth="3" />
      <rect x="42" y="32" width="32" height="5" rx="2.5" fill="#1F3D2B" />
      <rect x="42" y="44" width="26" height="4" rx="2" fill="#B7CDBE" />
      <rect x="42" y="54" width="30" height="4" rx="2" fill="#B7CDBE" />
      <rect x="42" y="64" width="20" height="4" rx="2" fill="#B7CDBE" />
      <text x="70" y="82" textAnchor="middle" fontSize="15" fontWeight="800" fill="#1F3D2B" fontFamily="system-ui, sans-serif">kr</text>
      <circle cx="82" cy="84" r="17" fill="#1F3D2B" stroke="#FFFFFF" strokeWidth="3" />
      <path d="M74.5 84.5l5 5 10-10.5" fill="none" stroke="#FFFFFF" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" className="velio-tax-check" />
    </svg>
  );
}

/* ───────────── Notice card on Business home ───────────── */

export function TaxNoticeCard() {
  const loggedIn = useVelio((state) => state.loggedIn);
  const accountId = useVelio((state) => state.accountId);
  const earnings = useVelio((state) => state.helperEarnings);
  useDismissTick();
  const [now] = useState(() => new Date());
  const target: TaxNoticeTarget | null = loggedIn && accountId ? taxNoticeTarget(earnings, now) : null;

  // Keep a notification-list entry for the income year, so the guide can be found again after "Okej".
  useEffect(() => {
    if (!target || !accountId) return;
    const id = taxNoteId(target.year);
    const state = useVelio.getState();
    if (state.appNotifications.some((note) => note.id === id)) return;
    state.pushNotification({
      id,
      kind: "info",
      title: TAX_TEXT.noteTitle,
      body: TAX_TEXT.noteBody(target.year, formatKr(target.totalKr)),
      route: "tax-guide",
    });
  }, [target, accountId]);

  if (!target || isTaxNoticeDismissed(accountId, target.year)) return null;
  const previous = target.year !== now.getFullYear();

  return (
    <section
      aria-labelledby="velio-tax-notice-title"
      data-testid="tax-notice"
      className="velio-card-in mt-3.5 rounded-[1.4rem] border border-[#C9DCCF] bg-white p-4 shadow-[0_1px_2px_rgba(17,17,17,0.04)]"
    >
      <div className="flex items-center gap-3">
        <TaxIllustration size={76} />
        <div className="min-w-0 flex-1">
          <h2 id="velio-tax-notice-title" className="text-[1.125rem] leading-[1.3] font-extrabold tracking-[-0.01em] text-[#111111]">
            {TAX_TEXT.title}
          </h2>
          <p className="mt-1 text-[0.9375rem] leading-[1.35] text-[#3F4742]">
            {previous ? TAX_TEXT.bodyPrevious(target.year) : TAX_TEXT.body}
          </p>
        </div>
      </div>
      <div className="mt-3.5 grid grid-cols-1 gap-2">
        <button
          type="button"
          onClick={() => dismissTaxNotice(accountId, target.year)}
          className="velio-tap flex h-12 w-full items-center justify-center rounded-full bg-[#1F3D2B] text-[1rem] leading-[1.3] font-bold text-white"
        >
          {TAX_TEXT.ok}
        </button>
        <button
          type="button"
          onClick={() => openTaxGuide(target.year)}
          className="velio-tap flex h-12 w-full items-center justify-center rounded-full border-2 border-[#1F3D2B] bg-white text-[1rem] leading-[1.3] font-bold text-[#1F3D2B]"
        >
          {TAX_TEXT.guide}
        </button>
      </div>
    </section>
  );
}

/* ───────────── Guide ───────────── */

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

export function TaxGuideHost() {
  const year = useGuideYear();
  const earnings = useVelio((state) => state.helperEarnings);
  const accountId = useVelio((state) => state.accountId);

  useEffect(() => {
    if (year == null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeTaxGuide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [year]);

  if (year == null) return null;
  const total = earningsInYear(earnings, year);
  const deadline = declarationDeadline(year);
  const thisYear = new Date().getFullYear();
  const otherYear = year === thisYear ? year - 1 : thisYear;
  const otherTotal = earningsInYear(earnings, otherYear);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="velio-tax-guide-title"
      data-testid="tax-guide"
      className="absolute inset-0 z-50 flex flex-col overflow-hidden bg-white"
    >
      <div className="flex items-center gap-1 px-2 pt-3 pb-1">
        <button type="button" aria-label="Tillbaka" onClick={closeTaxGuide} className="grid size-11 place-items-center rounded-full text-[#1F3D2B]">
          <ArrowLeft className="size-5" />
        </button>
        <span className="text-[1rem] leading-[1.3] font-bold text-[#1F3D2B]">Tillbaka</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-8">
        <div className="flex flex-col items-center pt-1 text-center">
          <TaxIllustration size={104} />
          <h1 id="velio-tax-guide-title" className="mt-2 text-[1.6rem] leading-[1.25] font-extrabold tracking-[-0.02em] text-[#111111]">
            Så deklarerar du
          </h1>
          <p className="mt-1 text-[0.9375rem] leading-[1.35] text-[#3F4742]">Inkomstår {year}</p>
        </div>

        {/* Se dina intäkter */}
        <div className="mt-4 rounded-[1.4rem] bg-[#1F3D2B] px-5 py-4 text-white" data-testid="tax-year-total">
          <p className="flex items-center gap-1.5 text-[0.8125rem] leading-[1.3] font-semibold text-white/75">
            <ReceiptText className="size-4" aria-hidden="true" /> Dina intäkter från VELIO {year}
          </p>
          <p className="mt-1 text-[2.1rem] leading-[1.25] font-extrabold tracking-[-0.02em] tabular-nums">{formatKr(total)}</p>
          <p className="text-[0.8125rem] leading-[1.35] text-white/75">Efter VELIO:s avgift · tips och tillägg ingår</p>
          {otherTotal > 0 ? (
            <p className="mt-1 text-[0.8125rem] leading-[1.35] text-white/75 tabular-nums">
              {otherYear}: {formatKr(otherTotal)}
            </p>
          ) : null}
        </div>

        <ol className="mt-4 space-y-2.5">
          <Step n={1} icon="🧾" title="Se dina intäkter">
            <p className="mt-0.5 text-[0.9375rem] leading-[1.35] text-[#3F4742]">Beloppet ovan + andra jobb</p>
            <a href={TAX_LINKS.incomeInfo} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 text-[0.9375rem] leading-[1.3] font-bold text-[#1F3D2B] underline">
              Mina inkomstuppgifter <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </Step>
          <Step n={2} icon="🔑" title="Logga in med BankID">
            <a href={TAX_LINKS.skatteverket} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 text-[0.9375rem] leading-[1.3] font-bold text-[#1F3D2B] underline">
              skatteverket.se <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </Step>
          <Step n={3} icon="✏️" title="Fyll i som inkomst av tjänst">
            <p className="mt-0.5 text-[0.9375rem] leading-[1.35] text-[#3F4742]">Skatteverkets guide visar rätt ruta</p>
            <a href={TAX_LINKS.guide} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 text-[0.9375rem] leading-[1.3] font-bold text-[#1F3D2B] underline">
              Öppna guiden <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </Step>
          <Step n={4} icon="📅" title={"Skicka in senast " + deadline.label} />
        </ol>

        <div className="mt-4 grid grid-cols-3 gap-2" aria-label="Bra att veta">
          {[
            ["🏦", "VELIO drar ingen skatt"],
            ["🧮", "Dra av t.ex. resor och verktyg"],
            ["📋", "Spara kvitton i 7 år"],
          ].map(([icon, label]) => (
            <div key={label} className="flex flex-col items-center rounded-2xl bg-[#F4F8F5] px-2 py-3 text-center">
              <span className="text-[1.6rem] leading-none" aria-hidden="true">{icon}</span>
              <span className="mt-1.5 text-[0.75rem] leading-[1.3] font-semibold text-[#1F3D2B]">{label}</span>
            </div>
          ))}
        </div>

        <a
          href={FSKATT_LINKS.apply}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="tax-fskatt-tip"
          className="velio-tap mt-4 flex min-h-12 items-center gap-3 rounded-2xl bg-[#E3F1E6] px-3.5 py-2.5 text-[#1F3D2B]"
        >
          <span className="text-[1.5rem] leading-none" aria-hidden="true">✅</span>
          <span className="min-w-0 flex-1 text-[0.9375rem] leading-[1.3] font-bold">{FSKATT_TEXT.helperTip}</span>
          <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
        </a>

        <h2 className="mt-5 text-[1rem] leading-[1.3] font-extrabold text-[#111111]">Läs mer hos Skatteverket</h2>
        <div className="mt-2 space-y-2">
          <LinkRow href={TAX_LINKS.sellServices} icon="🛠️" label="Sälja tjänster" />
          <LinkRow href={TAX_LINKS.whoDeclares} icon="❓" label="Vem ska deklarera?" />
          <LinkRow href={TAX_LINKS.platforms} icon="📱" label="Sälja via digitala plattformar" />
        </div>

        <p className="mt-4 text-[0.75rem] leading-[1.35] text-[#6B7280]">
          Allmän information, inte personlig skatterådgivning. Du måste deklarera om dina sammanlagda inkomster når gränsen, eller om du fått en deklaration.
        </p>

        <button
          type="button"
          onClick={() => {
            if (accountId) dismissTaxNotice(accountId, year);
            closeTaxGuide();
          }}
          className="velio-tap mt-5 flex h-12 w-full items-center justify-center rounded-full bg-[#1F3D2B] text-[1rem] leading-[1.3] font-bold text-white"
        >
          {TAX_TEXT.ok}
        </button>
      </div>
    </div>
  );
}
