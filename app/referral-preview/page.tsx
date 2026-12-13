"use client";

import { Bell, Home, MessageCircle, User, Wallet } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ReferralCampaignSheet, ReferralNoticeActions, ReferralRewardToast, ReferralSaldo } from "@/components/velio/referral-ui";
import { emptyReferral, type ReferralSummary } from "@/lib/velio/referral";

const sample: ReferralSummary = {
  ...emptyReferral("k7m2q9xa"),
  balanceKr: 80,
  earnedKr: 130,
  paidCount: 13,
  pendingCount: 2,
  withdrawnKr: 50,
  remainingCapKr: 860,
  withdrawals: [
    { id: "wd1", amountKr: 50, swishPhone: "070 123 45 67", status: "paid", createdAt: "2026-12-18T10:00:00.000Z" },
  ],
};

function Shell({ children, saldo = false, unread = false }: { children: React.ReactNode; saldo?: boolean; unread?: boolean }) {
  const tabs = [
    { label: "Hem", icon: Home, on: !saldo },
    { label: "Saldo", icon: Wallet, on: saldo },
    { label: "Meddelanden", icon: MessageCircle, on: false },
    { label: "Profil", icon: User, on: false },
  ];
  return (
    <div className="min-h-dvh bg-[#F3F4F6] md:p-4">
      <div className="relative mx-auto flex min-h-dvh w-full flex-col overflow-hidden bg-white md:min-h-[calc(100dvh-2rem)] md:max-w-[420px] md:rounded-[2rem] md:shadow-2xl lg:max-w-5xl">
        <div className="px-4 pt-3 pb-1">
          <p className="text-[11px] font-medium text-[#6B7280]">Hem · Södermalm</p>
          <div className="mt-1 grid grid-cols-[2.25rem_1fr_2.25rem] items-center">
            <span />
            <p className="text-center font-serif text-[1.7rem] leading-none font-medium tracking-[0.28em]">VELIO</p>
            <span className="relative grid size-10 place-items-center justify-self-end">
              <Bell className="size-[1.15rem]" strokeWidth={1.8} />
              {unread ? <span className="absolute top-1 right-1 size-1.5 rounded-full bg-[#2563EB]" /> : null}
            </span>
          </div>
        </div>
        <div className="min-h-0 flex-1">{children}</div>
        <nav className="mx-4 mb-3 flex items-stretch justify-around rounded-[1.6rem] border border-[#ECEEF1] bg-white px-1 py-1 shadow-[0_8px_28px_rgba(17,17,17,0.08)]">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <span key={tab.label} className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] ${tab.on ? "font-bold text-[#111111]" : "font-medium text-[#4B5563]"}`}>
                <Icon className="size-6" strokeWidth={tab.on ? 2.2 : 1.8} />
                {tab.label}
              </span>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

function PopupView() {
  return (
    <Shell>
      <div className="px-5 pt-6">
        <p className="text-[13px] font-semibold text-[#6B7280]">God kväll</p>
        <h1 className="mt-1 text-[1.7rem] font-extrabold tracking-[-0.03em]">Vad behöver du hjälp med?</h1>
        <div className="mt-5 grid grid-cols-2 gap-3">
          {["Städning", "El", "Trädgård", "Flytt"].map((label) => (
            <div key={label} className="h-24 rounded-[1.2rem] bg-[#F3F4F6]" />
          ))}
        </div>
      </div>
      <ReferralCampaignSheet code="k7m2q9xa" link="https://velio.nu/?ref=k7m2q9xa" onClose={() => undefined} onCopy={() => undefined} />
    </Shell>
  );
}

function NoticeView() {
  return (
    <Shell unread>
      <div className="px-4 pt-44 pb-8">
        <h1 className="text-center text-[1.35rem] font-extrabold tracking-[-0.03em]">Notiser</h1>
        <article className="mt-4 rounded-[1.35rem] border border-[#ECEEF1] bg-white px-4 py-3.5">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-[#F3F4F6] text-[12px] font-extrabold text-[#2563EB]">10</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-semibold leading-snug">Du fick 10 kr i värvningsbonus!</h2>
                <span className="mt-1 size-2 shrink-0 rounded-full bg-[#2563EB]" aria-label="Oläst" />
              </div>
              <p className="mt-1 text-sm leading-relaxed text-[#6B7280]">En vän har verifierat sin identitet. Bonusen ligger på ditt saldo.</p>
              <p className="mt-1.5 text-xs text-[#6B7280]">13 dec, 18:04</p>
              <ReferralNoticeActions onBalance={() => undefined} onWithdraw={() => undefined} />
            </div>
          </div>
        </article>
      </div>
      <ReferralRewardToast onBalance={() => undefined} onWithdraw={() => undefined} onDismiss={() => undefined} />
    </Shell>
  );
}

function SaldoView() {
  return (
    <Shell saldo>
      <div className="px-5 pt-4 pb-8">
        <h2 className="text-xl font-extrabold tracking-[-0.03em]">Saldo</h2>
        <p className="mt-4 text-sm text-[#6B7280]">Tillgängligt att ta ut</p>
        <p className="text-5xl leading-none font-extrabold tracking-[-0.04em]">1 860 kr</p>
        <div className="mt-4 rounded-[1.3rem] border border-[#ECEEF1] bg-white p-4">
          <p className="font-semibold">640 kr väntar</p>
          <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">Ett avslutat jobb ligger som väntande i tre timmar. Sedan kan du ta ut det.</p>
        </div>
        <button type="button" className="mt-4 flex h-14 w-full items-center justify-center rounded-full bg-[#111111] text-base font-semibold text-white">
          Ta ut pengar
        </button>
        <ReferralSaldo
          summary={sample}
          link="https://velio.nu/?ref=k7m2q9xa"
          withdrawOpen
          initialPhone="070 123 45 67"
          onCopy={() => undefined}
          onOpenWithdraw={() => undefined}
          onCloseWithdraw={() => undefined}
          onSubmit={() => undefined}
        />
      </div>
    </Shell>
  );
}

function Preview() {
  const view = useSearchParams().get("view");
  if (view === "notice") return <NoticeView />;
  if (view === "saldo") return <SaldoView />;
  return <PopupView />;
}

export default function ReferralPreviewPage() {
  return (
    <Suspense fallback={<div className="grid min-h-dvh place-items-center font-serif text-2xl tracking-[0.28em]">VELIO</div>}>
      <Preview />
    </Suspense>
  );
}
