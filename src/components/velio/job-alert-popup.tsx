"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Bell, Clock, MapPin } from "lucide-react";
import { ownBusiness, useVelio, type ChatMsg, type PostedJob } from "@/lib/velio/store";
import { serviceById } from "@/lib/velio/data";
import { jobPriceCard } from "@/lib/velio/price";
import { parseBookingMessage } from "@/lib/velio/booking-message";
import { isDirectBookingKey } from "@/lib/velio/threads";
import { helperAge, youthJobBlockReason } from "@/lib/velio/youth";
import {
  JOB_ALERT_OFF_NOTICE,
  JOB_ALERT_OPTIONS,
  OPEN_JOB_ALERT_SETTINGS,
  OPEN_JOB_FROM_ALERT,
  PENDING_JOB_FROM_ALERT,
  dismissJobAlert,
  pickJobAlert,
  readDismissedJobAlerts,
  readJobAlertPref,
  subscribeJobAlerts,
  writeJobAlertPref,
  type HelperAlertContext,
  type JobAlertCandidate,
  type JobAlertPref,
} from "@/lib/velio/job-alert-prefs";

function useAlertStorage(accountId: string | null) {
  const version = useSyncExternalStore(
    subscribeJobAlerts,
    () => `${readJobAlertPref(accountId)}|${readDismissedJobAlerts(accountId).join(",")}`,
    () => "my_trade|",
  );
  return version;
}

function isBookingText(text: string | undefined) {
  return Boolean(text && /skulle vilja boka/i.test(text));
}

function directCandidates(
  chats: Record<string, ChatMsg[]>,
  peers: Record<string, { name?: string }>,
  accountId: string,
): JobAlertCandidate[] {
  const out: JobAlertCandidate[] = [];
  for (const [peerId, messages] of Object.entries(chats)) {
    if (!peerId || peerId === accountId) continue;
    const list = messages ?? [];
    for (let i = 0; i < list.length; i += 1) {
      const message = list[i];
      if (!message || message.from !== "them" || message.deleted || message.unsent) continue;
      const directKey = isDirectBookingKey(message.job);
      if (!directKey && !isBookingText(message.text)) continue;
      const later = list.slice(i + 1);
      const answered = later.some((item) => item.from === "me");
      const closed = later.some((item) => item.card?.kind === "cancelled" || item.card?.kind === "paid");
      if (answered || closed) continue;
      const parsed = parseBookingMessage(message.text);
      const serviceLine = /boka(?: dig)?(?: för)? ([^.\n]+)\./i.exec(message.text ?? "")?.[1]?.trim();
      const id = message.job && directKey ? message.job : `direct:${peerId}:${message.id}`;
      out.push({
        id,
        kind: "direct",
        peerId,
        ownerId: peerId,
        title: serviceLine || "Direktförfrågan",
        category: serviceLine || "Direktförfrågan",
        place: parsed.place || "",
        when: parsed.when || "",
        priceLabel: "",
        at: message.sentAt ?? i,
      });
      void peers;
    }
  }
  return out;
}

function openCandidates(posted: PostedJob[], youth: boolean, youthInput: { dob?: string | null; ageBand?: "adult" | "youth_16_17" | "minor_13_15" | "under_13" | null }): JobAlertCandidate[] {
  return posted.map((job) => {
    const blocked =
      youth &&
      youthJobBlockReason({
        serviceId: job.serviceId,
        subcategoryId: job.subcategoryId,
        when: job.when,
        estHours: job.estHours,
      });
    const category = serviceById(job.serviceId)?.name ?? "Uppdrag";
    return {
      id: job.id,
      kind: "open" as const,
      serviceId: job.serviceId,
      ownerId: job.ownerId,
      status: blocked ? "blocked" : job.status || "open",
      title: job.title || job.text || category,
      category,
      place: job.address,
      when: job.when,
      priceLabel: jobPriceCard(job),
      at: job.updatedAt ?? 0,
    };
  });
  void youthInput;
}

export function JobAlertHost() {
  const loggedIn = useVelio((state) => state.loggedIn);
  const accountId = useVelio((state) => state.accountId);
  const directory = useVelio((state) => state.directory);
  const listing = useVelio((state) => state.listing);
  const posted = useVelio((state) => state.posted);
  const chats = useVelio((state) => state.chats);
  const peers = useVelio((state) => state.peers);
  const blockedIds = useVelio((state) => state.blockedIds);
  const jobOffers = useVelio((state) => state.jobOffers);
  const helperDob = useVelio((state) => state.helperDob);
  const ageBand = useVelio((state) => state.ageBand);
  const sheet = useVelio((state) => state.sheet);
  const loginOpen = useVelio((state) => state.loginOpen);
  const checkoutOpen = useVelio((state) => state.checkoutOpen);

  const own = ownBusiness({ accountId, directory, loggedIn });
  const hasHelperAccount = Boolean(loggedIn && accountId && (own || listing));
  useAlertStorage(accountId);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 1200);
    const open = () => setSettingsOpen(true);
    window.addEventListener(OPEN_JOB_ALERT_SETTINGS, open);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(OPEN_JOB_ALERT_SETTINGS, open);
    };
  }, []);

  const pref = readJobAlertPref(accountId);
  const dismissed = readDismissedJobAlerts(accountId);

  const helper: HelperAlertContext = useMemo(() => {
    const tradeIds = own?.serviceIds?.length
      ? own.serviceIds
      : listing?.serviceIds?.length
        ? listing.serviceIds
        : own?.serviceId
          ? [own.serviceId]
          : listing?.serviceId
            ? [listing.serviceId]
            : [];
    return {
      loggedIn,
      hasHelperAccount,
      accountId,
      tradeIds,
      blockedIds,
      offeredJobIds: jobOffers.filter((offer) => offer.ownerId === accountId).map((offer) => offer.jobId),
    };
  }, [own, listing, loggedIn, hasHelperAccount, accountId, blockedIds, jobOffers]);

  const picked = useMemo(() => {
    if (!ready || !hasHelperAccount || !accountId) return null;
    const youth = helperAge({ dob: helperDob, ageBand }) === "youth";
    const jobs = [
      ...directCandidates(chats, peers, accountId),
      ...openCandidates(posted, youth, { dob: helperDob, ageBand }),
    ];
    return pickJobAlert(jobs, helper, pref, dismissed);
  }, [ready, hasHelperAccount, accountId, chats, peers, posted, helper, pref, dismissed, helperDob, ageBand]);

  const blockedOverlay = Boolean(sheet) || Boolean(loginOpen) || checkoutOpen;
  const showPopup = Boolean(picked) && !settingsOpen && !blockedOverlay && hasHelperAccount;

  const answer = (accepted: boolean) => {
    if (!picked || !accountId) return;
    dismissJobAlert(accountId, picked.job.id);
    if (!accepted) return;
    const state = useVelio.getState();
    state.setAccountMode("business");
    if (picked.job.kind === "direct" && picked.job.peerId) {
      state.openThread(picked.job.peerId);
      return;
    }
    state.go("home");
    try {
      window.sessionStorage.setItem(PENDING_JOB_FROM_ALERT, picked.job.id);
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new CustomEvent(OPEN_JOB_FROM_ALERT, { detail: picked.job.id }));
  };

  return (
    <>
      {showPopup && picked ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[60] flex justify-center px-3 pb-[calc(5.6rem+env(safe-area-inset-bottom))]">
          <section
            role="dialog"
            aria-labelledby="velio-job-alert-title"
            className="pointer-events-auto w-full max-w-[26rem] rounded-[1.5rem] bg-white p-4 shadow-[0_16px_48px_rgba(17,17,17,0.18)] ring-1 ring-black/5"
          >
            <span
              className={
                picked.match === "direct"
                  ? "inline-flex rounded-full bg-[#111111] px-2.5 py-1 text-[0.75rem] font-bold tracking-wide text-white"
                  : "inline-flex rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[0.75rem] font-bold tracking-wide text-[#111111]"
              }
            >
              {picked.match === "direct"
                ? "Direktförfrågan"
                : picked.match === "similar"
                  ? "Liknande uppdrag nära dig"
                  : "Nytt uppdrag i ditt yrke"}
            </span>
            <h2 id="velio-job-alert-title" className="mt-2 text-[1.25rem] leading-tight font-extrabold tracking-[-0.02em] text-[#111111]">
              {picked.job.title || picked.job.category || "Uppdrag"}
            </h2>
            {picked.job.category && picked.job.category !== picked.job.title ? (
              <p className="mt-0.5 text-[0.9rem] font-semibold text-[#4B5563]">{picked.job.category}</p>
            ) : null}
            <div className="mt-2 space-y-1 text-[0.95rem] text-[#4B5563]">
              {picked.job.place ? (
                <p className="flex items-center gap-1.5">
                  <MapPin className="size-4 shrink-0 text-[#111111]" />
                  <span className="truncate">{picked.job.place}</span>
                </p>
              ) : null}
              {picked.job.when ? (
                <p className="flex items-center gap-1.5">
                  <Clock className="size-4 shrink-0 text-[#111111]" />
                  <span>{picked.job.when}</span>
                </p>
              ) : null}
            </div>
            {picked.job.priceLabel ? (
              <p className="mt-2 text-[1.35rem] leading-none font-extrabold text-[#111111]">{picked.job.priceLabel}</p>
            ) : null}
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => answer(false)}
                className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[1.05rem] font-bold text-[#111111]"
              >
                Nej
              </button>
              <button
                type="button"
                onClick={() => answer(true)}
                className="velio-tap h-12 rounded-full bg-[#111111] text-[1.05rem] font-bold text-white"
              >
                Ja
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="mt-3 w-full text-center text-[0.9rem] font-semibold text-[#4B5563] underline-offset-2 hover:underline"
            >
              Ändra notisinställningar
            </button>
          </section>
        </div>
      ) : null}
      {settingsOpen && hasHelperAccount ? (
        <JobAlertSettings accountId={accountId} pref={pref} onClose={() => setSettingsOpen(false)} />
      ) : null}
    </>
  );
}

function JobAlertSettings({
  accountId,
  pref,
  onClose,
}: {
  accountId: string | null;
  pref: JobAlertPref;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<JobAlertPref>(pref);
  return (
    <div className="absolute inset-0 z-[70] flex items-end justify-center bg-black/35 px-0 sm:items-center sm:px-4">
      <section
        role="dialog"
        aria-labelledby="velio-job-alert-settings-title"
        className="max-h-[88%] w-full max-w-[28rem] overflow-y-auto rounded-t-[1.6rem] bg-white px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-[1.6rem]"
      >
        <div className="flex items-center gap-2">
          <Bell className="size-5 text-[#111111]" />
          <h2 id="velio-job-alert-settings-title" className="flex-1 text-[1.25rem] font-extrabold tracking-[-0.02em] text-[#111111]">
            Notisinställningar
          </h2>
        </div>
        <p className="mt-1 text-[0.95rem] leading-snug text-[#4B5563]">Välj vilka uppdrag du vill få notis om i appen.</p>
        <div className="mt-3 space-y-2" role="radiogroup" aria-label="Notisinställningar">
          {JOB_ALERT_OPTIONS.map((option) => {
            const active = choice === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setChoice(option.id)}
                className={
                  active
                    ? "flex w-full items-start gap-3 rounded-[1.1rem] border-2 border-[#111111] bg-white px-3.5 py-3 text-left"
                    : "flex w-full items-start gap-3 rounded-[1.1rem] border border-[#E5E7EB] bg-white px-3.5 py-3 text-left"
                }
              >
                <span
                  className={
                    active
                      ? "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 border-[#111111]"
                      : "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 border-[#D1D5DB]"
                  }
                >
                  {active ? <span className="size-2.5 rounded-full bg-[#111111]" /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[1rem] font-bold text-[#111111]">{option.title}</span>
                  <span className="mt-0.5 block text-[0.9rem] leading-snug text-[#4B5563]">{option.text}</span>
                </span>
              </button>
            );
          })}
        </div>
        {choice === "off" ? (
          <p className="mt-3 rounded-[1rem] bg-[#F3F4F6] px-3.5 py-3 text-[0.9rem] leading-snug text-[#111111]">{JOB_ALERT_OFF_NOTICE}</p>
        ) : null}
        <button
          type="button"
          onClick={() => {
            writeJobAlertPref(accountId, choice);
            onClose();
          }}
          className="velio-tap mt-4 h-12 w-full rounded-full bg-[#111111] text-[1.05rem] font-bold text-white"
        >
          Spara
        </button>
        <button type="button" onClick={onClose} className="mt-2 h-11 w-full text-[0.95rem] font-semibold text-[#4B5563]">
          Stäng
        </button>
      </section>
    </div>
  );
}
