"use client";

import { useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatSwishPhone, krLabel, normalizeSwishPhone, referralShareUrl, type ReferralSummary, type ReferralWithdrawal } from "@/lib/velio/referral";

const finePrint =
  "Bonusen betalas när personen du bjudit in har skapat konto och verifierat sin identitet. En bonus per person. Du kan inte bjuda in dig själv. Kampanjen gäller i 30 dagar, minst 50 kr för uttag och högst 990 kr per person.";

export function ReferralCampaignSheet({
  code,
  link,
  onClose,
  onCopy,
}: {
  code: string;
  link?: string;
  onClose: () => void;
  onCopy: (url: string) => void;
}) {
  const url = link || (code ? referralShareUrl(code) : "");
  const [copied, setCopied] = useState(false);
  const copy = () => {
    if (!url) return;
    onCopy(url);
    setCopied(true);
  };

  return (
    <div className="velio-backdrop-in absolute inset-0 z-40 flex flex-col justify-end bg-ink/35 backdrop-blur-[2px]" onClick={onClose}>
      <div
        role="dialog"
        aria-labelledby="referral-title"
        aria-modal="true"
        className="velio-sheet-up max-h-[88%] overflow-y-auto rounded-t-[1.75rem] bg-white px-5 pt-3 pb-8 shadow-soft lg:mx-auto lg:mb-6 lg:w-full lg:max-w-lg lg:rounded-[1.75rem]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-[#ECEEF1]" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[12px] font-semibold text-[#111111]">
              <span className="size-1.5 rounded-full bg-[#2563EB]" /> 30 dagar
            </span>
            <h2 id="referral-title" className="mt-3 text-[1.65rem] leading-[1.05] font-extrabold tracking-[-0.03em] text-[#111111]">
              Bjud in vänner.
              <br />
              Få 10 kr per person.
            </h2>
          </div>
          <button type="button" aria-label="Stäng" onClick={onClose} className="velio-tap grid size-10 shrink-0 place-items-center rounded-full bg-[#F3F4F6] text-[#111111]">
            <X className="size-4" />
          </button>
        </div>
        <p className="mt-4 inline-flex rounded-full bg-[#F3F4F6] px-3 py-1.5 text-[13px] font-semibold text-[#111111]">
          10 vänner = 100 kr <span className="mx-1.5 text-[#9CA3AF]">·</span> Max 990 kr
        </p>
        <ol className="mt-5 space-y-3">
          {[
            ["1", "Dela din personliga länk"],
            ["2", "Vännen skapar konto och verifierar identiteten"],
            ["3", "10 kr läggs på ditt saldo"],
          ].map(([step, label]) => (
            <li key={step} className="flex items-center gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#EFF6FF] text-[13px] font-bold text-[#2563EB]">{step}</span>
              <span className="text-[15px] font-medium text-[#111111]">{label}</span>
            </li>
          ))}
        </ol>
        <div className="mt-5 flex items-center gap-2 rounded-2xl border border-[#ECEEF1] bg-[#F3F4F6] px-3 py-3">
          <p className="min-w-0 flex-1 truncate text-[13px] text-[#374151]">{url || "Logga in för din länk"}</p>
          <button type="button" onClick={copy} disabled={!url} className="velio-tap grid size-9 shrink-0 place-items-center rounded-full bg-white text-[#111111] disabled:opacity-40">
            {copied ? <Check className="size-4 text-[#2563EB]" /> : <Copy className="size-4" />}
          </button>
        </div>
        <button type="button" onClick={copy} disabled={!url} className="velio-tap mt-3 flex h-12 w-full items-center justify-center rounded-full bg-[#111111] text-[15px] font-bold text-white disabled:opacity-40">
          {copied ? "Länken är kopierad" : "Kopiera länk"}
        </button>
        <button type="button" onClick={onClose} className="mt-2 h-10 w-full text-[14px] font-semibold text-[#6B7280]">
          Inte nu
        </button>
        <p className="mt-1 text-[12px] leading-relaxed text-[#6B7280]">{finePrint}</p>
      </div>
    </div>
  );
}

export function ReferralRewardToast({
  onBalance,
  onWithdraw,
  onDismiss,
}: {
  onBalance: () => void;
  onWithdraw: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-50 flex justify-center px-4">
      <div role="status" aria-live="polite" className="toast-in pointer-events-auto w-full max-w-sm rounded-[1.25rem] border border-[#ECEEF1] bg-white p-3.5 shadow-[0_12px_32px_rgba(17,17,17,0.12)]">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EFF6FF] text-[12px] font-extrabold text-[#2563EB]">10</span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] leading-snug font-bold text-[#111111]">Du fick 10 kr i värvningsbonus!</p>
            <p className="mt-0.5 text-[13px] text-[#6B7280]">En vän har verifierat sin identitet.</p>
          </div>
          <button type="button" aria-label="Stäng" onClick={onDismiss} className="grid size-8 place-items-center rounded-full text-[#6B7280]">
            <X className="size-4" />
          </button>
        </div>
        <div className="mt-3 grid max-w-sm grid-cols-2 gap-2">
          <button type="button" onClick={onBalance} className="velio-tap h-10 rounded-full bg-[#111111] text-[13px] font-bold text-white">
            Se saldo
          </button>
          <button type="button" onClick={onWithdraw} className="velio-tap h-10 rounded-full border border-[#ECEEF1] bg-white text-[13px] font-bold text-[#111111]">
            Ta ut pengar
          </button>
        </div>
      </div>
    </div>
  );
}

export function ReferralNoticeActions({ onBalance, onWithdraw }: { onBalance: () => void; onWithdraw: () => void }) {
  return (
    <div className="mt-3 grid max-w-sm grid-cols-2 gap-2">
      <button type="button" onClick={onBalance} className="velio-tap h-11 rounded-full bg-[#111111] text-[13px] font-bold text-white">
        Se saldo
      </button>
      <button type="button" onClick={onWithdraw} className="velio-tap h-11 rounded-full border border-[#ECEEF1] bg-white text-[13px] font-bold text-[#111111]">
        Ta ut pengar
      </button>
    </div>
  );
}

function statusLabel(status: ReferralWithdrawal["status"]) {
  if (status === "paid") return "Utbetald";
  if (status === "rejected") return "Avvisad";
  return "Väntar";
}

export function ReferralSaldo({
  summary,
  link,
  withdrawOpen,
  initialPhone = "",
  busy,
  error,
  onCopy,
  onOpenWithdraw,
  onCloseWithdraw,
  onSubmit,
}: {
  summary: ReferralSummary;
  link?: string;
  withdrawOpen: boolean;
  initialPhone?: string;
  busy?: boolean;
  error?: string;
  onCopy: (url: string) => void;
  onOpenWithdraw: () => void;
  onCloseWithdraw: () => void;
  onSubmit: (phone: string) => void;
}) {
  const url = link || (summary.code ? referralShareUrl(summary.code) : "");
  const [copied, setCopied] = useState(false);
  const [phone, setPhone] = useState(initialPhone);
  const [confirm, setConfirm] = useState(false);
  const canWithdraw = summary.balanceKr >= summary.minWithdrawalKr;
  const progress = Math.min(100, Math.round((summary.earnedKr / Math.max(1, summary.capKr)) * 100));
  const formatted = formatSwishPhone(phone);

  const copy = () => {
    if (!url) return;
    onCopy(url);
    setCopied(true);
  };

  return (
    <section className="mt-5 rounded-[1.4rem] border border-[#ECEEF1] bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[16px] font-extrabold tracking-[-0.02em] text-[#111111]">Värvning</h2>
        <span className="rounded-full bg-[#EFF6FF] px-2.5 py-1 text-[12px] font-bold text-[#2563EB]">10 kr / person</span>
      </div>
      <p className="mt-3 text-[13px] font-medium text-[#6B7280]">Tillgängligt</p>
      <p className="mt-1 font-sans text-[2.6rem] leading-none font-extrabold tracking-[-0.04em] text-[#111111] tabular-nums">
        {summary.balanceKr.toLocaleString("sv-SE")} <span className="text-[1.35rem] font-bold text-[#6B7280]">kr</span>
      </p>
      {summary.reservedKr > 0 ? <p className="mt-2 text-[13px] font-medium text-[#6B7280]">{krLabel(summary.reservedKr)} reserverat för Swish</p> : null}
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[#F3F4F6]">
        <div className="h-full rounded-full bg-[#2563EB]" style={{ width: `${progress}%` }} />
      </div>
      <p className="mt-2 text-[13px] text-[#6B7280]">
        {krLabel(summary.earnedKr)} av {krLabel(summary.capKr)}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <span className="rounded-full bg-[#F3F4F6] px-3 py-1.5 text-[13px] font-semibold text-[#111111]">{summary.paidCount} verifierade</span>
        <span className="rounded-full bg-[#F3F4F6] px-3 py-1.5 text-[13px] font-semibold text-[#111111]">{summary.pendingCount} väntar</span>
      </div>

      <div className="mt-4 flex items-center gap-2 rounded-2xl bg-[#F3F4F6] px-3 py-3">
        <p className="min-w-0 flex-1 truncate text-[13px] text-[#374151]">{url || "Din länk hämtas…"}</p>
        <button type="button" onClick={copy} disabled={!url} className="velio-tap h-9 shrink-0 rounded-full bg-white px-3 text-[13px] font-bold text-[#111111] disabled:opacity-40">
          {copied ? "Kopierad" : "Kopiera"}
        </button>
      </div>

      {withdrawOpen ? (
        <div className="mt-4">
          {confirm && formatted ? (
            <>
              <p className="text-[15px] font-bold text-[#111111]">Bekräfta uttag</p>
              <p className="mt-1 text-[14px] leading-relaxed text-[#6B7280]">
                {krLabel(summary.balanceKr)} betalas till {formatted}. Beloppet reserveras direkt så det inte kan tas ut två gånger. VELIO skickar Swish och uppdaterar statusen här.
              </p>
              {error ? <p className="mt-2 text-[13px] font-medium text-red-800">{error}</p> : null}
              <button type="button" disabled={busy} onClick={() => onSubmit(phone)} className="velio-tap mt-3 h-12 w-full rounded-full bg-[#111111] text-[15px] font-bold text-white disabled:opacity-40">
                {busy ? "Skickar…" : "Bekräfta uttag"}
              </button>
              <button type="button" onClick={() => setConfirm(false)} className="mt-2 h-10 w-full text-[14px] font-semibold text-[#6B7280]">
                Ändra nummer
              </button>
            </>
          ) : (
            <>
              <label className="block text-[14px] font-semibold text-[#111111]">
                Swish-nummer
                <input
                  value={phone}
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="070 123 45 67"
                  aria-label="Swish-nummer"
                  onChange={(event) => setPhone(event.target.value)}
                  className="mt-1.5 h-14 w-full rounded-2xl border border-[#ECEEF1] bg-white px-4 text-[16px] font-medium outline-none focus:border-[#111111]"
                />
              </label>
              <p className="mt-2 text-[13px] leading-relaxed text-[#6B7280]">Hela saldot, {krLabel(summary.balanceKr)}, betalas till det här numret.</p>
              {error ? <p className="mt-2 text-[13px] font-medium text-red-800">{error}</p> : null}
              <button
                type="button"
                disabled={!canWithdraw || !normalizeSwishPhone(phone)}
                onClick={() => setConfirm(true)}
                className="velio-tap mt-3 h-12 w-full rounded-full bg-[#111111] text-[15px] font-bold text-white disabled:opacity-40"
              >
                Ta ut pengar
              </button>
              <button type="button" onClick={onCloseWithdraw} className="mt-2 h-10 w-full text-[14px] font-semibold text-[#6B7280]">
                Avbryt
              </button>
            </>
          )}
        </div>
      ) : (
        <button
          type="button"
          disabled={!canWithdraw}
          onClick={onOpenWithdraw}
          className="velio-tap mt-4 flex h-12 w-full items-center justify-center rounded-full bg-[#111111] text-[15px] font-bold text-white disabled:opacity-40"
        >
          {canWithdraw ? "Ta ut pengar" : `Minst ${krLabel(summary.minWithdrawalKr)} för uttag`}
        </button>
      )}

      {summary.withdrawals.length ? (
        <ul className="mt-4 divide-y divide-[#ECEEF1] border-t border-[#ECEEF1]">
          {summary.withdrawals.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-3">
              <div>
                <p className="text-[14px] font-semibold text-[#111111]">{krLabel(item.amountKr)} · {item.swishPhone}</p>
                <p className="text-[12px] text-[#6B7280]">Swish</p>
              </div>
              <span className={cn("rounded-full px-2.5 py-1 text-[12px] font-bold", item.status === "paid" ? "bg-[#EFF6FF] text-[#2563EB]" : item.status === "rejected" ? "bg-[#F3F4F6] text-[#6B7280]" : "bg-[#F3F4F6] text-[#111111]")}>
                {statusLabel(item.status)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-[12px] leading-relaxed text-[#6B7280]">{finePrint}</p>
    </section>
  );
}
