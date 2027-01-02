"use client";

import { FSkattBadge } from "@/components/velio/fskatt";
import { useOfferPayoutReady } from "@/lib/velio/payout-ready";
import { PayoutSetupNotice } from "@/components/velio/payout-setup-notice";

import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { isCloudActive } from "@/lib/firebase/session";
import { Calendar, Car, Check, CreditCard, MapPin } from "lucide-react";
import { quoteBreakdown, sek } from "@/lib/stripe/config";
import { distanceLabel, etaPhrase } from "@/lib/velio/route-eta";
import { proposedWhenLabel } from "@/lib/velio/chat-codec";
import { overBudget } from "@/lib/velio/price";
import { firstNameOf } from "@/lib/velio/identity";
import { useVelio, type ChatCard } from "@/lib/velio/store";
import { cn } from "@/lib/cn";

const EnrouteMap = dynamic(() => import("@/components/velio/enroute-map").then((mod) => mod.EnrouteMap), {
  ssr: false,
  loading: () => <div className="mt-2 h-28 rounded-xl bg-[#F3F4F6]" />,
});

type Tone = "ok" | "pending" | "muted";

/** Shared compact shell for every in-chat card. */
export function CardShell({
  icon,
  title,
  subtitle,
  badge,
  tone,
  mine,
  time,
  children,
}: {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  badge?: string;
  tone: Tone;
  mine?: boolean;
  time?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("w-full max-w-[300px]", mine && "ml-auto")}>
      <div className="overflow-hidden rounded-2xl border border-[#ECEEF1] bg-white shadow-sm">
        <div className={cn("flex items-center gap-2 px-3.5 py-2", tone === "ok" ? "bg-ok-soft" : "bg-[#F8F9FA]")}>
          <span className={cn("grid size-6 shrink-0 place-items-center rounded-full", tone === "ok" ? "bg-ok text-white" : "bg-[#111111] text-white")}>{icon}</span>
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-[1rem] leading-tight font-semibold", tone === "ok" ? "text-ok" : "text-[#0B0B0C]")}>{title}</span>
            {subtitle ? <span className="block truncate text-[0.8125rem] leading-tight text-[#5B6168]">{subtitle}</span> : null}
          </span>
          {badge ? (
            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[0.8125rem] font-semibold", tone === "ok" ? "bg-white text-ok" : tone === "pending" ? "bg-[#111111] text-white" : "bg-[#ECEEF1] text-[#5B6168]")}>
              {badge}
            </span>
          ) : null}
        </div>
        {children ? <div className="px-3.5 pt-2 pb-3">{children}</div> : null}
      </div>
      {time ? <p className={cn("mt-0.5 px-1 text-[0.8125rem] text-[#5B6168]", mine ? "text-right" : "text-left")}>{time}</p> : null}
    </div>
  );
}

export function ChatMeta({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-[0.8125rem] text-[#5B6168]">
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{children}</span>
    </p>
  );
}

export function CardActions({ secondary, primary }: { secondary: { label: string; onClick: () => void }; primary: { label: string; onClick: () => void } }) {
  return (
    <div className="mt-2.5 grid grid-cols-2 gap-2">
      <button type="button" onClick={secondary.onClick} className="rounded-xl border border-[#ECEEF1] bg-white py-2.5 text-[1rem] font-semibold text-[#0B0B0C] active:bg-[#F3F4F6]">
        {secondary.label}
      </button>
      <button type="button" onClick={primary.onClick} className="rounded-xl bg-[#111111] py-2.5 text-[1rem] font-semibold text-white active:opacity-90">
        {primary.label}
      </button>
    </div>
  );
}


export function TimeConfirmationCard({
  card,
  mine,
  time,
  onAccept,
  onPropose,
  fallbackWhen,
}: {
  card: Extract<ChatCard, { kind: "time_confirmation" }>;
  mine: boolean;
  time?: string;
  onAccept?: () => void;
  onPropose?: () => void;
  /** Linked job/booking time, used when an older card was saved without its date and time. */
  fallbackWhen?: string;
}) {
  const confirmed = card.status === "confirmed";
  const when = proposedWhenLabel(card, fallbackWhen);
  return (
    <CardShell
      icon={confirmed ? <Check className="size-3.5" strokeWidth={3} /> : <Calendar className="size-3.5" />}
      title={confirmed ? "Tid bekräftad" : "Föreslagen tid"}
      subtitle={card.service}
      badge={confirmed ? "Bekräftad" : "Väntar"}
      tone={confirmed ? "ok" : "pending"}
      mine={mine}
      time={time}
    >
      <div className="space-y-1">
        {when ? <p className="text-[1.25rem] leading-tight font-bold tracking-tight text-[#111111]">{when}</p> : null}
        {card.place ? <ChatMeta icon={<MapPin className="size-3.5" />}>{card.place}</ChatMeta> : null}
      </div>
      {!mine && !confirmed && !card.legacy && onAccept && onPropose ? (
        <CardActions secondary={{ label: "Ny tid", onClick: onPropose }} primary={{ label: "Godkänn", onClick: onAccept }} />
      ) : null}
    </CardShell>
  );
}


/** Mint-green paid confirmation. Visual only: amounts are the same totals the card already showed. */
export function PaidConfirmationCard({
  amountLabel,
  mine,
  time,
}: {
  amountLabel: string;
  mine?: boolean;
  time?: string;
}) {
  return (
    <div className={cn("w-full max-w-[300px]", mine && "ml-auto")}>
      <div className="overflow-hidden rounded-2xl border border-ok-line bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-ok-line bg-ok-soft px-3.5 py-2.5">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ok text-white">
            <Check className="size-3.5" strokeWidth={3} />
          </span>
          <span className="min-w-0 flex-1 text-[1rem] leading-tight font-bold text-ok">Betald i VELIO</span>
        </div>
        <div className="bg-white px-3.5 pt-3 pb-3.5">
          <p className="flex justify-between gap-2 text-[1rem] font-bold text-[#0B0B0C]">
            <span>Totalt</span>
            <span className="tabular-nums">{amountLabel}</span>
          </p>
          <p className="mt-1.5 text-[0.8125rem] leading-snug text-[#5B6168]">Pengarna är säkrade i VELIO</p>
        </div>
      </div>
      {time ? <p className={cn("mt-0.5 px-1 text-[0.8125rem] text-[#5B6168]", mine ? "text-right" : "text-left")}>{time}</p> : null}
    </div>
  );
}

export function FinalPriceMessage({
  card,
  mine,
  time,
  onPay,
  payPending,
  peerId,
}: {
  card: Extract<ChatCard, { kind: "final_price" }>;
  mine: boolean;
  time?: string;
  onPay?: () => void;
  /** Customer side: the helper cannot receive payouts yet, so paying waits. */
  payPending?: boolean;
  /** The other person in the chat: used to check whether that helper can receive payouts yet. */
  peerId?: string;
}) {
  const parts = quoteBreakdown(card.amount);
  const paid = card.status === "paid";
  const posted = useVelio((state) => state.posted);
  const directory = useVelio((state) => state.directory);
  const peers = useVelio((state) => state.peers);
  const accountId = useVelio((state) => state.accountId);
  const budgetJob = posted.find((job) => (!accountId || job.ownerId === accountId) && overBudget(card.amount, job));
  const jobOffers = useVelio((state) => state.jobOffers);
  const payableOffer = !mine && peerId && accountId
    ? jobOffers.find((item) => item.ownerId === peerId && item.jobOwnerId === accountId && item.status !== "declined" && item.status !== "withdrawn")
    : undefined;
  const readiness = useOfferPayoutReady(payPending === undefined ? payableOffer?.id : undefined);
  const pending = payPending ?? readiness === false;
  if (paid) {
    return <PaidConfirmationCard amountLabel={sek(parts.total)} mine={mine} time={time} />;
  }
  return (
    <CardShell
      icon={<CreditCard className="size-3.5" />}
      title="Slutpris"
      subtitle={card.service}
      badge={mine ? "Väntar" : "Att betala"}
      tone="pending"
      mine={mine}
      time={time}
    >
      <div className="text-[0.8125rem]">
        {card.hours && card.rate ? (
          <p className="flex justify-between gap-2 py-1 text-[#5B6168]"><span>{String(card.hours).replace(".", ",")} tim × {sek(card.rate).replace(/ kr$/, "")} kr/tim</span><span className="text-[#0B0B0C]">{sek(parts.work)}</span></p>
        ) : (
          <p className="flex justify-between gap-2 py-1 text-[#5B6168]"><span>Jobbpris</span><span className="text-[#0B0B0C]">{sek(parts.work)}</span></p>
        )}
        <p className="flex justify-between gap-2 py-1 text-[#5B6168]"><span>Serviceavgift</span><span className="text-[#0B0B0C]">{sek(parts.fee)}</span></p>
        {!mine && peerId && directory.find((person) => person.id === peerId)?.hasFSkatt ? (
          <p className="mt-1"><FSkattBadge show compact /></p>
        ) : null}
        <p className="mt-1 flex justify-between gap-2 border-t border-[#ECEEF1] pt-1.5 text-[1rem] font-bold text-[#0B0B0C]"><span>Totalt</span><span>{sek(parts.total)}</span></p>
        {budgetJob ? <p className="mt-1 text-[0.8125rem] font-medium text-[#B45309]">Över kundens budget</p> : null}
      </div>
      {card.when || card.place ? (
        <div className="mt-1.5">
          <ChatMeta icon={<Calendar className="size-3.5" />}>{[card.when, card.place].filter(Boolean).join(" · ")}</ChatMeta>
        </div>
      ) : null}
      {!paid && !mine && onPay && pending ? (
        <PayoutSetupNotice compact workerId={peerId || payableOffer?.ownerId} helperName={peerId ? directory.find((person) => person.id === peerId)?.name : undefined} />
      ) : null}
      {!paid && !mine && onPay ? (
        <button type="button" disabled={pending} onClick={onPay} className="mt-2.5 h-14 w-full rounded-full bg-brown px-3 text-[1.0625rem] font-semibold text-paper disabled:opacity-50">
          {["Betala", firstNameOf(directory.find((person) => person.id === peerId)?.name || (peerId ? peers[peerId]?.name : ""))].filter(Boolean).join(" ")}
        </button>
      ) : null}
    </CardShell>
  );
}

export function BookingChangeCard({
  card,
  mine,
  time,
  onAccept,
  onDecline,
}: {
  card: Extract<ChatCard, { kind: "booking_change" }>;
  mine: boolean;
  time?: string;
  onAccept?: () => void;
  onDecline?: () => void;
}) {
  const pending = card.status === "pending";
  const accepted = card.status === "accepted";
  const label = accepted ? "Godkänd" : card.status === "declined" ? "Avböjd" : mine ? "Väntar på svar" : "Väntar";
  return (
    <CardShell
      icon={accepted ? <Check className="size-3.5" strokeWidth={3} /> : <Calendar className="size-3.5" />}
      title={accepted ? "Ny tid godkänd" : "Ändrad bokning"}
      subtitle={card.service}
      badge={label}
      tone={accepted ? "ok" : pending ? "pending" : "muted"}
      mine={mine}
      time={time}
    >
      <div className="space-y-1">
        <p className="text-[1rem] font-semibold text-[#0B0B0C]">{[card.date, card.time].filter(Boolean).join(", ")}</p>
        {card.place ? <ChatMeta icon={<MapPin className="size-3.5" />}>{card.place}</ChatMeta> : null}
        {card.description ? <p className="text-[0.8125rem] leading-snug text-[#5B6168]">{card.description}</p> : null}
      </div>
      {!mine && pending && onAccept && onDecline ? (
        <CardActions secondary={{ label: "Avböj", onClick: onDecline }} primary={{ label: "Godkänn", onClick: onAccept }} />
      ) : null}
    </CardShell>
  );
}

type LivePoint = { lat: number; lng: number; jobLat?: number; jobLng?: number };

/** Live worker GPS from jobs/{id}/private/liveLocation. Chat cards never carry coordinates. */
function useLiveLocation(peerId: string | undefined, active: boolean) {
  const [live, setLive] = useState<LivePoint | null>(null);
  useEffect(() => {
    if (!peerId || !active || !isCloudActive()) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void import("@/lib/firebase/cloud").then(({ chatForPeer, watchJobLiveLocation }) => {
      const jobId = chatForPeer(peerId)?.jobId;
      if (cancelled || !jobId) return;
      stop = watchJobLiveLocation(jobId, (value) => setLive(value));
    });
    return () => {
      cancelled = true;
      stop?.();
      setLive(null);
    };
  }, [peerId, active]);
  return live;
}

export function OnTheWayCard({
  card,
  time,
  peerId,
}: {
  card: Extract<ChatCard, { kind: "on_the_way" }>;
  time?: string;
  peerId?: string;
}) {
  const arrived = card.status === "arrived";
  const phrase = etaPhrase(card);
  const ownPoint = card.lat != null && card.lng != null && card.jobLat != null && card.jobLng != null;
  const live = useLiveLocation(peerId, !arrived && !card.approximate && !ownPoint);
  const worker = ownPoint ? { lat: card.lat!, lng: card.lng! } : live ? { lat: live.lat, lng: live.lng } : null;
  const job = ownPoint ? { lat: card.jobLat!, lng: card.jobLng! } : live?.jobLat != null && live.jobLng != null ? { lat: live.jobLat, lng: live.jobLng } : null;
  const showMap = !arrived && !card.approximate && worker != null && job != null;
  const distance = distanceLabel(card.distanceM);
  return (
    <CardShell
      icon={arrived ? <Check className="size-3.5" strokeWidth={3} /> : <Car className="size-3.5" />}
      title={arrived ? "Framme" : "På väg"}
      subtitle={arrived ? "Hjälparen är framme" : undefined}
      badge={card.approximate && !arrived ? "Ungefär" : undefined}
      tone={arrived ? "ok" : "pending"}
      time={time}
    >
      {(!arrived && phrase) || (distance && !arrived) || card.place ? (
        <div className="space-y-0.5">
          {!arrived && phrase ? <p className="text-[1.25rem] leading-tight font-bold tracking-tight text-[#111111]">{phrase}</p> : null}
          {distance && !arrived ? <p className="text-[0.8125rem] font-medium text-[#0B0B0C]">{distance}</p> : null}
          {card.place ? <ChatMeta icon={<MapPin className="size-3.5" />}>{card.place}</ChatMeta> : null}
        </div>
      ) : null}
      {showMap && worker && job ? <EnrouteMap worker={worker} job={job} /> : null}
    </CardShell>
  );
}
