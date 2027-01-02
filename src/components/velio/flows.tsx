import { sellerFilterOptions, useSellerFilterMenu } from "@/lib/velio/seller-filter-menu";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { DEMO_TIP_PICKERS } from "@/lib/velio/flags";
import { FileText, Star, Bell, Heart, BadgeCheck, Shield, Calendar, MessageCircle, Clock, ChevronDown, ChevronRight, MapPin, Camera, Wrench, Navigation, ClipboardCheck, Car, Check, Coins, CreditCard, Send, Briefcase, Pencil, Ban, ClipboardList, Headphones, Loader2, X, ShieldCheck, Receipt, UserX, type LucideIcon } from "lucide-react";
import { formatPublicName, shownName } from "@/lib/velio/person-name";
import { ActiveMark, GoldBadge, HiringCompanyBadge } from "@/components/velio/ui";
import { FSkattBadge, FSkattVerifyLink } from "@/components/velio/fskatt";
import { activityLabel, isDemotedByInactivity, isGoldActive, isHiringCompany } from "@/lib/velio/activity";
import { HelperAvatar, SilhouetteAvatar, useCanShowHelperPhoto } from "@/components/velio/helper-avatar";
import { isCompanyHelper } from "@/lib/velio/helper-avatar-privacy";
import { kr, publicServiceArea, radiusFromText, providerById, type Provider, providerDescription, providerTradeNames, ratingLabel, serviceById, sortLabels, whenOptions, type SortKey } from "@/lib/velio/data";
import { ownBusiness, useVelio, bookingStatusLabel, type Booking, type ChatCard, type ChatMsg, type PostedJob } from "@/lib/velio/store";
import { priceOrQuote, normalizeJobPrice, jobPriceCard, formatListingFromPrice, formatPriceWithUnit, formatServiceOfferPrice } from "@/lib/velio/price";
import { displayMessage } from "@/lib/velio/chat-codec";
import { currentBookingWhen } from "@/lib/velio/reschedule-detect";
import { capturePosition, locationErrorSv, locationFailure, resolveCurrentLocation, type AddressHit, type LocationFailure } from "@/lib/velio/geo";
import { AddressSearch } from "@/components/velio/address-search";
import { LocationProblem } from "@/components/velio/location-status";
import { RecentAddressList } from "@/components/velio/recent-addresses";
import { etaFromArea, geocodePlace, routeEta } from "@/lib/velio/route-eta";
import { isCloudActive } from "@/lib/firebase/session";
import { BookingChangeCard, CardActions, CardShell, ChatMeta, FinalPriceMessage, OnTheWayCard, PaidConfirmationCard, TimeConfirmationCard } from "@/components/velio/chat-cards";
import { CustomerCard, WorkerIdentityBlock } from "@/components/velio/identity-card";
import { TextBubble, useVisibleMessages } from "@/components/velio/chat-message-actions";
import { isPlainTextMessage } from "@/lib/velio/chat-actions";
import { Bubble, ChatComposer, ChatHeader, DayDivider, PinnedJobStrip, StripAction, markThreadRead, useChatKeyboardViewport } from "@/components/velio/chat-chrome";
import { cn } from "@/lib/cn";
import { AppHeader } from "@/components/velio/header";
import { CityMap } from "@/components/velio/osm-map";
import { BottomSheet, Btn, FullScreen, RatingOrNew, SellerBadge } from "@/components/velio/ui";
import { IdentityChoice } from "@/components/velio/identity-choice";
import { liveIdentityLabel } from "@/lib/velio/identity-label";
import { cancelBankIdGate, resumeBankIdGate, runWithBankId } from "@/lib/velio/bankid-gate";
import { asset } from "@/lib/velio/asset";
import { openCallSheet } from "@/components/velio/call-host";
import { openSupportSheet } from "@/components/velio/support-sheet";
import { ProblemContact } from "@/components/velio/problem-contact";
import { MissedCallCard } from "@/components/velio/call-screen";
import { MISSED_CALL_TEXT } from "@/lib/calls/ice";
import { nothingPaidYetSentence, paymentsConnected, quoteBreakdown, sek } from "@/lib/stripe/config";
import { companyFormLabel, publicOrgNumber } from "@/lib/velio/company";
import { ExtraChargesPanel } from "@/components/velio/extra-charges";
import { isDirectBookingKey, sectionOf, splitSections, type ThreadSection } from "@/lib/velio/threads";
import { parseBookingMessage } from "@/lib/velio/booking-message";
import { safeError } from "@/lib/velio/safe-error";
import { nearestQuarter, TimeButtons } from "@/components/velio/time-buttons";
import { LightWhenPicker } from "@/components/velio/light-when-picker";
import { RescheduleSuggestion, type RescheduleProposal } from "@/components/velio/reschedule-suggestion";
import { ID_CHECK_EXPLAINER } from "@/lib/velio/id-check";
import { jobStage } from "@/lib/velio/job-stage";
import { workerActionOrder, workerActionStage, workerTimeLabel } from "@/lib/velio/worker-actions";
import { SUPPORT_EMAIL } from "@/lib/velio/legal-entity";
import { useOfferPayoutReady } from "@/lib/velio/payout-ready";
import { PayoutSetupNotice } from "@/components/velio/payout-setup-notice";
import { useQueuedChatDraft } from "@/lib/velio/payout-cta";
import { chatRoleForPeer } from "@/lib/velio/chat-roles";

/**
 * One way into payment: the real Stripe PaymentSheet for the worker's offer.
 * With Stripe connected, nothing opens without a real offer, so a job can never be marked paid without a charge.
 */
async function openOfferCheckout(input: {
  peerId: string;
  peerName: string;
  title: string;
  when?: string;
  amount: number;
  onlyMyJobs?: boolean;
  /** The card being paid: the offer must belong to the job that card sits in, never to an older job with the same person. */
  messageId?: string;
  after?: () => void;
}) {
  const state = useVelio.getState();
  const rawKey = threadJobKey(input.peerId, input.messageId);
  const key = isDirectBookingKey(rawKey)
    ? state.bookings.find((item) => item.id === rawKey)?.jobId || state.chatJobs[input.peerId]
    : rawKey;
  const offer = state.jobOffers.find(
    (item) =>
      item.ownerId === input.peerId &&
      (!key || item.jobId === key) &&
      (!input.onlyMyJobs || item.jobOwnerId === state.accountId) &&
      item.status !== "declined" &&
      item.status !== "withdrawn",
  );
  if (!offer && paymentsConnected()) {
    state.showToast("Inget pris än. Be hjälparen skicka en offert.");
    return;
  }
  useVelio.setState({
    sheet: null,
    checkoutOpen: true,
    checkout: {
      offerId: offer?.id || "demo",
      jobId: offer?.jobId || "chat",
      jobTitle: input.title,
      workerName: input.peerName,
      workerId: offer?.ownerId || input.peerId,
      whenLabel: input.when,
      // The server charges the offer's amount (+10 %), so the sheet must show exactly that.
      priceSek: offer && offer.amount > 0 ? offer.amount : input.amount,
    },
    checkoutAfter: input.after ?? null,
  });
}

const EMPTY_CHAT: ChatMsg[] = [];

function SectionDivider({ label }: { label: string }) {
  return (
    <div className="my-2 flex items-center gap-2 text-[0.8125rem] font-semibold tracking-wide text-[#5B6168]">
      <span className="h-px flex-1 bg-[#ECEEF1]" />
      <span className="max-w-[78%] truncate">{label}</span>
      <span className="h-px flex-1 bg-[#ECEEF1]" />
    </div>
  );
}

function sectionLabel(section: ThreadSection, index: number, total: number, posted: PostedJobLite[], bookings: Booking[]) {
  const key = section.key;
  if (key && isDirectBookingKey(key)) {
    const booking = bookings.find((item) => item.id === key);
    if (booking) return `Bokning: ${serviceById(booking.serviceId)?.name ?? "Uppdrag"} · ${booking.whenLabel}`;
    const info = parseBookingMessage(section.messages.find((message) => message.text && /^När: /m.test(message.text))?.text);
    return info.when ? `Bokning · ${info.when}` : "Bokning";
  }
  const job = key ? posted.find((item) => item.id === key) : undefined;
  if (job) return `${job.title || serviceById(job.serviceId)?.name || "Uppdrag"}${job.when ? ` · ${job.when}` : ""}`;
  for (const message of section.messages) {
    const card = message.card ? displayMessage(message).card : undefined;
    if (card && "service" in card && card.service && card.service !== "Uppdrag") return card.service;
  }
  return index < total - 1 ? "Tidigare uppdrag" : "Uppdrag";
}

type PostedJobLite = PostedJob;

/** Splits a thread into one section per job. Everything about status, cancel, payment and time cards uses the last section. */
function useThreadSections(peerId: string, messages: ChatMsg[]) {
  const initialKey = useVelio((state) => (peerId ? state.chatJobs[peerId] : undefined));
  const posted = useVelio((state) => state.posted);
  const bookings = useVelio((state) => state.bookings);
  const sections = useMemo(() => splitSections(messages, initialKey), [messages, initialKey]);
  const section = sections[sections.length - 1];
  const labels = new Map<string, string>();
  if (sections.length > 1) {
    sections.forEach((item, index) => {
      const first = item.messages[0];
      if (first) labels.set(first.id, sectionLabel(item, index, sections.length, posted, bookings));
    });
  }
  return { sections, section, labels, posted, bookings };
}

function useChatBottom(scroller: RefObject<HTMLDivElement | null>, threadKey: string, revision: string) {
  const stick = useRef(true);
  const pinning = useRef(false);

  const pin = () => {
    const node = scroller.current;
    if (!node || !stick.current) return;
    pinning.current = true;
    node.scrollTop = node.scrollHeight;
    window.requestAnimationFrame(() => {
      pinning.current = false;
    });
  };

  useLayoutEffect(() => {
    stick.current = true;
    pin();
    // Opening a thread always starts on the latest message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadKey]);

  useLayoutEffect(() => {
    pin();
    let inner = 0;
    const outer = window.requestAnimationFrame(() => {
      pin();
      inner = window.requestAnimationFrame(pin);
    });
    return () => {
      window.cancelAnimationFrame(outer);
      if (inner) window.cancelAnimationFrame(inner);
    };
    // Follow new messages only while the reader is already near the bottom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadKey, revision]);

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const onScroll = () => {
      if (pinning.current) return;
      const gap = node.scrollHeight - node.scrollTop - node.clientHeight;
      stick.current = gap < 96;
    };
    const onLoad = (event: Event) => {
      if (event.target instanceof HTMLImageElement) pin();
    };
    const observer = new ResizeObserver(() => pin());
    const watch = () => {
      observer.observe(node);
      for (const child of node.children) observer.observe(child);
    };
    watch();
    const mutations = new MutationObserver(() => {
      watch();
      pin();
    });
    mutations.observe(node, { childList: true, subtree: true });
    node.addEventListener("scroll", onScroll, { passive: true });
    node.addEventListener("load", onLoad, true);
    const late = window.setTimeout(pin, 280);
    return () => {
      window.clearTimeout(late);
      observer.disconnect();
      mutations.disconnect();
      node.removeEventListener("scroll", onScroll);
      node.removeEventListener("load", onLoad, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadKey, revision]);
}

/** Default day/time for "Ändra bokning": the booking's current day and time, otherwise today 09:00. */
function defaultChangeWhen(messages: ChatMsg[], fallbackWhen?: string): { date: Date; time: string } {
  const now = new Date();
  let current = currentBookingWhen(messages.map(displayMessage), now);
  if (!current.date && !current.time && fallbackWhen) {
    current = currentBookingWhen([{ card: { kind: "slot", when: fallbackWhen } }], now);
  }
  return {
    date: current.date ?? new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    time: current.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(current.time) ? current.time : "09:00",
  };
}

function clockNow() {
  return new Date().toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
}

function progressStep(messages: ChatMsg[]) {
  const shown = messages.map(displayMessage);
  const paid = shown.some((message) => message.card?.kind === "paid" || (message.card?.kind === "final_price" && message.card.status === "paid"));
  let resetAt = -1;
  shown.forEach((message, index) => {
    if (message.card?.kind === "booking_change" && message.card.status === "accepted") resetAt = index;
  });
  const relevant = resetAt >= 0 ? shown.slice(resetAt) : shown;
  const arrived = relevant.some((message) => message.card?.kind === "on_the_way" && message.card.status === "arrived") || relevant.some((message) => /framme/i.test(message.text || ""));
  const enroute = relevant.some((message) => message.card?.kind === "on_the_way" && message.card.status === "enroute") || relevant.some((message) => /på väg/i.test(message.text || ""));
  const timeSet = relevant.some((message) => message.card?.kind === "time_confirmation" || message.card?.kind === "slot" || (message.card?.kind === "booking_change" && message.card.status === "accepted"));
  if (paid) return 4;
  if (arrived) return 3;
  if (enroute) return 2;
  if (timeSet) return 1;
  return 0;
}

/** Job key of the section a message (or the end of the thread) sits in. */
function threadJobKey(peerId: string, messageId?: string): string | undefined {
  const state = useVelio.getState();
  return sectionOf(state.chats[peerId] ?? [], messageId, state.chatJobs[peerId]).key;
}

async function linkedJobId(peerId: string, messageId?: string) {
  const key = threadJobKey(peerId, messageId);
  // A direct booking has no job document yet, so nothing job-related (cancel, payment, change) may be applied to another job.
  if (key) return isDirectBookingKey(key) ? "" : key;
  const state = useVelio.getState();
  const uid = state.accountId;
  const offer = state.jobOffers.find(
    (item) =>
      item.jobId &&
      item.status !== "declined" &&
      item.status !== "withdrawn" &&
      ((item.ownerId === uid && item.jobOwnerId === peerId) || (item.jobOwnerId === uid && item.ownerId === peerId)),
  );
  if (offer) return offer.jobId;
  return "";
}

/** Startpris + Tillägg = Totalt, and the Tilläggsbelopp flow, on a paid booking. */
function JobExtras({ peerId }: { peerId: string }) {
  const resolveJobId = useCallback(() => linkedJobId(peerId), [peerId]);
  if (!peerId) return null;
  return <ExtraChargesPanel peerId={peerId} resolveJobId={resolveJobId} />;
}

async function publishCard(peerId: string, card: ChatCard, jobId?: string) {
  if (!peerId) return;
  useVelio.getState().appendChat(peerId, { id: `card-${Date.now()}`, from: "me", time: clockNow(), card });
  if (!isCloudActive()) return;
  try {
    const { sendStructuredMessage } = await import("@/lib/firebase/cloud");
    if (card.kind === "time_confirmation") {
      await sendStructuredMessage(peerId, { type: "time_confirmation", date: card.date, time: card.time, place: card.place, service: card.service }, jobId);
    } else if (card.kind === "final_price") {
      await sendStructuredMessage(peerId, {
        type: "final_price",
        service: card.service,
        amount: card.amount,
        when: card.when,
        place: card.place,
        hours: card.hours,
        rate: card.rate,
      }, jobId);
    } else if (card.kind === "booking_change") {
      await sendStructuredMessage(peerId, {
        type: "booking_change",
        date: card.date,
        time: card.time,
        place: card.place,
        description: card.description,
        service: card.service,
      }, jobId);
    } else if (card.kind === "on_the_way" && card.status === "enroute") {
      await sendStructuredMessage(
        peerId,
        {
          type: "on_the_way",
          place: card.place,
          etaMin: card.etaMin,
          etaMax: card.etaMax,
          distanceM: card.distanceM,
          approximate: card.approximate,
        },
        jobId,
      );
    }
  } catch (error) {
    const { cloudErrorSv } = await import("@/lib/firebase/cloud");
    useVelio.getState().showToast(cloudErrorSv(error));
  }
}

async function patchCard(peerId: string, messageId: string, patch: Record<string, unknown>, remote = true) {
  const state = useVelio.getState();
  const prev = state.chats[peerId] ?? [];
  useVelio.setState({
    chats: {
      ...state.chats,
      [peerId]: prev.map((message) => (message.id === messageId && message.card ? { ...message, card: { ...message.card, ...patch } as ChatCard } : message)),
    },
  });
  if (!remote || !isCloudActive() || messageId.startsWith("card-") || messageId.startsWith("local-")) return;
  const target = prev.find((message) => message.id === messageId);
  const shown = target ? displayMessage(target) : undefined;
  // Legacy plain-text notes rendered as a time card are not card documents. A status write is always denied.
  if (shown?.card?.kind === "time_confirmation" && shown.card.legacy) return;
  try {
    const { patchStructuredMessage } = await import("@/lib/firebase/cloud");
    await patchStructuredMessage(peerId, messageId, patch);
  } catch (error) {
    const { cloudErrorSv } = await import("@/lib/firebase/cloud");
    useVelio.getState().showToast(cloudErrorSv(error, { op: "patchStructuredMessage", path: "chats/*/messages/*" }));
  }
}

/** Local "paid" right away; the cloud flip is allowed only once jobs/{id}.paymentStatus == "succeeded". */
async function markPriceCardPaid(peerId: string, messageId: string) {
  await patchCard(peerId, messageId, { status: "paid" }, false);
  if (!isCloudActive() || messageId.startsWith("card-") || messageId.startsWith("local-")) return;
  const { patchStructuredMessage } = await import("@/lib/firebase/cloud");
  for (const wait of [0, 4000, 12000]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      await patchStructuredMessage(peerId, messageId, { status: "paid" });
      return;
    } catch {
      /* The webhook has not marked the payment yet. */
    }
  }
}

async function answerBookingChange(peerId: string, message: ChatMsg, status: "accepted" | "declined") {
  if (message.card?.kind !== "booking_change") return;
  const card = message.card;
  if (status === "declined") {
    await patchCard(peerId, message.id, { status: "declined" });
    useVelio.getState().showToast("Förslaget är avböjt");
    return;
  }
  const jobKey = threadJobKey(peerId, message.id);
  const jobId = await linkedJobId(peerId, message.id);
  let remotePatched = false;
  if (jobId && isCloudActive() && !message.id.startsWith("card-")) {
    try {
      const { acceptCloudBookingChange } = await import("@/lib/stripe/api");
      await acceptCloudBookingChange(jobId, message.id);
      remotePatched = true;
    } catch (error) {
      const text = error instanceof Error ? error.message : "";
      if (!/finns inte|inte kopplad|Failed to fetch|NetworkError|Load failed|Not found|Okänd väg/i.test(text)) {
        useVelio.getState().showToast(safeError(text, "Tiden kunde inte ändras"));
        return;
      }
    }
  }
  if (!remotePatched && jobId && isCloudActive()) {
    try {
      const { applyBookingOnJob } = await import("@/lib/firebase/cloud");
      await applyBookingOnJob(jobId, { when: `${card.date}, ${card.time}`, place: card.place, description: card.description });
    } catch (error) {
      const { cloudErrorSv } = await import("@/lib/firebase/cloud");
      useVelio.getState().showToast(cloudErrorSv(error));
      return;
    }
  }
  await patchCard(peerId, message.id, { status: "accepted" }, !remotePatched);
  const label = `${card.date}, ${card.time}`;
  const state = useVelio.getState();
  useVelio.setState({
    bookings: state.bookings.map((item) =>
      (jobKey && isDirectBookingKey(jobKey) ? item.id === jobKey : !jobKey && item.providerId === peerId && item.status !== "done")
        ? { ...item, whenLabel: label, location: card.place || item.location }
        : item,
    ),
  });
  useVelio.getState().showToast("Ny tid är bekräftad");
}

async function cancelThread(peerId: string, reason: string, keepOpen = false) {
  const key = threadJobKey(peerId);
  const jobId = await linkedJobId(peerId);
  if (jobId && isCloudActive()) {
    try {
      const { cancelCloudJob } = await import("@/lib/stripe/api");
      const cancelled = await cancelCloudJob(jobId, reason, keepOpen);
      useVelio.getState().showToast(keepOpen || cancelled?.reopened ? "Bokningen avbokad — uppdraget ligger kvar på sidan." : "Uppdraget är borttaget.");
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!/finns inte|inte kopplad|Failed to fetch|NetworkError|Load failed/i.test(message)) {
        useVelio.getState().showToast(safeError(message, "Kunde inte avboka"));
        return;
      }
    }
  }
  // Direct booking (no job document): cancel that booking only, and tell the other person for real.
  const booking = useVelio
    .getState()
    .bookings.find((item) => (isDirectBookingKey(key) ? item.id === key : item.providerId === peerId && item.status !== "done"));
  if (booking) useVelio.getState().cancelBooking(booking.id);
  const text = reason ? `Uppdraget är avbokat. Anledning: ${reason.slice(0, 300)}` : "Uppdraget är avbokat.";
  if (isCloudActive()) {
    try {
      const { sendPeerMessage } = await import("@/lib/firebase/cloud");
      await sendPeerMessage(peerId, text, key);
    } catch (error) {
      const { cloudErrorSv } = await import("@/lib/firebase/cloud");
      useVelio.getState().showToast(cloudErrorSv(error));
      return;
    }
  } else {
    useVelio.getState().appendChat(peerId, { id: `cancel-${Date.now()}`, from: "system", time: clockNow(), card: { kind: "cancelled" }, ...(key ? { job: key } : {}) });
  }
  useVelio.getState().showToast("Uppdraget är avbokat.");
}

const tagIcon: Record<string, LucideIcon> = {
  Bevakning: Shield,
  Larm: Bell,
  Event: Calendar,
  Personskydd: Shield,
  Patrullering: MapPin,
  Trygghetsjour: Clock,
  Kamera: Camera,
  Installation: Wrench,
};

export function ProviderSheet({ preview }: { preview?: Provider } = {}) {
  const providerId = useVelio((state) => state.providerId);
  const closeSheet = useVelio((state) => state.closeSheet);
  const openChat = useVelio((state) => state.openChat);
  const accountId = useVelio((state) => state.accountId);
  const directory = useVelio((state) => state.directory);
  const loggedIn = useVelio((state) => state.loggedIn);
  const go = useVelio((state) => state.go);
  const setAccountMode = useVelio((state) => state.setAccountMode);
  const favorites = useVelio((state) => state.favorites);
  const toggleFavorite = useVelio((state) => state.toggleFavorite);
  const [showAllServices, setShowAllServices] = useState(false);
  const provider = preview ?? directory.find((item) => item.id === providerId) ?? providerById(providerId);
  const saved = provider ? favorites.includes(provider.id) : false;
  if (!provider) return null;
  const own = ownBusiness({ accountId, directory, loggedIn });
  const mine = !preview && own?.id === provider.id;
  const service = serviceById(provider.serviceId);
  const available = provider.etaMin > 0 && provider.etaMin <= 20;
  const tags = provider.tags ?? [];

  return (
    <div className={cn(preview ? cn("relative flex flex-col overflow-hidden rounded-[1.4rem] border border-line bg-cream", isGoldActive(provider) && "ring-2 ring-[#C7A450]") : "sheet-in absolute inset-0 z-30 flex flex-col bg-cream", isGoldActive(provider) && "velio-guldram")}>
      {!preview ? (
        <div className={cn("shrink-0 bg-cream", isGoldActive(provider) && "velio-guldram-reset")}>
          <AppHeader onBack={closeSheet} />
        </div>
      ) : null}

      <div className={preview ? "" : "min-h-0 flex-1 overflow-y-auto pb-28"}>
        <div className={cn("relative", isGoldActive(provider) && "border-b-2 border-[#C7A450]")}>
          <ProviderHero provider={provider} preview={Boolean(preview)} />
          <button
            disabled={Boolean(preview)}
            type="button"
            aria-label={saved ? `Ta bort ${provider.name}` : `Spara ${provider.name}`}
            onClick={() => toggleFavorite(provider.id)}
            className="glass absolute right-4 bottom-4 grid size-11 place-items-center rounded-full text-ink"
          >
            <Heart className={saved ? "size-5 fill-brown text-brown" : "size-5"} />
          </button>
        </div>

        <div className="px-5 pt-5 pb-5">
        <div className="flex flex-col gap-3">
          <div className="min-w-0">
            <h2 className="ios-title flex items-center gap-2 text-[1.85rem]">
              <span className="min-w-0 break-words">{provider.name}</span>
              {provider.demo ? null : (
                <BadgeCheck className="velio-guldram-check size-6 shrink-0 fill-gold text-paper" aria-label="Verifierad profil" />
              )}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {isGoldActive(provider) ? <GoldBadge /> : null}
              {isGoldActive(provider) && !provider.demo ? (
                <span className="velio-guldram-verified inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.8125rem] font-semibold">
                  <BadgeCheck className="velio-guldram-check size-3.5" aria-hidden="true" />
                  Verifierad
                </span>
              ) : null}
              {isHiringCompany(provider) ? <HiringCompanyBadge label="Företag" /> : <SellerBadge sellerKind={provider.sellerKind} />}
              <FSkattBadge show={provider.hasFSkatt} />
            </div>
            {preview ? null : <FSkattVerifyLink show={provider.hasFSkatt} />}
            {(provider.title && provider.title !== "Privatperson") || provider.experience ? (
              <p className="mt-3 text-[1rem] font-medium">
                {[provider.title === "Privatperson" ? "" : provider.title, provider.experience].filter(Boolean).join(" · ")}
              </p>
            ) : null}
            {provider.place || provider.area ? (
              <p className="mt-1.5 flex items-center gap-1.5 text-[1rem] text-muted">
                <MapPin className="size-4 shrink-0" aria-hidden />
                {publicServiceArea(provider.place || provider.area, provider.radiusKm ?? radiusFromText(provider.place || provider.area))}
              </p>
            ) : null}
          </div>
          <div className="flex items-center justify-between gap-3 border-y border-line py-3">
            <div>
              <span className="block text-[0.8125rem] text-muted">Från</span>
              <span className="block text-[1.25rem] font-semibold text-ink">{formatPriceWithUnit(provider.price, provider.offers)}</span>
            </div>
            <div className="flex flex-col items-end gap-1 text-[0.875rem]">
              {activityLabel(provider.lastActiveAt) ? (
                <ActiveMark label={activityLabel(provider.lastActiveAt)} recent={!isDemotedByInactivity(provider)} />
              ) : null}
              <div className="flex items-center justify-end gap-1.5 font-medium text-ok">
                <span className="size-2 rounded-full bg-ok" />
                {provider.etaMin <= 0 ? "Tid i chatten" : available ? "Tillgänglig nu" : "Om " + provider.etaMin + " min"}
              </div>
            </div>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          {provider.reviews > 0 && provider.rating > 0 ? (
            <>
              <span className="inline-flex gap-0.5" aria-label={`${provider.rating} av 5`}>
                {Array.from({ length: 5 }, (_, index) => (
                  <Star key={index} className={index < Math.round(provider.rating) ? "size-4 fill-ink text-ink" : "size-4 text-ink"} />
                ))}
              </span>
              <span className="font-semibold">{ratingLabel(provider.rating)}</span>
              <span className="text-muted">({provider.reviews} recensioner)</span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center rounded-full bg-[#EDF2FF] px-2.5 py-0.5 text-[0.8125rem] font-bold text-[#0052FF]">Ny</span>
              <span className="text-[1rem] text-muted">Inga omdömen än</span>
            </>
          )}
        </div>

        <div className="mt-5 border-t border-line pt-5">
          <h3 className="text-lg font-semibold">Om</h3>
          {providerDescription(provider) ? (
            <p className="mt-1 text-left text-[1rem] leading-relaxed whitespace-pre-line">{providerDescription(provider)}</p>
          ) : (
            <p className="mt-1 text-[1rem] text-muted">Ingen beskrivning ännu.</p>
          )}
          {provider.photos?.some((src) => src.startsWith("data:")) ? (
            <div className="mt-3 flex gap-2 overflow-x-auto">
              {provider.photos.filter((src) => src.startsWith("data:")).map((src) => (
                <img key={src.slice(0, 48)} src={src} alt="" className="h-28 w-36 shrink-0 rounded-2xl object-cover" />
              ))}
            </div>
          ) : null}
          {provider.languages?.length ? (
            <div className="mt-3">
              <p className="text-[0.8125rem] font-semibold text-muted">Språk</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {provider.languages.map((lang) => (
                  <span key={lang} className="rounded-full border border-line bg-paper px-3 py-1 text-[0.8125rem] font-medium text-ink">
                    {lang}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {(provider.offers?.length || providerTradeNames(provider).length) ? (
          <div className="mt-5 border-t border-line pt-5">
            <h3 className="text-lg font-semibold">Tjänster</h3>
            {provider.offers?.length ? (
              <>
                <div className="mt-3 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-paper">
                  {(showAllServices ? provider.offers : provider.offers.slice(0, 5)).map((offer, index) => {
                    const row = (
                      <>
                        <span className="min-w-0 font-medium leading-snug">{offer.name}</span>
                        <span className="shrink-0 text-right text-[0.9375rem] text-ink">{formatServiceOfferPrice(offer.price, offer.priceType)}</span>
                      </>
                    );
                    return preview ? (
                      <div key={offer.name + "-" + index} className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left">{row}</div>
                    ) : (
                      <button
                        key={offer.name + "-" + index}
                        type="button"
                        onClick={() => useVelio.getState().setBookOffer({ name: offer.name, price: offer.price, priceType: offer.priceType })}
                        className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left"
                      >
                        {row}
                      </button>
                    );
                  })}
                </div>
                {provider.offers.length > 5 ? (
                  <button type="button" aria-expanded={showAllServices} onClick={() => setShowAllServices((v) => !v)} className="mt-2 min-h-11 w-full text-[1rem] font-semibold text-ink underline">
                    {showAllServices ? "Visa färre" : "Visa alla (" + provider.offers.length + ")"}
                  </button>
                ) : null}
                {!preview ? (
                  <button
                    type="button"
                    onClick={() => useVelio.getState().setBookOffer(null)}
                    className="mt-2 h-11 w-full rounded-full border border-line text-[1rem] font-semibold"
                  >
                    Beskriv ditt jobb
                  </button>
                ) : (
                  <div aria-disabled="true" className="mt-2 grid h-11 w-full place-items-center rounded-full border border-line text-[1rem] font-semibold">
                    Beskriv ditt jobb
                  </div>
                )}
              </>
            ) : null}
            {providerTradeNames(provider).length ? (
              <p className="mt-3 text-[0.9375rem] leading-relaxed text-muted">{providerTradeNames(provider).join(" · ") || service?.name}</p>
            ) : null}
            {provider.qualifications?.length ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {provider.qualifications.map((item) => (
                  <span key={item} className="rounded-full border border-line px-3 py-1 text-[1rem]">{item}</span>
                ))}
              </div>
            ) : null}
            {provider.includes?.length ? <p className="mt-2 text-[1rem] text-muted">Ingår: {provider.includes.join(", ")}</p> : null}
            {provider.extras?.length ? (
              <p className="mt-1 text-[1rem] text-muted">Tillval: {provider.extras.map((extra) => `${extra.name} + ${kr(extra.price)}`).join(", ")}</p>
            ) : null}
          </div>
        ) : null}

        {tags.length ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {tags.map((label) => {
              const Icon = tagIcon[label] ?? Shield;
              return (
                <span key={label} className="flex items-center gap-1.5 rounded-full border border-line bg-paper/60 px-3 py-1.5 text-[1rem]">
                  <Icon className="size-3.5" />
                  {label}
                </span>
              );
            })}
          </div>
        ) : null}

        <WorkerIdentityBlock
          uid={provider.id}
          fallback={
            provider.sellerKind === "private" ? (
              <div className="mt-4 rounded-2xl border border-line bg-paper px-4 py-3 text-[1rem]">
                <p className="font-semibold">Privatperson</p>
                <p className="mt-1 leading-relaxed text-muted">
                  Privatperson – skatt och RUT kan skilja sig från ett företag.
                </p>
              </div>
            ) : provider.orgNumber || provider.companyName || provider.companyForm || provider.fTax ? (
              <div className="mt-4 rounded-2xl border border-line bg-paper px-4 py-3 text-[1rem]">
                <p className="font-semibold">Företagsuppgifter</p>
                <p className="mt-1 text-muted">Angivet av hjälparen. VELIO har inte kontrollerat uppgifterna.</p>
                {companyFormLabel(provider.companyForm) ? <p className="mt-2">{companyFormLabel(provider.companyForm)}</p> : null}
                {provider.companyName ? <p className={companyFormLabel(provider.companyForm) ? "" : "mt-2"}>{provider.companyName}</p> : null}
                {publicOrgNumber(provider.orgNumber) ? <p>Org.nr {publicOrgNumber(provider.orgNumber)}</p> : null}
              </div>
            ) : null
          }
        />
        </div>
      </div>
      <div className={preview ? "border-t border-line bg-cream/90 px-4 py-3" : "absolute inset-x-0 bottom-0 z-10 border-t border-line bg-cream/90 px-4 py-3 backdrop-blur-xl"}>
        {preview ? (
          <div aria-disabled="true" className="flex gap-2">
            <div className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full border border-line bg-paper text-[1rem] font-semibold">
              <MessageCircle className="size-5" />
              Meddelande
            </div>
            <div className="grid h-12 flex-[1.4] place-items-center rounded-full bg-brown text-[1.0625rem] font-semibold text-paper">Boka</div>
          </div>
        ) : mine ? (
          <button
            type="button"
            onClick={() => {
              setAccountMode("business");
              closeSheet();
              go("business");
            }}
            className="h-12 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-paper"
          >
            {provider.sellerKind === "company" ? "Öppna min företagsprofil" : "Öppna min hjälparprofil"}
          </button>
        ) : (
          <div className="flex gap-2">
            <button type="button" onClick={openChat} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full border border-line bg-paper text-[1rem] font-semibold">
              <MessageCircle className="size-5" />
              Meddelande
            </button>
            <button type="button" onClick={() => useVelio.getState().setBookOffer(null)} className="h-12 flex-[1.4] rounded-full bg-brown text-[1.0625rem] font-semibold text-paper">
              Boka
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function presence(messages: ChatMsg[]) {
  const card = [...messages].reverse().find((message) => message.card)?.card;
  if (card?.kind === "enroute") return { label: "På väg", moving: true };
  if (card?.kind === "done") return { label: "På plats", moving: false };
  return { label: "Aktiv nu", moving: false };
}


/** Chat thread shell pinned to the visual viewport while the iOS keyboard is open. */
function ChatThreadShell({ children }: { children: React.ReactNode }) {
  const keyboardShell = useChatKeyboardViewport();
  return (
    <div
      ref={keyboardShell.ref}
      data-chat-keyboard={keyboardShell.keyboardOpen ? "open" : "closed"}
      style={keyboardShell.style}
      className="velio-safe-top absolute inset-0 z-30 flex h-full flex-col overflow-hidden bg-white"
    >
      {children}
    </div>
  );
}

export function ChatSheet() {
  const providerId = useVelio((state) => state.providerId);
  const chats = useVelio((state) => state.chats);
  const peers = useVelio((state) => state.peers);
  const sendChat = useVelio((state) => state.sendChat);
  const setSheet = useVelio((state) => state.setSheet);
  const closeSheet = useVelio((state) => state.closeSheet);
  const go = useVelio((state) => state.go);
  const showToast = useVelio((state) => state.showToast);
  const openReceipt = useVelio((state) => state.openReceipt);
  const appendChat = useVelio((state) => state.appendChat);
  const answerTakeRequest = useVelio((state) => state.answerTakeRequest);
  const cancelBooking = useVelio((state) => state.cancelBooking);
  const bookings = useVelio((state) => state.bookings);
  const accountMode = useVelio((state) => state.accountMode);
  const provider = providerById(providerId);
  const peer = providerId ? peers[providerId] : null;
  const service = provider ? serviceById(provider.serviceId) : null;
  const allMessages = providerId ? (chats[providerId] ?? []) : [];
  const messages = useVisibleMessages(providerId || "", allMessages);
  const chatJob = useVelio((state) => (providerId ? state.chatJobs[providerId] : undefined));
  const chatParties = useVelio((state) => (chatJob ? state.bookingParties[chatJob] : undefined));
  // VE-27: a paid booking used to add the helper's full legal name here. Show "Förnamn E." instead; a company keeps its name.
  const chatWorkerName = chatParties?.workerName ? (provider?.sellerKind === "company" ? chatParties.workerName : formatPublicName(chatParties.workerName)) : "";
  useEffect(() => {
    // Full legal names appear once the booking is paid. The rules refuse the read before that, so a miss is normal.
    if (chatJob) void import("@/lib/firebase/identity-cloud").then((m) => m.loadBookingParties(chatJob));
  }, [chatJob, messages.length]);
  const [draft, setDraft] = useState("");
  useQueuedChatDraft(providerId, setDraft);
  const [help, setHelp] = useState<null | "menu" | "report" | "contact" | "detail" | "change" | "rebook" | "problem" | "sure" | "cancel">(null);
  const [cancelReason, setCancelReason] = useState("");
  const [blockOpen, setBlockOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const [note, setNote] = useState("");
  const [changeDate, setChangeDate] = useState<Date | null>(null);
  const [changeTime, setChangeTime] = useState("");
  const [changePlace, setChangePlace] = useState("");
  const [changeAbout, setChangeAbout] = useState("");
  const openChange = (prefill?: RescheduleProposal) => {
    const base = defaultChangeWhen(secMessages, postedJob?.when || booking?.whenLabel || parsedBooking.when);
    setChangeDate(prefill?.date ?? base.date);
    setChangeTime(prefill ? prefill.time ?? "" : base.time);
    setHelp("change");
  };
  const sendSuggestedChange = (proposal: RescheduleProposal & { time: string }) => {
    if (!providerId) return;
    void linkedJobId(providerId).then((jobId) => publishCard(providerId, {
      kind: "booking_change",
      date: proposal.dateLabel,
      time: proposal.time,
      place: "",
      service: jobTitle,
      status: "pending",
    }, jobId));
    setDraft("");
    showToast("Förslag skickat");
  };
  const [rebookWhen, setRebookWhen] = useState<(typeof whenOptions)[number]>(whenOptions[0]);
  const thread = useThreadSections(providerId || "", messages);
  const scroller = useRef<HTMLDivElement>(null);
  const lastId = messages[messages.length - 1]?.id;
  useChatBottom(scroller, providerId || "customer", `${lastId ?? ""}:${messages.length}`);
  useEffect(() => {
    if (providerId) markThreadRead(providerId, messages.length);
  }, [providerId, messages.length]);

  const backToInbox = () => {
    closeSheet();
    go("inbox");
  };

  if (accountMode === "business") return <WorkerChat onClose={backToInbox} />;
  if (!provider && !peer) return null;
  if (!provider && peer) {
    return <SyncedPeerChat peerId={peer.id} peerName={peer.name} messages={messages} draft={draft} setDraft={setDraft} onSend={() => { if (!draft.trim()) return; sendChat(draft); setDraft(""); }} onClose={backToInbox} />;
  }
  if (!provider) return null;
  // Status, strip and actions follow the job the latest messages are about, not older jobs with the same person.
  const secMessages = thread.section.messages.map(displayMessage);
  const secKey = thread.section.key;
  const direct = isDirectBookingKey(secKey);
  const status = presence(secMessages);
  const paid = secMessages.some((message) => message.card?.kind === "paid" || (message.card?.kind === "final_price" && message.card.status === "paid"));
  const cancelled = secMessages.reduce((locked, message) => {
    if (message.card?.kind === "cancelled") return true;
    if (message.card?.kind === "rebook" && message.card.status === "accepted") return false;
    return locked;
  }, false);
  const postedJob = secKey && !direct ? thread.posted.find((item) => item.id === secKey) : undefined;
  const keyedBooking = direct ? bookings.find((item) => item.id === secKey) : undefined;
  const parsedBooking = direct && !keyedBooking ? parseBookingMessage(thread.section.messages.find((message) => message.text && /^När: /m.test(message.text))?.text) : {};
  const live = secKey ? (keyedBooking && keyedBooking.status !== "done" ? keyedBooking : undefined) : bookings.find((item) => item.providerId === provider.id && item.status !== "done");
  const booking = secKey ? keyedBooking : live ?? bookings.find((item) => item.providerId === provider.id);
  // A paid job is booked, not finished: the money waits with VELIO until the customer approves the work.
  const finished = !cancelled && (postedJob ? postedJob.status === "completed" : paid) && !live;
  const stage = jobStage({ cancelled, jobStatus: postedJob?.status, paid, step: progressStep(secMessages) });
  const jobTitle = postedJob ? postedJob.title || serviceById(postedJob.serviceId)?.name || "Uppdrag" : service?.name ?? "Uppdrag";
  const jobWhen = (postedJob?.when || booking?.whenLabel || parsedBooking.when || "Tid bestäms i chatten").replace(/\s*[–-]\s*\d{1,2}:\d{2}.*$/, "");
  const jobPlace = postedJob?.address || booking?.location || parsedBooking.place || provider.area;
  const jobAbout = booking?.note || postedJob?.text || "";
  const hasJob = Boolean(booking || postedJob || parsedBooking.when);
  const issues = [
    { icon: Ban, label: "Hjälparen kom inte", id: "noshow" },
    { icon: Clock, label: "Hjälparen blev sen", id: "late" },
    { icon: Briefcase, label: "Arbetet utfördes inte som avtalat", id: "quality" },
    { icon: CreditCard, label: "Problem med pris eller betalning", id: "pay" },
    { icon: MessageCircle, label: "Annat problem", id: "other" },
    { icon: Headphones, label: "Kundtjänst", id: "support" },
  ];
  // Reports from the help menu are recorded for admin only; they never pause the payout.
  const sendReport = async (text: string) => {
    const known = ["noshow", "late", "quality", "pay"] as const;
    const picked = issues.find((item) => item.label === issue)?.id;
    const reason = known.find((item) => item === picked) ?? "other";
    const reportJobId = postedJob?.id || (chatJob && !isDirectBookingKey(chatJob) ? chatJob : "");
    try {
      if (reportJobId && paymentsConnected() && isCloudActive()) {
        const { reportJobProblem } = await import("@/lib/stripe/api");
        const out = await reportJobProblem({ jobId: reportJobId, reason, note: text || issue });
        return true;
      }
      const { reportUser } = await import("@/lib/firebase/cloud");
      await reportUser({ targetUid: provider.id, jobId: reportJobId || chatJob, reason, note: text || issue });
      return true;
    } catch (error) {
      const { cloudErrorSv } = await import("@/lib/firebase/cloud");
      showToast(cloudErrorSv(error));
      return false;
    }
  };

  return (
    <ChatThreadShell>
      <ChatHeader
        name={provider.name}
        subtitle={[chatWorkerName && chatWorkerName !== provider.name ? chatWorkerName : "", service?.name].filter(Boolean).join(" · ")}
        status={hasJob || paid || cancelled ? (finished ? "Klar" : stage.label) : status.label}
        statusTone={cancelled ? "muted" : "ok"}
        photo={provider.photo}
        initials={provider.initials}
        provider={provider}
        verified={!provider.demo}
        online={!cancelled && !finished}
        onBack={backToInbox}
        onProfile={() => setSheet("provider")}
        onCall={() => openCallSheet({ peerId: provider.id, peerName: provider.name })}
        onMore={() => setHelp("menu")}
      />
      {hasJob || paid || cancelled ? (
      <PinnedJobStrip
        image={(postedJob ? serviceById(postedJob.serviceId)?.imageThumb : undefined) ?? service?.imageThumb ?? asset("/velio/categories/stad-thumb.webp")}
        title={jobTitle}
        when={jobWhen}
        status={finished ? "Klar" : stage.label}
        tone={finished ? "done" : stage.tone}
        details={
          <>
            <p className="flex items-center gap-1.5"><Calendar className="size-3.5 shrink-0" /> {postedJob?.when || booking?.whenLabel || jobWhen}</p>
            <p className="flex items-center gap-1.5"><MapPin className="size-3.5 shrink-0" /> <span className="truncate">{jobPlace}</span></p>
            {jobAbout ? <p className="line-clamp-2 text-[0.8125rem] leading-snug text-[#5B6168]">{jobAbout}</p> : null}
          </>
        }
        actions={
          finished || cancelled ? (
            finished ? (
              <>
                <StripAction primary onClick={() => useVelio.setState({ bookOffer: null, sheet: "book" })}>Boka igen</StripAction>
                <StripAction onClick={() => setHelp("contact")}><Headphones className="size-4" /> Rapportera problem</StripAction>
              </>
            ) : (
              <div className="col-span-2">
                <StripAction primary onClick={() => useVelio.setState({ bookOffer: null, sheet: "book" })}>{cancelled ? "Boka om" : "Boka igen"}</StripAction>
              </div>
            )
          ) : paid ? (
            <>
              <StripAction onClick={() => setHelp("contact")}><Headphones className="size-4" /> Rapportera problem</StripAction>
              <StripAction onClick={() => { setCancelReason(""); setHelp("cancel"); }}><Calendar className="size-4" /> Avboka</StripAction>
            </>
          ) : (
            <>
              <StripAction onClick={openChange}><ClipboardList className="size-4" /> Ändra bokning</StripAction>
              <StripAction onClick={() => { setCancelReason(""); setHelp("cancel"); }}><Calendar className="size-4" /> Avboka</StripAction>
            </>
          )
        }
      />
      ) : null}
      <PendingOfferBar peerId={provider.id} peerName={provider.name} />
      <div ref={scroller} data-chat-scroll="" className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6 [overflow-anchor:none]">
        {messages.map((raw) => {
          const message = displayMessage(raw);
          return (
          <div key={message.id}>
            {thread.labels.get(raw.id) ? <SectionDivider label={thread.labels.get(raw.id) ?? ""} /> : null}
            {message.day ? <DayDivider label={message.day} /> : null}
            {message.text === MISSED_CALL_TEXT ? (
              <MissedCallCard time={message.time} />
            ) : message.card?.kind === "time_confirmation" ? (
              <TimeConfirmationCard
                card={message.card}
                mine={message.from === "me"}
                time={message.time}
                fallbackWhen={postedJob?.when || booking?.whenLabel || parsedBooking.when}
                onAccept={() => void patchCard(provider.id, message.id, { status: "confirmed" })}
                onPropose={openChange}
              />
            ) : message.card?.kind === "booking_change" ? (
              <BookingChangeCard
                card={message.card}
                mine={message.from === "me"}
                time={message.time}
                onAccept={() => void answerBookingChange(provider.id, message, "accepted")}
                onDecline={() => void answerBookingChange(provider.id, message, "declined")}
              />
            ) : message.card?.kind === "final_price" ? (
              <FinalPriceMessage
                card={message.card}
                mine={message.from === "me"}
                time={message.time}
                peerId={provider.id}
                onPay={() => {
                  if (message.card?.kind !== "final_price" || message.card.status === "paid") return;
                  const priceCard = message.card;
                  void openOfferCheckout({
                    peerId: provider.id,
                    peerName: provider.name,
                    title: priceCard.service,
                    when: priceCard.when,
                    amount: priceCard.amount,
                    messageId: message.id,
                    onlyMyJobs: true,
                    after: () => {
                      // Shown as paid locally. Firestore accepts "paid" only after the server captured the job payment.
                      void markPriceCardPaid(provider.id, message.id);
                    },
                  });
                }}
              />
            ) : message.card?.kind === "on_the_way" ? (
              <OnTheWayCard card={message.card} time={message.time} peerId={provider.id} />
            ) : message.card?.kind === "reschedule" ? (
              <CardShell icon={<Send className="size-3.5" />} title="Ny förfrågan skickad" subtitle={message.card.service} badge="Väntar" tone="pending" mine={message.from === "me"} time={message.time}>
                <p className="text-[1rem] font-semibold text-[#0B0B0C]">{message.card.when}</p>
                <ChatMeta icon={<MapPin className="size-3.5" />}>{message.card.place}</ChatMeta>
              </CardShell>
            ) : message.card?.kind === "rebook" ? (
              <CardShell
                icon={message.card.status === "accepted" ? <Check className="size-3.5" strokeWidth={3} /> : <Send className="size-3.5" />}
                title="Förfrågan skickad"
                subtitle={message.card.service}
                badge={message.card.status === "accepted" ? "Godkänd" : message.card.status === "declined" ? "Nekad" : "Väntar"}
                tone={message.card.status === "accepted" ? "ok" : message.card.status === "declined" ? "muted" : "pending"}
                mine={message.from === "me"}
                time={message.time}
              >
                <div className="space-y-1">
                  <p className="text-[1rem] font-semibold text-[#0B0B0C]">{message.card.when}</p>
                  <ChatMeta icon={<MapPin className="size-3.5" />}>{message.card.place}</ChatMeta>
                  {message.card.about ? <p className="line-clamp-2 text-[0.8125rem] leading-snug text-[#5B6168]">{message.card.about}</p> : null}
                  <p className="flex justify-between border-t border-[#ECEEF1] pt-1.5 text-[0.8125rem] text-[#5B6168]"><span>Pris</span><span className="font-semibold text-[#0B0B0C]">{priceOrQuote(message.card.price)}</span></p>
                </div>
                {message.card.status === "accepted" || message.card.status === "declined" ? null : <p className="mt-1.5 text-[0.8125rem] text-[#6B7280]">Väntar på att hjälparen svarar</p>}
              </CardShell>
            ) : message.card?.kind === "cancelled" ? (
              <CardShell icon={<Ban className="size-3.5" />} title="Jobbet avbokat" badge="Avbokad" tone="muted" time={message.time}>
                <p className="text-[0.8125rem] text-[#5B6168]">Reservera jobbet igen för att chatta med {provider.name}.</p>
              </CardShell>
            ) : message.card?.kind === "paid" ? (
              <PaidConfirmationCard amountLabel={`${message.card.amount.toLocaleString("sv-SE")} kr`} mine={message.from === "me"} time={message.time} />
            ) : message.card ? (
              <ChatCardView
                message={message}
                onDetails={() => (booking ? openReceipt(booking.id) : showToast("Ingen bokning att visa"))}
                onCalendar={() => showToast("Tid tillagd i kalendern")}
                onFollow={() => showToast(`${shownName(provider)} är cirka 10 minuter bort`)}
                onPay={() => {
                  if (!paymentsConnected()) {
                    setSheet("pay");
                    return;
                  }
                  const state = useVelio.getState();
                  const current = state.bookings.find((item) => item.providerId === provider.id && item.status !== "done") ?? state.bookings.find((item) => item.providerId === provider.id);
                  void openOfferCheckout({
                    peerId: provider.id,
                    peerName: provider.name,
                    title: service?.name || "Uppdrag",
                    amount: current?.cost ?? provider.price ?? 0,
                    onlyMyJobs: true,
                    after: () => {
                      appendChat(provider.id, { id: `paid-${Date.now()}`, from: "them", card: { kind: "paid", amount: current?.cost ?? provider.price ?? 0 } });
                      useVelio.setState({
                        bookings: useVelio.getState().bookings.map((item) =>
                          item.providerId === provider.id && item.status !== "done" ? { ...item, status: "done" } : item,
                        ),
                      });
                    },
                  });
                }}
                onAnswerTake={
                  providerId
                    ? (status) => answerTakeRequest(providerId, message.id, status)
                    : undefined
                }
              />
            ) : (
              message.unsent || isPlainTextMessage(message) ? (
              <TextBubble
                peerId={provider.id}
                peerName={shownName(provider)}
                message={message}
                meta={message.unsent ? undefined : `${message.time ? message.time : ""}${message.from === "me" ? ` · ${messages.slice(messages.indexOf(raw) + 1).some((later) => later.from === "them") ? "Läst" : "Skickat"}` : ""}`}
              />
              ) : (
              <Bubble
                mine={message.from === "me"}
                text={message.text}
                meta={`${message.time ? message.time : ""}${message.from === "me" ? ` · ${messages.slice(messages.indexOf(raw) + 1).some((later) => later.from === "them") ? "Läst" : "Skickat"}` : ""}`}
              />
              )
            )}
          </div>
          );
        })}
      </div>
      {cancelled ? (
        <p className="px-4 py-4 text-center text-[1rem]">Reservera jobbet igen för att chatta med {provider.name}.</p>
      ) : (
      <>
      <RescheduleSuggestion
        draft={draft}
        messages={secMessages}
        fallbackWhen={postedJob?.when || booking?.whenLabel || parsedBooking.when}
        enabled={!(paid || finished)}
        onSend={sendSuggestedChange}
        onOpen={(proposal) => openChange(proposal)}
      />
      <ChatComposer
        draft={draft}
        setDraft={setDraft}
        onSend={() => {
          if (!draft.trim()) return;
          sendChat(draft);
          setDraft("");
        }}
      />
      </>
      )}
        {help === "contact" ? (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/25" onClick={() => setHelp(null)}>
          <div className="max-h-[85%] overflow-y-auto rounded-t-[1.6rem] bg-cream px-4 pt-3 pb-6" onClick={(event) => event.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-serif text-[1.7rem] leading-none">Rapportera problem</h3>
              <button type="button" aria-label="Stäng" onClick={() => setHelp(null)} className="grid size-8 place-items-center">
                <X className="size-5" />
              </button>
            </div>
            <ProblemContact
              jobId={postedJob?.id || (chatJob && !isDirectBookingKey(chatJob) ? chatJob : keyedBooking?.jobId || "")}
              fallbackTargetUid={provider.id}
            />
          </div>
        </div>
      ) : null}
      {help === "rebook" ? (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/30" onClick={() => setHelp(null)}>
          <div className="max-h-[88%] overflow-y-auto rounded-t-[1.7rem] bg-paper px-5 pt-2.5 pb-5" onClick={(event) => event.stopPropagation()}>
            <div className="mx-auto mb-4 h-[3px] w-9 rounded-full bg-line" />
            <h2 className="font-serif text-[1.85rem] leading-none font-semibold tracking-tight">{service?.name ?? jobTitle}</h2>
            <p className="mt-1.5 text-[1rem] text-muted">{provider.name} · {provider.area}</p>
            <div className="mt-4 rounded-[1.15rem] bg-sand px-4 py-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[1rem] font-bold">Minimibelopp</span>
                <span className="text-[1.0625rem] font-bold tracking-tight">{formatPriceWithUnit(provider.price, provider.offers)}</span>
              </div>
              <p className="mt-2.5 text-[1rem] leading-[1.45] text-muted">
                {nothingPaidYetSentence(shownName(provider))}
              </p>
            </div>
            <label className="mt-4 mb-1.5 block text-[1rem] font-semibold" htmlFor="rebook-when">När?</label>
            <div className="relative">
              <select
                id="rebook-when"
                value={rebookWhen}
                onChange={(event) => setRebookWhen(event.target.value as (typeof whenOptions)[number])}
                className="w-full appearance-none rounded-[1.15rem] border border-line bg-white px-4 py-3 pr-10 text-[1rem] outline-none"
              >
                {whenOptions.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted" />
            </div>
            <button
              type="button"
              onClick={() => {
                appendChat(provider.id, {
                  id: `rebook-${Date.now()}`,
                  from: "me",
                  time: "21:45",
                  card: {
                    kind: "rebook",
                    service: service?.name ?? jobTitle,
                    when: rebookWhen,
                    place: jobPlace,
                    about: service?.desc ?? jobTitle,
                    price: provider.price,
                    status: "pending",
                  },
                });
                setHelp(null);
                showToast("Förfrågan skickad");
              }}
              className="mt-3.5 h-12 w-full rounded-full bg-brown text-[1rem] font-semibold text-white"
            >
              Reservera
            </button>
            <button type="button" onClick={() => setHelp(null)} className="mt-2.5 h-12 w-full rounded-full border border-line bg-white text-[1rem] font-semibold">
              Avbryt
            </button>
          </div>
        </div>
      ) : help && help !== "contact" ? (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/25" onClick={() => setHelp(null)}>
          <div className="max-h-[85%] overflow-y-auto rounded-t-[1.6rem] bg-cream px-4 pt-3 pb-6" onClick={(event) => event.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-serif text-[1.7rem] leading-none">
                {help === "change" ? "Ändra bokning" : help === "menu" ? "Mer" : help === "problem" ? "Beskriv problemet" : help === "sure" ? "Är du säker?" : help === "detail" ? issue : "Avboka"}
              </h3>
              <button type="button" aria-label="Stäng" onClick={() => setHelp(null)} className="grid size-8 place-items-center">
                <X className="size-5" />
              </button>
            </div>
            {help === "menu" ? (
              <button type="button" onClick={() => { setChangePlace(jobPlace); setChangeAbout(""); openChange(); }} className="mb-3 flex w-full items-center gap-3 rounded-[1.2rem] border border-line bg-white px-3 py-3.5 text-left">
                <Calendar className="size-5" strokeWidth={1.6} />
                <span className="flex-1 text-[1rem]">Ändra bokning</span>
                <ChevronRight className="size-4 text-muted" />
              </button>
            ) : null}
            {help === "cancel" ? (
              <CancelJobSheet
                locked={paid || finished}
                isCustomer={Boolean(postedJob && postedJob.ownerId === useVelio.getState().accountId)}
                reason={cancelReason}
                onReason={setCancelReason}
                onClose={() => setHelp(null)}
                onConfirm={(keepOpen) => {
                  void cancelThread(provider.id, cancelReason.trim(), keepOpen);
                  setHelp(null);
                }}
              />
            ) : null}
            {help === "menu" || help === "report" ? (
              <div className="overflow-hidden rounded-[1.2rem] border border-line bg-white">
                {issues.filter((item) => help === "menu" || item.id !== "cancel").map((item, index) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.id === "support") {
                          setHelp(null);
                          openSupportSheet(item.label);
                          return;
                        }
                        setIssue(item.label);
                        setNote("");
                        setHelp("sure");
                      }}
                      className={cn("flex w-full items-center gap-3 px-3 py-3 text-left", index > 0 && "border-t border-line")}
                    >
                      <Icon className="size-5" strokeWidth={1.6} />
                      <span className="flex-1 text-[1rem]">{item.label}</span>
                      <ChevronRight className="size-4 text-muted" />
                    </button>
                  );
                })}
              </div>
            ) : null}
            {help === "menu" ? (
              <button type="button" onClick={() => { setCancelReason(""); setHelp("cancel"); }} className="mt-3 flex w-full items-center gap-3 rounded-[1.2rem] border border-line bg-white px-3 py-3.5 text-left text-red-800">
                <Ban className="size-5" strokeWidth={1.6} />
                <span className="flex-1 text-[1rem] font-semibold">Avboka</span>
              </button>
            ) : null}
            {help === "menu" || help === "report" ? (
              <button type="button" onClick={() => setBlockOpen(true)} className="mt-3 flex w-full items-center gap-3 rounded-[1.2rem] border border-line bg-white px-3 py-3.5 text-left">
                <UserX className="size-5" strokeWidth={1.6} />
                <span className="flex-1 text-[1rem]">Blockera</span>
              </button>
            ) : null}
            {blockOpen ? <BlockSheet name={provider.name} onClose={() => setBlockOpen(false)} onDone={() => { setBlockOpen(false); setHelp(null); backToInbox(); }} /> : null}
            {help === "sure" ? (
              <div>
                <p className="text-[1rem] leading-snug text-muted">Vill du avboka uppdraget på grund av: {issue}? Har du betalat? Mejla {SUPPORT_EMAIL}.</p>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => { setNote(""); setHelp("problem"); }} className="rounded-full border border-line bg-white py-3 font-semibold">
                    Nej
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (booking) cancelBooking(booking.id);
                      if (!messages.some((message) => message.card?.kind === "cancelled")) {
                        appendChat(provider.id, { id: `cancel-${Date.now()}`, from: "system", time: "21:40", card: { kind: "cancelled" } });
                      }
                      setNote("");
                      setHelp("problem");
                    }}
                    className="rounded-full bg-brown py-3 font-semibold text-white"
                  >
                    Avboka
                  </button>
                </div>
              </div>
            ) : null}
            {help === "problem" ? (
              <div>
                <p className="text-[1rem] text-muted">Berätta kort vad som hänt, om du vill.</p>
                <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="Beskriv problemet" className="mt-3 w-full rounded-2xl border border-line bg-white px-3 py-2 text-[1rem] outline-none" />
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setHelp(null)} className="rounded-full border border-line bg-white py-3 font-semibold">
                    Hoppa över
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!note.trim()) return showToast("Skriv något, eller hoppa över");
                      void sendReport(note.trim()).then((sent) => {
                        if (!sent) return;
                        showToast("Tack, vi har tagit emot det");
                        setNote("");
                        setHelp(null);
                      });
                    }}
                    className="rounded-full bg-brown py-3 font-semibold text-white"
                  >
                    Skicka
                  </button>
                </div>
              </div>
            ) : null}
            {help === "detail" && issue !== "Avboka uppdraget" ? (
              <div>
                <p className="text-[1rem] text-muted">Berätta kort vad som hänt.</p>
                <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="Beskriv problemet" className="mt-3 w-full rounded-2xl border border-line bg-white px-3 py-2 text-[1rem] outline-none" />
                <button
                  type="button"
                  onClick={() => {
                    void sendReport(note.trim()).then((sent) => {
                      if (!sent) return;
                      appendChat(provider.id, { id: `report-${Date.now()}`, from: "me", text: note.trim() ? `${issue}: ${note.trim()}` : issue, time: "21:40" });
                      setHelp(null);
                      openSupportSheet(issue);
                      showToast("Rapporten är skickad");
                    });
                  }}
                  className="mt-3 w-full rounded-full bg-brown py-3 font-semibold text-white"
                >
                  Skicka rapport
                </button>
              </div>
            ) : null}
            {help === "change" ? (
              paid || finished ? (
                <p className="text-[1rem] leading-relaxed text-muted">Bokningen är betald eller klar och kan inte ändras.</p>
              ) : (
                <>
                  <p className="mb-3 text-[1rem] leading-relaxed text-muted">Föreslå en ny tid. Hjälparen godkänner ändringen.</p>
                  <label className="mb-1 block text-[0.8125rem] font-semibold" htmlFor="change-place">Adress</label>
                  <input id="change-place" value={changePlace} onChange={(event) => setChangePlace(event.target.value.slice(0, 200))} placeholder="Valfritt" className="mb-3 w-full rounded-2xl border border-line bg-white px-3 py-2 text-[1rem] outline-none" />
                  <label className="mb-1 block text-[0.8125rem] font-semibold" htmlFor="change-about">Beskrivning</label>
                  <textarea id="change-about" value={changeAbout} onChange={(event) => setChangeAbout(event.target.value.slice(0, 2000))} rows={2} placeholder="Valfritt" className="mb-2 w-full rounded-2xl border border-line bg-white px-3 py-2 text-[1rem] outline-none" />
                  <LightWhenPicker date={changeDate} time={changeTime} onDate={setChangeDate} onTime={setChangeTime} />
                  <button
                    type="button"
                    onClick={() => {
                      if (!changeDate || !changeTime) return showToast("Välj datum och tid");
                      const dateLabel = changeDate.toLocaleDateString("sv-SE", { day: "numeric", month: "short" }).replace(".", "");
                      void linkedJobId(provider.id).then((jobId) => publishCard(provider.id, {
                        kind: "booking_change",
                        date: dateLabel,
                        time: changeTime,
                        place: changePlace.trim(),
                        description: changeAbout.trim() || undefined,
                        service: jobTitle,
                        status: "pending",
                      }, jobId));
                      setHelp(null);
                      showToast("Förslag skickat");
                    }}
                    className="mt-4 h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-white"
                  >
                    Skicka förslag
                  </button>
                </>
              )
            ) : null}
          </div>
        </div>
      ) : null}
    </ChatThreadShell>
  );
}

function ChangeWhen({
  date,
  time,
  onDate,
  onTime,
  onSend,
  hint,
  submitLabel,
  dateLabel = "Datum",
}: {
  date: Date | null;
  time: string;
  onDate: (date: Date) => void;
  onTime: (time: string) => void;
  onSend: () => void;
  hint: string;
  submitLabel: string;
  dateLabel?: string;
}) {
  const [cursor, setCursor] = useState(() => new Date());
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const first = new Date(year, month, 1);
  const pad = (first.getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const label = cursor.toLocaleDateString("sv-SE", { month: "long", year: "numeric" });
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [hour, setHour] = useState(() => Number(time.split(":")[0]) || 9);
  const [minute, setMinute] = useState(() => nearestQuarter(Number(time.split(":")[1]) || 0));

  useEffect(() => {
    onTime(`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
  }, [hour, minute, onTime]);

  return (
    <div>
      {hint ? <p className="text-[1rem] text-muted">{hint}</p> : null}
      <div className="mt-2 grid grid-cols-1 gap-4">
        <div>
          <p className="mb-1 text-[1rem] font-semibold">{dateLabel}</p>
          <div className="flex items-center justify-between">
            <button type="button" aria-label="Föregående månad" onClick={() => setCursor(new Date(year, month - 1, 1))} className="grid size-11 place-items-center rounded-full bg-sand"><ChevronRight className="size-5 rotate-180" /></button>
            <p className="text-[1rem] font-semibold capitalize">{label}</p>
            <button type="button" aria-label="Nästa månad" onClick={() => setCursor(new Date(year, month + 1, 1))} className="grid size-11 place-items-center rounded-full bg-sand"><ChevronRight className="size-5" /></button>
          </div>
          <div className="mt-1 grid grid-cols-7 text-center text-[0.8125rem] font-semibold text-muted">
            {["Mån", "Tis", "Ons", "Tor", "Fre", "Lör", "Sön"].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}
          </div>
          <div className="grid grid-cols-7 text-center text-[1rem]">
            {Array.from({ length: pad }, (_, index) => <span key={`e-${index}`} />)}
            {Array.from({ length: count }, (_, index) => {
              const day = index + 1;
              const value = new Date(year, month, day);
              const past = value < today;
              const active = date?.toDateString() === value.toDateString();
              return (
                <button key={day} type="button" disabled={past} onClick={() => onDate(value)} aria-pressed={active} className={cn("mx-auto my-0.5 grid size-11 place-items-center rounded-full", active && "bg-brown font-bold text-white", past && "text-[#6B7280] line-through")}>
                  {day}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <p className="text-[1rem] font-semibold">Tid</p>
          <div className="mt-1">
            <TimeButtons hour={hour} minute={minute} onHour={setHour} onMinute={setMinute} />
          </div>
        </div>
      </div>
      <button type="button" onClick={onSend} className="mt-4 h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-white">
        {submitLabel}
      </button>
    </div>
  );
}

/** A worker's pending quote on one of my jobs, payable right here in the chat. */
function PendingOfferBar({ peerId, peerName }: { peerId: string; peerName: string }) {
  const accountId = useVelio((state) => state.accountId);
  const jobOffers = useVelio((state) => state.jobOffers);
  const openCheckout = useVelio((state) => state.openCheckout);
  const declineOffer = useVelio((state) => state.declineOffer);
  const worker = useVelio((state) => state.directory.find((person) => person.id === peerId));
  const [confirmDecline, setConfirmDecline] = useState(false);
  const found = jobOffers.find((item) => item.status === "pending" && item.ownerId === peerId && item.jobOwnerId === accountId && item.amount > 0);
  // Never offer to pay yourself (a self-offer can only exist from old test data).
  const offer = found && found.ownerId !== accountId ? found : undefined;
  const payoutReady = useOfferPayoutReady(offer?.id);
  if (!offer) return null;
  const helperPending = payoutReady === false;
  const { work, total } = quoteBreakdown(offer.amount);
  return (
    <div className="border-b border-[#FDE68A] bg-[#FFFBEB] px-4 py-3">
      <p className="flex flex-wrap items-center gap-1.5 text-[1.0625rem] font-semibold text-[#111111]">
        <span>Offert från {peerName}: {sek(work)}</span>
        <FSkattBadge show={worker?.hasFSkatt} compact />
      </p>
      {worker && worker.reviews > 0 && worker.rating > 0 ? <p className="mt-0.5 text-[1rem] font-semibold"><RatingOrNew rating={worker.rating} reviews={worker.reviews} /></p> : null}
      <p className="mt-1 text-[1rem] leading-snug text-[#4B5563]">
        Totalt {sek(total)}
      </p>
      {helperPending ? (
        <PayoutSetupNotice compact workerId={offer.ownerId} helperName={peerName} />
      ) : null}
      {confirmDecline ? (
        <div className="mt-3">
          <p className="text-[1rem] font-semibold text-[#111111]">Vill du säga nej till offerten?</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setConfirmDecline(false)} className="h-12 rounded-full border border-[#D1D5DB] bg-white text-[1rem] font-semibold text-[#111111]">Nej, gå tillbaka</button>
            <button type="button" onClick={() => { setConfirmDecline(false); declineOffer(offer.id); }} className="h-12 rounded-full bg-[#B91C1C] text-[1rem] font-semibold text-white">Ja, säg nej</button>
          </div>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
          <button type="button" disabled={helperPending} onClick={() => openCheckout(offer.id)} className="h-12 rounded-full bg-[#111111] text-[1rem] font-semibold text-white disabled:opacity-50">Godkänn och betala</button>
          <button type="button" onClick={() => setConfirmDecline(true)} className="h-12 rounded-full border border-[#D1D5DB] bg-white px-5 text-[1rem] font-semibold text-[#111111]">Avböj</button>
        </div>
      )}
    </div>
  );
}

function SyncedPeerChat({
  peerId,
  peerName,
  messages: allMessages,
  draft,
  setDraft,
  onSend,
  onClose,
}: {
  peerId: string;
  peerName: string;
  messages: ChatMsg[];
  draft: string;
  setDraft: (value: string) => void;
  onSend: () => void;
  onClose: () => void;
}) {
  const messages = useVisibleMessages(peerId, allMessages);
  const scroller = useRef<HTMLDivElement>(null);
  const showToast = useVelio((state) => state.showToast);
  const [menuOpen, setMenuOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeDate, setChangeDate] = useState<Date | null>(null);
  const [changeTime, setChangeTime] = useState("");
  const [changePlace, setChangePlace] = useState("");
  const [changeAbout, setChangeAbout] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const thread = useThreadSections(peerId, messages);
  const peerMessages = thread.section.messages.map(displayMessage);
  const peerPaid = peerMessages.some((message) => (message.card?.kind === "final_price" && message.card.status === "paid") || message.card?.kind === "paid");
  const openChange = (prefill?: RescheduleProposal) => {
    const base = defaultChangeWhen(peerMessages);
    setChangeDate(prefill?.date ?? base.date);
    setChangeTime(prefill ? prefill.time ?? "" : base.time);
    setChangeOpen(true);
  };
  const lastId = messages[messages.length - 1]?.id;
  useChatBottom(scroller, peerId, `${lastId ?? ""}:${messages.length}`);
  const waitingOffer = useVelio((state) => state.jobOffers.some((item) => item.status === "pending" && (item.ownerId === peerId || item.jobOwnerId === peerId)));
  const peerFallbackWhen = (thread.section.key ? thread.posted.find((job) => job.id === thread.section.key)?.when : undefined)
    ?? thread.posted.find((job) => job.ownerId === peerId || job.workerId === peerId)?.when;
  const initials = peerName
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <ChatThreadShell>
      <ChatHeader
        name={peerName}
        subtitle="VELIO-chatt"
        status={waitingOffer ? "Väntar på svar" : undefined}
        statusTone="muted"
        initials={initials}
        onBack={onClose}
        onCall={() => openCallSheet({ peerId, peerName })}
        onMore={() => setMenuOpen(true)}
      />
      <PendingOfferBar peerId={peerId} peerName={peerName} />
      <div ref={scroller} data-chat-scroll="" className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6 [overflow-anchor:none]">
        {messages.map((raw) => <Fragment key={raw.id}>{thread.labels.get(raw.id) ? <SectionDivider label={thread.labels.get(raw.id) ?? ""} /> : null}{(() => {
          const message = displayMessage(raw);
          if (message.text === MISSED_CALL_TEXT) {
            return <div key={message.id}><MissedCallCard time={message.time} /></div>;
          }
          if (message.card?.kind === "time_confirmation") {
            return (
              <div key={message.id}>
                <TimeConfirmationCard
                  card={message.card}
                  mine={message.from === "me"}
                  time={message.time}
                  fallbackWhen={peerFallbackWhen}
                  onAccept={() => void patchCard(peerId, message.id, { status: "confirmed" })}
                  onPropose={() => { setChangePlace(""); setChangeAbout(""); openChange(); }}
                />
              </div>
            );
          }
          if (message.card?.kind === "booking_change") {
            return (
              <div key={message.id}>
                <BookingChangeCard
                  card={message.card}
                  mine={message.from === "me"}
                  time={message.time}
                  onAccept={() => void answerBookingChange(peerId, message, "accepted")}
                  onDecline={() => void answerBookingChange(peerId, message, "declined")}
                />
              </div>
            );
          }
          if (message.card?.kind === "final_price") {
            return (
              <div key={message.id}>
                <FinalPriceMessage
                  card={message.card}
                  mine={message.from === "me"}
                  time={message.time}
                  peerId={peerId}
                  onPay={() => {
                    if (message.card?.kind !== "final_price") return;
                    const priceCard = message.card;
                    void openOfferCheckout({
                      peerId,
                      peerName,
                      title: priceCard.service,
                      when: priceCard.when,
                      amount: priceCard.amount,
                      messageId: message.id,
                      after: () => {
                        void markPriceCardPaid(peerId, message.id);
                      },
                    });
                  }}
                />
              </div>
            );
          }
          if (message.card?.kind === "on_the_way") {
            return <div key={message.id}><OnTheWayCard card={message.card} time={message.time} peerId={peerId} /></div>;
          }
          if (message.card?.kind === "cancelled") {
            return (
              <div key={message.id} className="max-w-[300px] rounded-2xl border border-[#ECEEF1] bg-white px-3.5 py-2.5 shadow-sm">
                <p className="text-[1rem] font-semibold">Jobbet avbokat</p>
                <p className="mt-0.5 text-[0.8125rem] text-[#5B6168]">Uppdraget är avbokat.</p>
              </div>
            );
          }
          if (message.card) {
            return (
            <div key={message.id}>
              <ChatCardView
                message={message}
                onDetails={() => undefined}
                onCalendar={() => undefined}
                onFollow={() => undefined}
                onPay={() => undefined}
              />
            </div>
            );
          }
          return message.text || message.unsent ? (
            <div key={message.id}>
              {message.unsent || isPlainTextMessage(message) ? (
                <TextBubble peerId={peerId} peerName={peerName} message={message} meta={message.unsent ? undefined : message.time} />
              ) : (
                <Bubble mine={message.from === "me"} text={message.text} meta={message.time} />
              )}
            </div>
          ) : null;
        })()}</Fragment>)}
      </div>
      {menuOpen ? (
        <JobMenu
          onChange={() => { setChangePlace(""); setChangeAbout(""); setMenuOpen(false); openChange(); }}
          onCancel={() => { setCancelReason(""); setMenuOpen(false); setCancelOpen(true); }}
          onBlock={() => { setMenuOpen(false); setBlockOpen(true); }}
          onClose={() => setMenuOpen(false)}
        />
      ) : null}
      {blockOpen ? <BlockSheet name={peerName} onClose={() => setBlockOpen(false)} onDone={onClose} /> : null}
      {changeOpen ? (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/25" onClick={() => setChangeOpen(false)}>
          <div className="max-h-[88%] overflow-y-auto rounded-t-[1.6rem] bg-cream px-4 pt-3 pb-6" onClick={(event) => event.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
            <h3 className="font-serif text-[1.7rem] leading-none">Ändra bokning</h3>
            <BookingChangeForm
              role="customer"
              locked={thread.section.messages.map(displayMessage).some((message) => (message.card?.kind === "final_price" && message.card.status === "paid") || message.card?.kind === "paid")}
              date={changeDate}
              time={changeTime}
              place={changePlace}
              about={changeAbout}
              onDate={setChangeDate}
              onTime={setChangeTime}
              onPlace={setChangePlace}
              onAbout={setChangeAbout}
              onClose={() => setChangeOpen(false)}
              onSend={() => {
                if (!changeDate || !changeTime) return showToast("Välj datum och tid");
                const dateLabel = changeDate.toLocaleDateString("sv-SE", { day: "numeric", month: "short" }).replace(".", "");
                void linkedJobId(peerId).then((jobId) => publishCard(peerId, {
                  kind: "booking_change",
                  date: dateLabel,
                  time: changeTime,
                  place: changePlace.trim(),
                  description: changeAbout.trim() || undefined,
                  service: "Uppdrag",
                  status: "pending",
                }, jobId));
                setChangeOpen(false);
                showToast("Förslag skickat");
              }}
            />
          </div>
        </div>
      ) : null}
      {cancelOpen ? (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/25" onClick={() => setCancelOpen(false)}>
          <div className="rounded-t-[1.6rem] bg-cream px-4 pt-3 pb-6" onClick={(event) => event.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
            <h3 className="mb-2 font-serif text-[1.7rem] leading-none">Avboka</h3>
            <CancelJobSheet
              locked={thread.section.messages.map(displayMessage).some((message) => (message.card?.kind === "final_price" && message.card.status === "paid") || message.card?.kind === "paid")}
              reason={cancelReason}
              onReason={setCancelReason}
              onClose={() => setCancelOpen(false)}
              onConfirm={() => {
                void cancelThread(peerId, cancelReason.trim());
                setCancelOpen(false);
              }}
            />
          </div>
        </div>
      ) : null}
      <JobExtras peerId={peerId} />
      <RescheduleSuggestion
        draft={draft}
        messages={peerMessages}
        enabled={!peerPaid}
        onSend={(proposal) => {
          void linkedJobId(peerId).then((jobId) => publishCard(peerId, {
            kind: "booking_change",
            date: proposal.dateLabel,
            time: proposal.time,
            place: changePlace.trim(),
            service: "Uppdrag",
            status: "pending",
          }, jobId));
          setDraft("");
          showToast("Förslag skickat");
        }}
        onOpen={(proposal) => { setChangePlace(""); setChangeAbout(""); openChange(proposal); }}
      />
      <ChatComposer draft={draft} setDraft={setDraft} onSend={onSend} />
    </ChatThreadShell>
  );
}

function WorkerChat({ onClose }: { onClose: () => void }) {
  const showToast = useVelio((state) => state.showToast);
  const appendChat = useVelio((state) => state.appendChat);
  const sendChat = useVelio((state) => state.sendChat);
  const answerRebook = useVelio((state) => state.answerRebook);
  const providerId = useVelio((state) => state.providerId);
  const peers = useVelio((state) => state.peers);
  const threadKey = providerId || "";
  const peer = threadKey ? peers[threadKey] : null;
  const marketplace = threadKey ? providerById(threadKey) : null;
  const customerIdentity = useVelio((state) => (threadKey ? state.identities[threadKey] ?? null : null));
  const chatJobId = useVelio((state) => (threadKey ? state.chatJobs[threadKey] : undefined));
  const parties = useVelio((state) => (chatJobId ? state.bookingParties[chatJobId] : undefined));
  // A paid booking shows the customer's full name (jobs/{id}/private/parties). Before that only "Anna S.".
  // VE-27: always "Förnamn E." (shared formatPublicName), also after payment; a company keeps its name.
  const customerFull = parties?.customerName || customerIdentity?.publicName || peer?.name || marketplace?.name || "";
  const customerName = (customerIdentity?.kind === "company" ? customerFull : formatPublicName(customerFull)) || "kunden";
  const allMessages = useVelio((state) => (threadKey ? state.chats[threadKey] ?? EMPTY_CHAT : EMPTY_CHAT));
  const messages = useVisibleMessages(threadKey, allMessages);
  useEffect(() => {
    if (chatJobId) void import("@/lib/firebase/identity-cloud").then((m) => m.loadBookingParties(chatJobId));
  }, [chatJobId, messages.length]);
  const tsec = useThreadSections(threadKey, messages);
  const secMessages = tsec.section.messages;
  const secKey = tsec.section.key;
  const direct = isDirectBookingKey(secKey);
  const [panel, setPanel] = useState<"time" | "price" | null>(() => (progressStep(secMessages) < 1 ? "time" : null));
  const [when, setWhen] = useState("Idag, 14:00");
  const [slotDate, setSlotDate] = useState<Date | null>(null);
  const [slotTime, setSlotTime] = useState("14:00");
  const accountId = useVelio((state) => state.accountId);
  const directory = useVelio((state) => state.directory);
  const postedJobs = useVelio((state) => state.posted);
  const jobOffers = useVelio((state) => state.jobOffers);
  const linkedOffer = direct ? undefined : jobOffers.find(
    (item) =>
      item.jobId &&
      (!secKey || item.jobId === secKey) &&
      item.status !== "declined" &&
      item.status !== "withdrawn" &&
      ((item.ownerId === accountId && item.jobOwnerId === threadKey) || (item.jobOwnerId === accountId && item.ownerId === threadKey)),
  );
  // Only the job this part of the conversation is about. Never guess another open job of the same customer.
  const linkedJob = direct
    ? undefined
    : secKey
      ? postedJobs.find((job) => job.id === secKey)
      : (linkedOffer ? postedJobs.find((job) => job.id === linkedOffer.jobId) : undefined)
        ?? postedJobs.find((job) => job.ownerId === threadKey && job.status !== "completed" && job.status !== "cancelled");
  const booked = direct ? parseBookingMessage(secMessages.find((message) => message.from === "them" && message.text && /^När: /m.test(message.text))?.text) : {};
  const ownService = direct ? ownBusiness({ accountId, directory, loggedIn: true })?.serviceId : undefined;
  const linkedPrice = normalizeJobPrice(linkedJob ?? { price: 0 });
  const jobService = serviceById(linkedJob?.serviceId ?? ownService)?.name || "Uppdrag";
  const jobPlace = linkedJob?.address || booked.place || "Plats i uppdraget";
  const hourlyJob = linkedPrice.priceType === "hourly";
  const [billHours, setBillHours] = useState("");
  const [billRate, setBillRate] = useState("");
  const [price, setPrice] = useState("");
  const [editingPrice, setEditingPrice] = useState(false);
  const [draft, setDraft] = useState("");
  useQueuedChatDraft(threadKey, setDraft);
  const [moreOpen, setMoreOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeDate, setChangeDate] = useState<Date | null>(null);
  const [changeTime, setChangeTime] = useState("");
  const openChange = (prefill?: RescheduleProposal) => {
    const base = defaultChangeWhen(secMessages, linkedJob?.when || booked.when);
    setChangeDate(prefill?.date ?? base.date);
    setChangeTime(prefill ? prefill.time ?? "" : base.time);
    setChangeOpen(true);
  };
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [etaOpen, setEtaOpen] = useState(false);
  const [etaHint, setEtaHint] = useState<number | null>(null);
  const [busyRoute, setBusyRoute] = useState(false);
  const shownMessages = secMessages.map(displayMessage);
  const enrouteLive = shownMessages.find((message) => message.card?.kind === "on_the_way" && message.from === "me" && message.card.status === "enroute" && !message.card.approximate);
  const cancelled = shownMessages.reduce((locked, message) => {
    if (message.card?.kind === "cancelled") return true;
    if (message.card?.kind === "rebook" && message.card.status === "accepted") return false;
    return locked;
  }, false);
  const step = progressStep(secMessages);
  const stages = [
    { icon: CreditCard, label: "Betald" },
    { icon: Calendar, label: "Tid" },
    { icon: Car, label: "På väg" },
    { icon: MapPin, label: "Framme" },
    { icon: Check, label: "Klar" },
  ];
  const workerPaid = shownMessages.some((message) => message.card?.kind === "paid" || (message.card?.kind === "final_price" && message.card.status === "paid"));
  const stage = jobStage({ cancelled, jobStatus: linkedJob?.status, paid: workerPaid, step });
  // Chip order follows the job stage so the next action is first and visible without scrolling.
  const actionStage = workerActionStage(shownMessages, { jobStatus: linkedJob?.status });
  const stageIndex = !workerPaid && linkedJob?.status !== "assigned" ? -1 : linkedJob?.status === "completed" || linkedJob?.status === "worker_completed" ? 4 : step >= 3 ? 3 : step >= 2 ? 2 : step >= 1 ? 1 : 0;

  const say = (text: string) => {
    sendChat(text);
  };
  const pushLocal = (message: ChatMsg) => appendChat(threadKey, message);
  const thread = useRef<HTMLDivElement>(null);
  const lastId = messages[messages.length - 1]?.id;
  useChatBottom(thread, threadKey || "worker", `${lastId ?? ""}:${messages.length}:${panel ?? ""}`);
  const initials = customerName
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  // Prefill the final price with the agreed amount: the helper's offer, otherwise the job's fixed price or budget.
  // Only while the field is still empty, so a price the helper typed is never overwritten.
  const prefillPrice =
    linkedOffer && linkedOffer.amount > 0
      ? linkedOffer.amount
      : linkedPrice.priceType === "fixed" || linkedPrice.priceType === "budget"
        ? linkedPrice.price
        : 0;
  useEffect(() => {
    if (hourlyJob || prefillPrice <= 0) return;
    setPrice((current) => (current ? current : String(prefillPrice)));
  }, [hourlyJob, prefillPrice]);

  useEffect(() => {
    if (!hourlyJob) return;
    if (!billRate && linkedPrice.price > 0) setBillRate(String(linkedPrice.price));
    if (!billHours && linkedPrice.estHours) setBillHours(String(linkedPrice.estHours));
  }, [hourlyJob, linkedPrice.price, linkedPrice.estHours, billRate, billHours]);

  const enrouteId = enrouteLive?.id ?? "";
  const enroutePoint = enrouteLive?.card?.kind === "on_the_way" && enrouteLive.card.jobLat != null ? `${enrouteLive.card.jobLat},${enrouteLive.card.jobLng}` : "";
  useEffect(() => {
    if (!enrouteId || !threadKey) return;
    let jobLat = NaN;
    let jobLng = NaN;
    if (enroutePoint) [jobLat, jobLng] = enroutePoint.split(",").map(Number);
    const key = `velio-enroute:${enrouteId}`;
    const started = Number(sessionStorage.getItem(key) || Date.now());
    sessionStorage.setItem(key, String(started));
    let stop = false;
    const tick = async () => {
      if (stop || Date.now() - started > 60 * 60 * 1000) return;
      try {
        const jobId = await linkedJobId(threadKey);
        if (!Number.isFinite(jobLat) && jobId && isCloudActive()) {
          // After a reload the card has no coordinates: use the exact address the booked worker may read.
          const { readJobAddress } = await import("@/lib/firebase/cloud");
          const exact = await readJobAddress(jobId);
          if (exact?.lat != null && exact.lng != null) [jobLat, jobLng] = [exact.lat, exact.lng];
        }
        if (!Number.isFinite(jobLat) || !Number.isFinite(jobLng)) return;
        const here = await capturePosition(12000);
        const eta = await routeEta(here, { lat: jobLat, lng: jobLng });
        // lat/lng stay on the local card only; the cloud patch strips them (see patchStructuredMessage).
        await patchCard(threadKey, enrouteId, { etaMin: eta.minutes, distanceM: eta.distanceM, lat: here.lat, lng: here.lng, jobLat, jobLng, approximate: false, status: "enroute" });
        if (jobId && isCloudActive()) {
          const { shareJobPosition } = await import("@/lib/firebase/cloud");
          await shareJobPosition(jobId, { lat: here.lat, lng: here.lng, etaMin: eta.minutes, jobLat, jobLng }).catch(() => undefined);
        }
      } catch {
        /* Keep the last position already on the card. */
      }
    };
    const id = window.setInterval(() => void tick(), 45000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [enrouteId, enroutePoint, threadKey]);

  const shareLive = async () => {
    if (!threadKey) return showToast("Öppna en chatt med kunden först");
    setBusyRoute(true);
    try {
      const here = await capturePosition(20000);
      const { coordsForArea } = await import("@/lib/velio/data");
      const jobId = await linkedJobId(threadKey);
      // Exact address is readable only once the booking is confirmed (jobs/{id}/private/address).
      let exact: { formattedAddress: string; lat?: number; lng?: number } | null = null;
      if (jobId && isCloudActive()) {
        const { readJobAddress } = await import("@/lib/firebase/cloud");
        exact = await readJobAddress(jobId);
      }
      const exactPoint = exact?.lat != null && exact.lng != null ? { lat: exact.lat, lng: exact.lng } : null;
      const job = exactPoint ?? (exact?.formattedAddress ? await geocodePlace(exact.formattedAddress) : null) ?? (await geocodePlace(jobPlace.includes(",") ? jobPlace : `${jobPlace}, Stockholm`));
      const dest = job ?? coordsForArea(jobPlace);
      const eta = await routeEta(here, dest);
      await publishCard(threadKey, {
        kind: "on_the_way",
        place: jobPlace,
        etaMin: eta.minutes,
        distanceM: eta.distanceM,
        approximate: false,
        status: "enroute",
        lat: here.lat,
        lng: here.lng,
        jobLat: dest.lat,
        jobLng: dest.lng,
      }, jobId);
      if (jobId && isCloudActive()) {
        const { shareJobPosition } = await import("@/lib/firebase/cloud");
        await shareJobPosition(jobId, { lat: here.lat, lng: here.lng, etaMin: eta.minutes, jobLat: dest.lat, jobLng: dest.lng }).catch(() => undefined);
      }
      setPanel(null);
    } catch {
      if (!linkedJob?.address) {
        showToast("Adressen finns inte på uppdraget än");
        return;
      }
      const own = ownBusiness({ accountId, directory, loggedIn: true });
      const area = own?.area || own?.areas?.[0] || "Stockholm";
      setEtaHint(await etaFromArea(area, jobPlace));
      setEtaOpen(true);
    } finally {
      setBusyRoute(false);
    }
  };

  const sendApprox = async (min: number, max?: number) => {
    if (!threadKey) return showToast("Öppna en chatt med kunden först");
    const jobId = await linkedJobId(threadKey);
    await publishCard(threadKey, {
      kind: "on_the_way",
      place: jobPlace,
      etaMin: min,
      etaMax: max,
      approximate: true,
      status: "enroute",
    }, jobId);
    setEtaOpen(false);
    setPanel(null);
  };

  const markArrived = async () => {
    if (!threadKey) return;
    const latest = useVelio.getState();
    const current = sectionOf(latest.chats[threadKey] ?? [], undefined, latest.chatJobs[threadKey]).messages.map(displayMessage).find((message) => message.card?.kind === "on_the_way" && message.card.status === "enroute");
    if (current?.card?.kind === "on_the_way") {
      await patchCard(threadKey, current.id, { status: "arrived", lat: undefined, lng: undefined });
    } else {
      await publishCard(threadKey, { kind: "on_the_way", place: jobPlace, etaMin: 0, approximate: true, status: "arrived" });
    }
    const jobId = await linkedJobId(threadKey);
    if (jobId && isCloudActive()) {
      const { shareJobPosition } = await import("@/lib/firebase/cloud");
      await shareJobPosition(jobId, null).catch(() => undefined);
    }
    showToast("Markerat som framme");
  };

  return (
    <ChatThreadShell>
      <ChatHeader
        name={customerName}
        subtitle="Kund"
        status={stage.label}
        statusTone={cancelled ? "muted" : "ok"}
        initials={initials}
        verified={customerIdentity?.verified === true}
        online={!cancelled}
        onBack={onClose}
        onCall={() => threadKey && openCallSheet({ peerId: threadKey, peerName: customerName })}
        onMore={() => { setCancelReason(""); setMoreOpen(true); }}
      />
      <CustomerCard uid={threadKey} />
      <PinnedJobStrip
        image={serviceById(linkedJob?.serviceId)?.imageThumb ?? asset("/velio/categories/annat-thumb.webp")}
        title={jobService}
        when={linkedJob?.when || booked.when || "Tid bestäms i chatten"}
        price={linkedOffer && linkedOffer.amount > 0 ? `Din offert: ${linkedOffer.amount.toLocaleString("sv-SE")} kr` : linkedJob ? jobPriceCard(linkedJob) : "Pris i chatten"}
        status={stage.label}
        tone={stage.tone}
        details={
          <>
            <p className="flex items-center gap-1.5"><MapPin className="size-3.5 shrink-0" /> {jobPlace}</p>
            <div className="flex items-start pt-2">
              {stages.map((stage, index) => {
                const Icon = stage.icon;
                const on = index <= stageIndex;
                return (
                  <div key={stage.label} className="flex min-w-0 flex-1 flex-col items-center">
                    <div className="flex w-full items-center">
                      <span className={index === 0 ? "h-px flex-1" : cn("h-px flex-1", on ? "bg-[#111111]" : "bg-[#ECEEF1]")} />
                      <span className={cn("grid size-6 shrink-0 place-items-center rounded-full border", on ? "border-[#111111] bg-[#111111] text-white" : "border-[#ECEEF1] bg-white text-[#5B6168]")}>
                        <Icon className="size-3" />
                      </span>
                      <span className={index === stages.length - 1 ? "h-px flex-1" : cn("h-px flex-1", index < stageIndex ? "bg-[#111111]" : "bg-[#ECEEF1]")} />
                    </div>
                    <p className="mt-1 text-center text-[0.8125rem] leading-tight text-[#0B0B0C]">{stage.label}</p>
                  </div>
                );
              })}
            </div>
          </>
        }
        actions={
          cancelled ? (
            <div className="col-span-2">
              <StripAction primary onClick={() => showToast("Kunden kan boka om jobbet")}>Boka om</StripAction>
            </div>
          ) : undefined
        }
      />

      <div ref={thread} data-chat-scroll="" className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6 [overflow-anchor:none]">
        {messages.map((raw) => {
          const message = displayMessage(raw);
          return (
          <div key={message.id}>
            {tsec.labels.get(raw.id) ? <SectionDivider label={tsec.labels.get(raw.id) ?? ""} /> : null}
            {message.text === MISSED_CALL_TEXT ? (
              <MissedCallCard time={message.time} />
            ) : message.card?.kind === "time_confirmation" ? (
              <TimeConfirmationCard card={message.card} mine time={message.time} fallbackWhen={linkedJob?.when || booked.when} />
            ) : message.card?.kind === "booking_change" ? (
              <BookingChangeCard
                card={message.card}
                mine={message.from === "me"}
                time={message.time}
                onAccept={() => {
                  void answerBookingChange(threadKey, message, "accepted").then(() => {
                    if (message.card?.kind === "booking_change") setWhen(`${message.card.date}, ${message.card.time}`);
                  });
                }}
                onDecline={() => void answerBookingChange(threadKey, message, "declined")}
              />
            ) : message.card?.kind === "final_price" ? (
              <FinalPriceMessage card={message.card} mine time={message.time} />
            ) : message.card?.kind === "on_the_way" ? (
              <OnTheWayCard card={message.card} time={message.time} peerId={threadKey || undefined} />
            ) : message.card?.kind === "request" ? (
              <ChatCardView
                message={message}
                onDetails={() => showToast(message.card?.kind === "request" ? message.card.about || message.card.service : "Detaljer")}
                onCalendar={() => showToast("Tid tillagd i kalendern")}
                onFollow={() => showToast("Kunden väntar")}
                onPay={() => showToast("Väntar på kundens betalning")}
              />
            ) : message.card?.kind === "rebook" ? (
              <CardShell
                icon={<Briefcase className="size-3.5" />}
                title="Ny förfrågan"
                subtitle={message.card.service}
                badge={message.card.status === "pending" ? "Väntar" : message.card.status === "accepted" ? "Godkänd" : "Nekad"}
                tone={message.card.status === "accepted" ? "ok" : message.card.status === "pending" ? "pending" : "muted"}
                time={message.time}
              >
                <div className="space-y-1">
                  <p className="text-[1rem] font-semibold text-[#0B0B0C]">{message.card.when}</p>
                  <ChatMeta icon={<MapPin className="size-3.5" />}>{message.card.place}</ChatMeta>
                  {message.card.about ? <p className="line-clamp-2 text-[0.8125rem] leading-snug text-[#5B6168]">{message.card.about}</p> : null}
                  <p className="flex justify-between border-t border-[#ECEEF1] pt-1.5 text-[0.8125rem] text-[#5B6168]"><span>Pris</span><span className="font-semibold text-[#0B0B0C]">{priceOrQuote(message.card.price)}</span></p>
                </div>
                {message.card.status === "pending" ? (
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        answerRebook(threadKey, message.id, "declined");
                        pushLocal({ id: `no-${Date.now()}`, from: "me", text: "Jag kan tyvärr inte ta jobbet.", time: "21:50" });
                        showToast("Förfrågan nekad");
                      }}
                      className="rounded-xl border border-[#ECEEF1] py-2.5 text-[1rem] font-semibold"
                    >
                      Neka
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const job = message.card?.kind === "rebook" ? message.card : null;
                        answerRebook(threadKey, message.id, "accepted");
                        pushLocal({ id: `yes-${Date.now()}`, from: "me", text: `Jag tar uppdraget: ${job?.service ?? ""} ${job?.when ?? ""}.`, time: "21:50" });
                        showToast("Förfrågan godkänd");
                      }}
                      className="rounded-xl bg-[#111111] py-2.5 text-[1rem] font-semibold text-white"
                    >
                      Godkänn
                    </button>
                  </div>
                ) : null}
              </CardShell>
            ) : message.card?.kind === "cancelled" ? (
              <CardShell icon={<Ban className="size-3.5" />} title="Jobbet avbokat" badge="Avbokad" tone="muted" time={message.time}>
                <p className="text-[0.8125rem] text-[#5B6168]">Reservera jobbet igen för att chatta med {customerName}.</p>
              </CardShell>
            ) : message.card?.kind === "paid" ? (
              <PaidConfirmationCard amountLabel={`${message.card.amount.toLocaleString("sv-SE")} kr`} mine={message.from === "me"} time={message.time} />
            ) : message.card?.kind === "reschedule" ? (
              <CardShell icon={<Calendar className="size-3.5" />} title="Ny tid föreslagen" subtitle={message.card.service} badge="Väntar" tone="pending" time={message.time}>
                <p className="text-[1rem] font-semibold text-[#0B0B0C]">{message.card.when}</p>
                <ChatMeta icon={<MapPin className="size-3.5" />}>{message.card.place}</ChatMeta>
                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => { pushLocal({ id: `no-${Date.now()}`, from: "me", text: "Jag kan tyvärr inte den tiden.", time: "21:50" }); showToast("Förfrågan avböjd"); }} className="rounded-xl border border-[#ECEEF1] py-2.5 text-[1rem] font-semibold">Avböj</button>
                  <button type="button" onClick={() => { pushLocal({ id: `yes-${Date.now()}`, from: "me", text: `Jag tar den nya tiden: ${message.card && message.card.kind === "reschedule" ? message.card.when : ""}.`, time: "21:50" }); showToast("Ny tid accepterad"); }} className="rounded-xl bg-[#111111] py-2.5 text-[1rem] font-semibold text-white">Acceptera</button>
                </div>
              </CardShell>
            ) : (
              message.unsent || isPlainTextMessage(message) ? (
                <TextBubble peerId={threadKey} peerName={customerName} message={message} meta={message.unsent ? undefined : `${message.time ?? ""}${message.from === "me" ? " ✓✓" : ""}`} />
              ) : (
              <Bubble mine={message.from === "me"} text={message.text} meta={`${message.time ?? ""}${message.from === "me" ? " ✓✓" : ""}`} />
              )
            )}
          </div>
          );
        })}
      </div>

      {cancelled ? null : <JobExtras peerId={threadKey} />}
      {cancelled ? null : (
      <>
      <div data-testid="worker-actions" data-stage={actionStage} className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-[#ECEEF1] bg-white px-3 py-2 [scrollbar-width:none]">
        {workerActionOrder(actionStage).map((id, index) => {
          const primary = index === 0;
          if (id === "time") return <WorkerAction key={id} icon={Calendar} label={workerTimeLabel(actionStage)} primary={primary} active={panel === "time"} onClick={() => setPanel(panel === "time" ? null : "time")} />;
          if (id === "route") return <WorkerAction key={id} icon={Car} label="Jag är på väg" primary={primary} active={Boolean(enrouteLive)} busy={busyRoute} onClick={() => { if (!busyRoute) void shareLive(); }} />;
          if (id === "arrived") return <WorkerAction key={id} icon={MapPin} label="Jag är framme" primary={primary} active={step >= 3} onClick={() => void markArrived()} />;
          return <WorkerAction key={id} icon={Receipt} label="Skicka pris" primary={primary} active={panel === "price"} onClick={() => setPanel(panel === "price" ? null : "price")} />;
        })}
      </div>

      {panel === "time" ? (
        <div className="mx-3 mb-2 max-h-[45dvh] shrink-0 overflow-y-auto rounded-2xl border border-[#ECEEF1] bg-white p-3 shadow-sm">
          <div className="mb-2 flex items-start gap-2">
            <span className="grid size-9 place-items-center rounded-full border border-line"><Calendar className="size-4" /></span>
            <span>
              <span className="block font-semibold">Bekräfta tid</span>
              <span className="block text-[1rem] text-muted">Välj datum och tid.</span>
            </span>
          </div>
          <ChangeWhen
            date={slotDate}
            time={slotTime}
            onDate={setSlotDate}
            onTime={setSlotTime}
            hint=""
            submitLabel="Skicka bekräftelse"
            onSend={() => {
              if (!slotDate || !slotTime) return showToast("Välj datum och tid");
              const label = `${slotDate.toLocaleDateString("sv-SE", { day: "numeric", month: "short" }).replace(".", "")}, ${slotTime}`;
              setWhen(label);
              const dateLabel = slotDate.toLocaleDateString("sv-SE", { day: "numeric", month: "short" }).replace(".", "");
              void linkedJobId(threadKey).then((jobId) => publishCard(threadKey, {
                kind: "time_confirmation",
                date: dateLabel,
                time: slotTime,
                place: jobPlace,
                service: jobService,
                status: "waiting",
              }, jobId));
              setPanel(null);
              showToast("Bekräftelse skickad");
            }}
          />
        </div>
      ) : null}

      {panel === "price" ? (
        <div className="mx-3 mb-2 max-h-[50dvh] shrink-0 overflow-y-auto">
          <FinalPriceCard
            amount={hourlyJob ? Math.round((Number(billHours.replace(",", ".")) || 0) * (Number(billRate) || 0)) : Number(price) || 0}
            service={jobService}
            hours={hoursBetween(when)}
            when={when}
            place={jobPlace}
            hourly={hourlyJob}
            hoursValue={billHours}
            rateValue={billRate}
            onHours={setBillHours}
            onRate={setBillRate}
            editing={editingPrice}
            price={price}
            onPrice={setPrice}
            onEdit={() => setEditingPrice(!editingPrice)}
            onSend={() => {
              const hours = Number(billHours.replace(",", "."));
              const rate = Number(billRate);
              const amount = hourlyJob ? Math.round(hours * rate) : Number(price);
              if (!amount) return showToast(hourlyJob ? "Fyll i timmar och timpris" : "Ange ett slutpris");
              // Only the helper sends a price. In a chat where I am the customer, a price card would show me my own "Betala".
              if (chatRoleForPeer(threadKey, accountId || "", { offers: jobOffers }) === "customer") {
                return showToast("Bara hjälparen kan skicka ett pris i den här chatten.");
              }
              // The customer pays the amount of the worker's offer. Keep the offer and the price card the same.
              if (linkedOffer && linkedOffer.status === "accepted" && linkedOffer.amount !== amount) {
                return showToast("Priset är redan godkänt. Använd Tillägg för mer.");
              }
              if (linkedJob && isCloudActive() && (!linkedOffer || (linkedOffer.status === "pending" && linkedOffer.amount !== amount))) {
                const ownerId = linkedJob.ownerId || threadKey;
                void import("@/lib/firebase/cloud").then(({ replaceCloudOffer }) =>
                  replaceCloudOffer(linkedOffer?.id ?? "", {
                    jobId: linkedJob.id,
                    jobOwnerId: ownerId,
                    amount,
                    message: `Nytt pris: ${amount.toLocaleString("sv-SE")} kr.`,
                  }),
                ).catch(async (error: unknown) => {
                  const { cloudErrorSv } = await import("@/lib/firebase/cloud");
                  showToast(cloudErrorSv(error));
                });
              }
              void linkedJobId(threadKey).then((jobId) => publishCard(threadKey, {
                kind: "final_price",
                service: jobService,
                amount,
                when,
                place: jobPlace,
                status: "waiting",
                ...(hourlyJob ? { hours, rate } : {}),
              }, jobId));
              setPanel(null);
              showToast("Pris skickat till kunden");
            }}
          />
        </div>
      ) : null}
      </>
      )}

      {cancelled ? (
        <p className="px-4 py-4 text-center text-[1rem]">Reservera jobbet igen för att chatta med {customerName}.</p>
      ) : (
      <>
      <RescheduleSuggestion
        draft={draft}
        messages={secMessages}
        fallbackWhen={linkedJob?.when || booked.when}
        enabled={step < 4}
        onSend={(proposal) => {
          void linkedJobId(threadKey).then((jobId) => publishCard(threadKey, {
            kind: "booking_change",
            date: proposal.dateLabel,
            time: proposal.time,
            place: "",
            service: jobService,
            status: "pending",
          }, jobId));
          setDraft("");
          showToast("Förslag skickat");
        }}
        onOpen={(proposal) => openChange(proposal)}
      />
      <ChatComposer
        draft={draft}
        setDraft={setDraft}
        onSend={() => {
          if (!draft.trim()) return;
          say(draft.trim());
          setDraft("");
        }}
      />
      </>
      )}
      {moreOpen ? (
        <JobMenu
          onChange={() => { setMoreOpen(false); openChange(); }}
          onCancel={() => { setCancelReason(""); setMoreOpen(false); setCancelOpen(true); }}
          onBlock={() => { setMoreOpen(false); setBlockOpen(true); }}
          onClose={() => setMoreOpen(false)}
        />
      ) : null}
      {blockOpen ? <BlockSheet name={customerName} onClose={() => setBlockOpen(false)} onDone={onClose} /> : null}
      {changeOpen ? (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/25" onClick={() => setChangeOpen(false)}>
          <div className="max-h-[88%] overflow-y-auto rounded-t-[1.6rem] bg-cream px-4 pt-3 pb-6" onClick={(event) => event.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
            <h3 className="font-serif text-[1.7rem] leading-none">Ändra bokning</h3>
            <BookingChangeForm
              role="worker"
              locked={step >= 4}
              date={changeDate}
              time={changeTime}
              onDate={setChangeDate}
              onTime={setChangeTime}
              onClose={() => setChangeOpen(false)}
              onSend={() => {
                if (!changeDate || !changeTime) return showToast("Välj datum och tid");
                const dateLabel = changeDate.toLocaleDateString("sv-SE", { day: "numeric", month: "short" }).replace(".", "");
                void linkedJobId(threadKey).then((jobId) => publishCard(threadKey, {
                  kind: "booking_change",
                  date: dateLabel,
                  time: changeTime,
                  place: "",
                  service: jobService,
                  status: "pending",
                }, jobId));
                setChangeOpen(false);
                showToast("Förslag skickat");
              }}
            />
          </div>
        </div>
      ) : null}
      {cancelOpen ? (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/25" onClick={() => setCancelOpen(false)}>
          <div className="rounded-t-[1.6rem] bg-cream px-4 pt-3 pb-6" onClick={(event) => event.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
            <h3 className="font-serif text-[1.7rem] leading-none">Avboka</h3>
            <CancelJobSheet
              locked={step >= 4}
              reason={cancelReason}
              onReason={setCancelReason}
              onClose={() => setCancelOpen(false)}
              onConfirm={() => {
                void cancelThread(threadKey, cancelReason.trim());
                setCancelOpen(false);
              }}
            />
          </div>
        </div>
      ) : null}
      {etaOpen ? (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/25" onClick={() => setEtaOpen(false)}>
          <div className="rounded-t-[1.6rem] bg-cream px-4 pt-3 pb-6" onClick={(event) => event.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
            <h3 className="font-serif text-[1.7rem] leading-none">Ungefärlig tid</h3>
            <p className="mt-2 text-[1rem] leading-relaxed text-muted">Välj ungefär hur lång tid det tar.</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {etaHint ? (
                <button type="button" onClick={() => void sendApprox(Math.max(5, etaHint - 5), etaHint + 5)} className="col-span-2 rounded-full border border-line bg-white py-3 text-[1rem] font-semibold">
                  Ungefär {etaHint} min från ditt område
                </button>
              ) : null}
              <button type="button" onClick={() => void sendApprox(5, 10)} className="rounded-full bg-brown py-3 text-[1rem] font-semibold text-white">5–10 min</button>
              <button type="button" onClick={() => void sendApprox(10, 20)} className="rounded-full bg-brown py-3 text-[1rem] font-semibold text-white">10–20 min</button>
              <button type="button" onClick={() => void sendApprox(20, 30)} className="rounded-full bg-brown py-3 text-[1rem] font-semibold text-white">20–30 min</button>
              <button type="button" onClick={() => void sendApprox(30)} className="rounded-full bg-brown py-3 text-[1rem] font-semibold text-white">30+ min</button>
            </div>
            <button type="button" onClick={() => setEtaOpen(false)} className="mt-3 w-full rounded-full border border-line bg-white py-3 font-semibold">Avbryt</button>
          </div>
        </div>
      ) : null}
    </ChatThreadShell>
  );
}

/** Asks once, then blocks. The rules stop the person from writing to you; the app hides their chat, offers and jobs. */
function BlockSheet({ name, onClose, onDone }: { name: string; onClose: () => void; onDone: () => void }) {
  const showToast = useVelio((state) => state.showToast);
  const providerId = useVelio((state) => state.providerId);
  const [busy, setBusy] = useState(false);
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end bg-black/25" onClick={onClose}>
      <div className="rounded-t-[1.6rem] bg-cream px-4 pt-3 pb-6" onClick={(event) => event.stopPropagation()}>
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
        <h3 className="font-serif text-[1.7rem] leading-none">Blockera {name}?</h3>
        <p className="mt-3 text-[1rem] leading-snug text-muted">Ni kan inte skriva till varandra.</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="rounded-full border border-line bg-white py-3 font-semibold">
            Avbryt
          </button>
          <button
            type="button"
            disabled={busy || !providerId}
            onClick={async () => {
              if (!providerId) return;
              setBusy(true);
              try {
                const { blockUser } = await import("@/lib/firebase/cloud");
                await blockUser(providerId);
                showToast("Blockerad");
                onDone();
              } catch (error) {
                const { cloudErrorSv } = await import("@/lib/firebase/cloud");
                showToast(cloudErrorSv(error));
                setBusy(false);
              }
            }}
            className="rounded-full bg-red-800 py-3 font-semibold text-white disabled:opacity-60"
          >
            Blockera
          </button>
        </div>
      </div>
    </div>
  );
}

function JobMenu({ onChange, onCancel, onBlock, onClose }: { onChange: () => void; onCancel: () => void; onBlock: () => void; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/25" onClick={onClose}>
      <div className="rounded-t-[1.6rem] bg-cream px-4 pt-3 pb-6" onClick={(event) => event.stopPropagation()}>
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
        <div className="overflow-hidden rounded-[1.2rem] border border-line bg-white">
          <button type="button" onClick={onChange} className="flex w-full items-center gap-3 px-3 py-3.5 text-left">
            <Calendar className="size-5" strokeWidth={1.6} />
            <span className="flex-1 text-[1rem]">Ändra bokning</span>
            <ChevronRight className="size-4 text-muted" />
          </button>
          <button type="button" onClick={onCancel} className="flex w-full items-center gap-3 border-t border-line px-3 py-3.5 text-left text-red-800">
            <Ban className="size-5" strokeWidth={1.6} />
            <span className="flex-1 text-[1rem] font-semibold">Avboka</span>
          </button>
          <button type="button" onClick={onBlock} className="flex w-full items-center gap-3 border-t border-line px-3 py-3.5 text-left">
            <UserX className="size-5" strokeWidth={1.6} />
            <span className="flex-1 text-[1rem]">Blockera</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function BookingChangeForm({
  role,
  locked,
  date,
  time,
  place,
  about,
  onDate,
  onTime,
  onPlace,
  onAbout,
  onClose,
  onSend,
}: {
  role: "customer" | "worker";
  locked: boolean;
  date: Date | null;
  time: string;
  place?: string;
  about?: string;
  onDate: (date: Date) => void;
  onTime: (time: string) => void;
  onPlace?: (value: string) => void;
  onAbout?: (value: string) => void;
  onClose: () => void;
  onSend: () => void;
}) {
  if (locked) {
    return <p className="mt-2 text-[1rem] leading-relaxed text-muted">Bokningen är betald eller klar och kan inte ändras.</p>;
  }
  return (
    <div className="mt-2">
      <p className="text-[1rem] leading-relaxed text-muted">
        {role === "customer"
          ? "Föreslå en ny tid. Hjälparen godkänner ändringen."
          : "Föreslå en ny tid. Kunden godkänner ändringen."}
      </p>
      {role === "customer" ? (
        <>
          <label className="mt-3 mb-1 block text-[0.8125rem] font-semibold" htmlFor="peer-change-place">Adress</label>
          <input id="peer-change-place" value={place ?? ""} onChange={(event) => onPlace?.(event.target.value.slice(0, 200))} placeholder="Valfritt" className="w-full rounded-2xl border border-line bg-white px-3 py-2 text-[1rem] outline-none" />
          <label className="mt-3 mb-1 block text-[0.8125rem] font-semibold" htmlFor="peer-change-about">Beskrivning</label>
          <textarea id="peer-change-about" value={about ?? ""} onChange={(event) => onAbout?.(event.target.value.slice(0, 2000))} rows={2} placeholder="Valfritt" className="w-full rounded-2xl border border-line bg-white px-3 py-2 text-[1rem] outline-none" />
        </>
      ) : null}
      <LightWhenPicker date={date} time={time} onDate={onDate} onTime={onTime} />
      <button type="button" onClick={onSend} className="mt-4 h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-white">
        Skicka förslag
      </button>
      <button type="button" onClick={onClose} className="mt-2 w-full rounded-full border border-line bg-white py-3 font-semibold">Avbryt</button>
    </div>
  );
}

function CancelJobSheet({
  locked,
  isCustomer = false,
  reason,
  onReason,
  onClose,
  onConfirm,
}: {
  locked: boolean;
  isCustomer?: boolean;
  reason: string;
  onReason: (value: string) => void;
  onClose: () => void;
  onConfirm: (keepOpen: boolean) => void;
}) {
  return (
    <div>
      <p className="text-[1rem] leading-relaxed text-muted">
        {locked
          ? `Betalda uppdrag avbokas via ${SUPPORT_EMAIL}.`
          : isCustomer
            ? "Vill du ta bort uppdraget helt, eller låta det ligga kvar på sidan för andra hjälpare? Den tilldelade hjälparen meddelas."
            : "Den andra parten får ett meddelande."}
      </p>
      {locked ? null : (
        <textarea
          value={reason}
          onChange={(event) => onReason(event.target.value.slice(0, 500))}
          rows={3}
          placeholder="Anledning, valfritt"
          className="mt-3 w-full rounded-2xl border border-line bg-white px-3 py-2 text-[1rem] outline-none"
        />
      )}
      {locked ? (
        <div className="mt-4">
          <button type="button" onClick={onClose} className="w-full rounded-full border border-line bg-white py-3 font-semibold">
            Stäng
          </button>
        </div>
      ) : isCustomer ? (
        <div className="mt-4 space-y-2">
          <button type="button" onClick={() => onConfirm(true)} className="w-full rounded-full bg-[#111111] py-3 font-semibold text-white">
            Behåll uppdraget på sidan
          </button>
          <button type="button" onClick={() => onConfirm(false)} className="w-full rounded-full bg-red-800 py-3 font-semibold text-white">
            Ta bort uppdraget
          </button>
          <button type="button" onClick={onClose} className="w-full rounded-full border border-line bg-white py-3 font-semibold">
            Avbryt
          </button>
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="rounded-full border border-line bg-white py-3 font-semibold">
            Avbryt
          </button>
          <button type="button" onClick={() => onConfirm(false)} className="rounded-full bg-red-800 py-3 font-semibold text-white">
            Avboka uppdrag
          </button>
        </div>
      )}
    </div>
  );
}

function hoursBetween(when: string) {
  const match = when.match(/(\d{2}):\d{2}\s*[–-]\s*(\d{2}):\d{2}/);
  if (!match) return "2 timmar";
  const hours = Number(match[2]) - Number(match[1]);
  if (hours <= 0) return "2 timmar";
  return hours === 1 ? "1 timme" : `${hours} timmar`;
}

function FinalPriceCard({
  amount,
  service,
  hourly,
  hoursValue,
  rateValue,
  onHours,
  onRate,
  price,
  onPrice,
  onSend,
}: {
  amount: number;
  service: string;
  hours: string;
  when: string;
  place: string;
  sent?: boolean;
  quiet?: boolean;
  editing?: boolean;
  price?: string;
  onPrice?: (value: string) => void;
  onEdit?: () => void;
  onSend?: () => void;
  hourly?: boolean;
  hoursValue?: string;
  rateValue?: string;
  onHours?: (value: string) => void;
  onRate?: (value: string) => void;
}) {
  // Slim panel: the price is typed directly (prefilled with the offer), one line with what the customer pays, one button.
  const customer = quoteBreakdown(amount);
  return (
    <div data-testid="final-price-panel" className="rounded-2xl border border-[#ECEEF1] bg-white px-3 py-2.5 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#111111] text-white"><Coins className="size-3.5" /></span>
        <span className="shrink-0 text-[1rem] leading-tight font-semibold">Slutpris</span>
        <span className="min-w-0 flex-1 truncate text-[0.8125rem] leading-tight text-[#5B6168]">{service}</span>
      </div>
      {hourly ? (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="text-[0.8125rem] font-semibold text-muted">
            Antal timmar
            <input value={hoursValue} inputMode="decimal" onChange={(event) => onHours?.(event.target.value.replace(/[^\d.,]/g, "").slice(0, 5))} className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-lg font-semibold text-ink outline-none" />
          </label>
          <label className="text-[0.8125rem] font-semibold text-muted">
            Timpris
            <input value={rateValue} inputMode="numeric" onChange={(event) => onRate?.(event.target.value.replace(/\D/g, "").slice(0, 6))} className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-lg font-semibold text-ink outline-none" />
          </label>
        </div>
      ) : (
        <label className="mt-2 flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 focus-within:border-[#111111]">
          <span className="sr-only">Slutpris i kronor</span>
          <input
            value={price ?? ""}
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder="Ange ett pris"
            aria-label="Slutpris i kronor"
            onChange={(event) => onPrice?.(event.target.value.replace(/\D/g, "").slice(0, 7))}
            className="min-w-0 flex-1 bg-transparent text-xl font-semibold outline-none"
          />
          <span className="text-[1rem] font-semibold text-[#5B6168]">kr</span>
        </label>
      )}
      <p className="mt-1.5 text-[0.8125rem] text-[#6B7280]">
        {amount > 0 ? `Kunden betalar ${sek(customer.total)} inkl. serviceavgift ${sek(customer.fee)}` : "Plus serviceavgift."}
      </p>
      <button type="button" onClick={onSend} className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#111111] py-2.5 text-[1rem] font-semibold text-white active:opacity-90">
        <Send className="size-4" /> Skicka pris till kund
      </button>
    </div>
  );
}

function TimeConfirmedCard({ when, place, time }: { when: string; place: string; service: string; time: string }) {
  const showToast = useVelio((state) => state.showToast);
  const clock = when.match(/(\d{1,2}:\d{2})\s*$/)?.[1] ?? "";
  const date = clock ? when.replace(/,?\s*\d{1,2}:\d{2}\s*$/, "") : when;
  return (
    <CardShell icon={<Check className="size-3.5" strokeWidth={3} />} title="Tid bekräftad" badge="Bekräftad" tone="ok" mine time={time}>
      <div className="space-y-1">
        <p className="text-[1rem] font-semibold text-[#0B0B0C]">{[date, clock].filter(Boolean).join(", ")}</p>
        <ChatMeta icon={<MapPin className="size-3.5" />}>{place}</ChatMeta>
      </div>
      <button type="button" onClick={() => showToast("Tid tillagd i kalendern")} className="mt-2.5 w-full rounded-xl border border-[#ECEEF1] py-2.5 text-[1rem] font-semibold active:bg-[#F3F4F6]">
        Lägg i kalender
      </button>
    </CardShell>
  );
}

function WorkerAction({ icon: Icon, label, active, primary, busy, onClick }: { icon: LucideIcon; label: string; active?: boolean; primary?: boolean; busy?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-busy={busy || undefined}
      disabled={busy}
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[0.8125rem] font-semibold whitespace-nowrap transition-colors disabled:opacity-60",
        primary ? "border-[#111111] bg-[#111111] text-white" : "border-[#ECEEF1] bg-white text-[#0B0B0C] active:bg-[#F3F4F6]",
      )}
    >
      <Icon className="size-4 shrink-0" strokeWidth={2} />
      <span>{label}</span>
    </button>
  );
}

function ChatCardView({
  message,
  onDetails,
  onCalendar,
  onFollow,
  onPay,
  onAnswerTake,
}: {
  message: ChatMsg;
  onDetails: () => void;
  onCalendar: () => void;
  onFollow: () => void;
  onPay: () => void;
  onAnswerTake?: (status: "accepted" | "declined") => void;
}) {
  const card = message.card;
  if (!card) return null;
  const takePending = card.kind === "request" && card.intent === "take" && (card.status ?? "pending") === "pending";
  const takeDone = card.kind === "request" && card.intent === "take" && card.status && card.status !== "pending";
  const action =
    card.kind === "request"
      ? { label: "Visa detaljer", onClick: onDetails }
      : card.kind === "confirmed"
        ? { label: "Lägg i kalender", onClick: onCalendar }
        : card.kind === "enroute"
          ? { label: "Följ min resa", onClick: onFollow }
          : { label: "Gå till betalning", onClick: onPay };
  const title = card.kind === "request" ? "Bokningsförfrågan" : card.kind === "confirmed" ? "Tid bekräftad" : card.kind === "enroute" ? "På väg" : "Jobb slutfört";
  const Icon = card.kind === "done" ? ClipboardCheck : card.kind === "enroute" ? Navigation : Calendar;

  const mine = message.from === "me";
  const ok = card.kind === "confirmed" || card.kind === "done" || (card.kind === "request" && card.status === "accepted");
  const badge = takeDone ? (card.status === "accepted" ? "Godkänd" : "Avböjd") : takePending ? "Väntar" : undefined;

  return (
    <CardShell
      icon={<Icon className="size-3.5" />}
      title={title}
      subtitle={card.kind === "request" || card.kind === "done" ? card.service : undefined}
      badge={badge}
      tone={ok ? "ok" : takeDone ? "muted" : "pending"}
      mine={mine}
      time={message.time}
    >
      {card.kind === "request" ? (
        <div className="space-y-1">
          <p className="text-[1rem] font-semibold text-[#0B0B0C]">{card.when}</p>
          <ChatMeta icon={<MapPin className="size-3.5" />}>{card.place}</ChatMeta>
          {card.about ? <p className="line-clamp-2 text-[0.8125rem] leading-snug text-[#5B6168]">{card.about}</p> : null}
          <p className="flex justify-between border-t border-[#ECEEF1] pt-1.5 text-[0.8125rem] text-[#5B6168]"><span>Pris (estimat)</span><span className="font-semibold text-[#0B0B0C]">{priceOrQuote(card.price)}</span></p>
        </div>
      ) : null}
      {card.kind === "confirmed" ? (
        <div className="space-y-1">
          <p className="text-[1rem] font-semibold text-[#0B0B0C]">{[card.date, card.time].filter(Boolean).join(", ")}</p>
          <ChatMeta icon={<MapPin className="size-3.5" />}>{card.place}</ChatMeta>
        </div>
      ) : null}
      {card.kind === "enroute" ? (
        <div>
          <p className="text-[0.8125rem] text-[#5B6168]">Beräknad ankomst <span className="font-semibold text-[#0B0B0C]">{card.eta}</span></p>
          <div className="relative mt-2 h-28 overflow-hidden rounded-xl">
            <img src={asset("/velio/map-stockholm.jpg")} alt="" className="h-full w-full object-cover" />
            <MapPin className="absolute top-1/2 left-1/2 size-7 -translate-x-1/2 -translate-y-full fill-[#111111] text-white" />
          </div>
        </div>
      ) : null}
      {card.kind === "done" ? (
        <div className="space-y-1">
          {card.desc ? <p className="line-clamp-2 text-[0.8125rem] leading-snug text-[#5B6168]">{card.desc}</p> : null}
          <p className="flex justify-between border-t border-[#ECEEF1] pt-1.5 text-[1rem] font-bold text-[#0B0B0C]"><span>Pris</span><span>{priceOrQuote(card.price)}</span></p>
        </div>
      ) : null}
      {takeDone ? null : (
        <button
          type="button"
          onClick={action.onClick}
          className={cn(
            "mt-2.5 w-full rounded-xl py-2.5 text-[1rem] font-semibold",
            card.kind === "done" ? "bg-[#111111] text-white active:opacity-90" : "border border-[#ECEEF1] bg-white text-[#0B0B0C] active:bg-[#F3F4F6]",
          )}
        >
          {action.label}
        </button>
      )}
    </CardShell>
  );
}

export function PaySheet() {
  // Payments only ever go through Stripe's own payment sheet (PaymentSheet). No home-made card form, no cash.
  const setSheet = useVelio((state) => state.setSheet);
  const providerId = useVelio((state) => state.providerId);
  const provider = providerById(providerId);
  const first = provider ? shownName(provider) || "hjälparen" : "hjälparen";
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end bg-black/30" onClick={() => setSheet("chat")}>
      <div role="dialog" aria-label="Betala" className="sheet-in rounded-t-[1.7rem] bg-paper px-5 pt-3 pb-8 shadow-soft" onClick={(event) => event.stopPropagation()}>
        <div className="mx-auto mb-4 h-[3px] w-9 rounded-full bg-line" />
        <h2 className="font-serif text-[1.8rem] font-medium">Betala</h2>
        <p className="mt-3 text-[1rem] leading-snug text-ink">Du kan betala när {first} har skickat ett pris i chatten.</p>
        <button type="button" onClick={() => setSheet("chat")} className="mt-5 h-12 w-full rounded-full bg-brown text-[1rem] font-semibold text-white">
          Tillbaka till chatten
        </button>
      </div>
    </div>
  );
}

export function RateSheet() {
  const providerId = useVelio((state) => state.providerId);
  const bookings = useVelio((state) => state.bookings);
  const setSheet = useVelio((state) => state.setSheet);
  const submitReview = useVelio((state) => state.submitReview);
  const provider = providerById(providerId);
  const service = provider ? serviceById(provider.serviceId) : null;
  const booking = bookings.find((item) => item.providerId === providerId && item.status !== "done") ?? bookings.find((item) => item.providerId === providerId);
  const price = booking?.cost ?? provider?.price ?? 0;
  const [stars, setStars] = useState(5);
  const [tipKey, setTipKey] = useState<"10" | "15" | "20" | "custom">("15");
  const [custom, setCustom] = useState("");
  const tips = [
    { key: "10" as const, label: "10 %", amount: Math.round(price * 0.1) },
    { key: "15" as const, label: "15 %", amount: Math.round(price * 0.15) },
    { key: "20" as const, label: "20 %", amount: Math.round(price * 0.2) },
  ];
  const tip = tipKey === "custom" ? Math.max(0, Number(custom) || 0) : (tips.find((item) => item.key === tipKey)?.amount ?? 0);

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-black/20">
      <div className="h-16 shrink-0" />
      <div role="dialog" aria-label="Betygsätt arbetet" className="sheet-in flex min-h-0 flex-1 flex-col rounded-t-[1.7rem] bg-cream">
        <div className="flex items-center gap-3 px-4 py-4">
          <button type="button" aria-label="Stäng" onClick={() => setSheet("chat")} className="grid size-8 place-items-center">
            ×
          </button>
          <h2 className="flex-1 text-center text-lg font-semibold">Betygsätt arbetet</h2>
          <span className="size-8" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
          <div className="flex items-center gap-3">
            {provider ? (
              <HelperAvatar
                provider={provider}
                photo={provider.photo}
                className="size-14 rounded-full"
                imgClassName="size-14 rounded-full object-cover"
                fallback={<span className="grid size-14 place-items-center rounded-full bg-sand font-semibold">{provider.initials}</span>}
              />
            ) : (
              <span className="grid size-14 place-items-center rounded-full bg-sand font-semibold" />
            )}
            <div>
              <div className="flex items-center gap-1 text-lg font-semibold">
                {provider?.name}
                <span className={cn("contents", isGoldActive(provider) && "velio-guldram")}><BadgeCheck className="velio-guldram-check size-4 fill-gold text-[#f7f3ee]" /></span>
              </div>
              <p className="text-[1rem] text-muted">{service?.name}</p>
            </div>
          </div>
          <div className="mt-6 flex justify-center gap-2">
            {Array.from({ length: 5 }, (_, index) => (
              <button key={index} type="button" aria-label={`${index + 1} stjärnor`} onClick={() => setStars(index + 1)}>
                <Star className={index < stars ? "size-9 fill-gold text-gold" : "size-9 text-gold"} />
              </button>
            ))}
          </div>
          {DEMO_TIP_PICKERS ? (
          <>
          <p className="mt-5 font-semibold">Lägg till dricks (valfritt)</p>
          <div className="mt-3 grid grid-cols-4 gap-2">
            {tips.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTipKey(item.key)}
                className={tipKey === item.key ? "rounded-2xl border-2 border-gold bg-sand py-2 text-center" : "rounded-2xl border border-line bg-white py-2 text-center"}
              >
                <span className="block text-[1rem] font-semibold">{item.label}</span>
                <span className="text-[0.8125rem] text-muted">{kr(item.amount)}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setTipKey("custom")}
              className={tipKey === "custom" ? "rounded-2xl border-2 border-gold bg-sand py-2 text-center text-[1rem] font-semibold" : "rounded-2xl border border-line bg-white py-2 text-center text-[1rem] font-semibold"}
            >
              Eget
              <span className="block text-[0.8125rem] font-normal text-muted">belopp</span>
            </button>
          </div>
          {tipKey === "custom" ? (
            <input
              inputMode="numeric"
              value={custom}
              onChange={(event) => setCustom(event.target.value.replace(/[^\d]/g, ""))}
              placeholder="Belopp i kr"
              className="mt-3 w-full rounded-2xl border border-line bg-white px-4 py-3 outline-none"
            />
          ) : null}
          </>
          ) : null}
        </div>
        <div className="px-4 pb-5">
          <button type="button" onClick={() => submitReview(stars, DEMO_TIP_PICKERS ? tip : 0)} className="h-12 w-full rounded-full bg-bronze font-semibold text-white">
            {DEMO_TIP_PICKERS ? "Skicka betyg & dricks" : "Skicka betyg"}
          </button>
        </div>
      </div>
    </div>
  );
}

type BookPlace = { key: string; label: string; line: string };

/**
 * Draft of the "Beskriv ditt jobb" sheet. Kept outside the component so that if the sheet is ever
 * left for another screen (e.g. the address page) and reopened on return, everything typed is kept.
 */
let bookDraftMemory: { providerId: string | null; note: string; when: (typeof whenOptions)[number]; place: BookPlace | null } | null = null;

export function BookSheet() {
  const providerId = useVelio((state) => state.providerId);
  const closeSheet = useVelio((state) => state.closeSheet);
  const confirmBook = useVelio((state) => state.confirmBook);
  const addresses = useVelio((state) => state.addresses);
  const provider = providerById(providerId);
  const bookOffer = useVelio((state) => state.bookOffer);
  const idVerified = useVelio((state) => state.idVerified);
  const idMethod = useVelio((state) => state.idMethod);
  const draft = bookDraftMemory && bookDraftMemory.providerId === providerId ? bookDraftMemory : null;
  const [note, setNote] = useState(draft?.note ?? "");
  const [when, setWhen] = useState<(typeof whenOptions)[number]>(draft?.when ?? whenOptions[0]);
  const primary = addresses.find((item) => item.primary) ?? addresses[0];
  const [place, setPlace] = useState<BookPlace | null>(
    draft?.place ?? (primary ? { key: `saved:${primary.id}`, label: primary.label, line: primary.line } : null),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [entering, setEntering] = useState(false);
  const [otherPicked, setOtherPicked] = useState<AddressHit | null>(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState("");
  const [locateFailure, setLocateFailure] = useState<LocationFailure | null>(null);
  useEffect(() => {
    bookDraftMemory = { providerId, note, when, place };
  }, [providerId, note, when, place]);
  if (!provider) return null;
  const service = serviceById(provider.serviceId);
  const first = shownName(provider);

  const choose = (next: BookPlace) => {
    if (next.key === "current" || next.key === "other") useVelio.getState().rememberAddress({ line: next.line });
    setPlace(next);
    setPickerOpen(false);
    setEntering(false);
    setOtherPicked(null);
    setLocateError("");
  };
  const useCurrentLocation = () => {
    setLocating(true);
    setLocateError("");
    setLocateFailure(null);
    void resolveCurrentLocation()
      .then((current) => {
        choose({ key: "current", label: "Nuvarande plats", line: current.label });
        useVelio.getState().showToast(`Plats: ${current.label}`);
      })
      .catch((error: unknown) => {
        setLocateError(locationErrorSv(error));
        setLocateFailure(locationFailure(error));
      })
      .finally(() => setLocating(false));
  };
  const discardDraft = () => {
    bookDraftMemory = null;
    closeSheet();
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end bg-ink/45" onClick={discardDraft}>
      <div
        role="dialog"
        aria-label={service?.name ?? "Boka"}
        className="sheet-in max-h-[88%] overflow-y-auto rounded-t-[1.7rem] bg-paper px-5 pt-2.5 pb-6 shadow-soft"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-[3px] w-9 rounded-full bg-line" />
        <h2 className="font-serif text-[1.85rem] leading-none font-semibold tracking-tight">{bookOffer?.name ?? "Beskriv ditt jobb"}</h2>
        <p className="mt-1.5 text-[1rem] text-muted">
          {provider.name} · {provider.area}
        </p>
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={1000}
          aria-label={bookOffer ? "Meddelande till hjälparen (valfritt)" : "Beskriv vad du behöver hjälp med"}
          placeholder={bookOffer ? "Något hjälparen ska veta? (valfritt)" : "Beskriv vad du behöver hjälp med"}
          className="mt-4 h-24 w-full rounded-2xl border border-line px-3 py-3 text-[1rem] outline-none"
        />
        <div className="mt-4 rounded-[1.15rem] bg-sand px-4 py-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[1rem] font-bold">{bookOffer ? "Från" : "Minimibelopp"}</span>
            <span className="text-[1.0625rem] font-bold tracking-tight">{bookOffer ? formatServiceOfferPrice(bookOffer.price, bookOffer.priceType) : formatListingFromPrice(provider.price, provider.offers)}</span>
          </div>
          <p className="mt-2.5 text-[1rem] leading-[1.45] text-ink">
            {nothingPaidYetSentence(first)}
          </p>
        </div>
        <label className="mt-4 mb-1.5 block text-[1rem] font-semibold" htmlFor="when">
          När?
        </label>
        <div className="relative">
          <select
            id="when"
            value={when}
            onChange={(event) => setWhen(event.target.value as (typeof whenOptions)[number])}
            className="w-full appearance-none rounded-[1.15rem] border border-line bg-white px-4 py-3 pr-10 text-[1rem] outline-none"
          >
            {whenOptions.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted" />
        </div>
        <p className="mt-4 mb-1.5 text-[1rem] font-semibold" id="book-address-label">Adress</p>
        <button
          type="button"
          aria-labelledby="book-address-label"
          aria-expanded={pickerOpen}
          aria-controls="book-address-picker"
          data-testid="book-address"
          onClick={() => {
            setPickerOpen((open) => !open);
            setEntering(false);
            setOtherPicked(null);
            setLocateError("");
          }}
          className={cn(
            "flex w-full items-center gap-3 rounded-[1.15rem] border bg-white px-4 py-3 text-left text-[1rem]",
            place ? "border-ink" : "border-line",
          )}
        >
          <span className="min-w-0 flex-1">
            {place ? (
              <>
                <span className="block font-semibold">{place.label}</span>
                <span className="mt-0.5 block truncate text-muted">{place.line}</span>
              </>
            ) : (
              <span className="block font-semibold">Välj adress</span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-[0.9375rem] font-semibold text-ink">
            {place ? "Ändra" : "Välj"}
            <ChevronDown className={cn("size-4 transition-transform", pickerOpen && "rotate-180")} />
          </span>
        </button>
        {pickerOpen ? (
          <div id="book-address-picker" className="mt-2 overflow-hidden rounded-[1.15rem] border border-line bg-white">
            {addresses.length ? (
              <div className="border-b border-line">
                {addresses.map((item) => {
                  const active = place?.key === `saved:${item.id}`;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => choose({ key: `saved:${item.id}`, label: item.label, line: item.line })}
                      className="flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left text-[1rem] last:border-b-0"
                    >
                      <MapPin className="size-4 shrink-0 text-ink" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{item.label}</span>
                        <span className="block truncate text-muted">{item.line}</span>
                      </span>
                      {active ? <Check className="size-4 shrink-0 text-ink" /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
            <button
              type="button"
              disabled={locating}
              onClick={useCurrentLocation}
              className="flex w-full items-center gap-3 border-b border-line px-4 py-3.5 text-left text-[1rem] font-semibold disabled:opacity-60"
            >
              {locating ? <Loader2 className="size-4 shrink-0 animate-spin text-ink" /> : <Navigation className="size-4 shrink-0 text-ink" />}
              <span className="flex-1">{locating ? "Hämtar din plats…" : "Använd min nuvarande plats"}</span>
              {place?.key === "current" ? <Check className="size-4 shrink-0 text-ink" /> : null}
            </button>
            {locateError ? (
              <div className="border-b border-line px-3 pb-3">
                <LocationProblem failure={locateFailure} message={locateError} busy={locating} onRetry={useCurrentLocation} onSearch={() => setEntering(true)} />
              </div>
            ) : null}
            <button
              type="button"
              aria-expanded={entering}
              onClick={() => setEntering((open) => !open)}
              className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-[1rem] font-semibold"
            >
              <Pencil className="size-4 shrink-0 text-ink" />
              <span className="flex-1">Ange en annan adress</span>
              <ChevronDown className={cn("size-4 text-muted transition-transform", entering && "rotate-180")} />
            </button>
            {entering ? (
              <div className="border-t border-line px-4 pt-3 pb-4">
                <AddressSearch
                  hideLocate
                  placeholder="Skriv gata och ort"
                  picked={otherPicked}
                  onPick={setOtherPicked}
                  onClear={() => setOtherPicked(null)}
                />
                {otherPicked ? (
                  <button
                    type="button"
                    onClick={() => choose({ key: "other", label: "Annan adress", line: otherPicked.label })}
                    className="mt-3 h-11 w-full rounded-full bg-ink text-[1rem] font-semibold text-white"
                  >
                    Använd den här adressen
                  </button>
                ) : null}
              </div>
            ) : null}
            <RecentAddressList
              variant="rows"
              activeLine={place?.line}
              onUse={(item) => choose({ key: `recent:${item.id}`, label: "Senaste", line: item.line })}
            />
          </div>
        ) : null}
        {idVerified ? (
          <p className="mt-4 flex items-center gap-2 rounded-[1.15rem] bg-sand px-4 py-3 text-[1rem] font-semibold">
            <ShieldCheck className="size-4" /> {liveIdentityLabel(idMethod)}
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => {
            const line = place?.line;
            if (!bookOffer && note.trim().length < 5) {
              useVelio.getState().showToast("Beskriv vad du behöver hjälp med");
              return;
            }
            if (!line) {
              useVelio.getState().showToast("Välj en adress");
              setPickerOpen(true);
              return;
            }
            runWithBankId(() => {
              bookDraftMemory = null;
              confirmBook(when, line, note);
            });
          }}
          className="mt-3.5 h-12 w-full rounded-full bg-brown text-[1rem] font-semibold text-white"
        >
          Reservera
        </button>
        <button
          type="button"
          onClick={discardDraft}
          className="mt-2.5 h-12 w-full rounded-full border border-line bg-white text-[1rem] font-semibold"
        >
          Avbryt
        </button>
      </div>
    </div>
  );
}

export function RequestSheet() {
  const closeSheet = useVelio((state) => state.closeSheet);
  const openChat = useVelio((state) => state.openChat);
  const cancelActive = useVelio((state) => state.cancelActive);
  const booking = useVelio((state) => state.bookings.find((item) => item.id === state.activeBookingId) ?? null);
  if (!booking) return null;
  const provider = providerById(booking.providerId);
  const accepted = booking.status === "accepted" || booking.status === "enroute" || booking.status === "scheduled";
  const first = provider ? shownName(provider) || "Personen" : "Personen";

  return (
    <BottomSheet title={accepted ? "Förfrågan accepterad" : "Förfrågan skickad"} onClose={closeSheet}>
      <p className="text-[1rem] leading-relaxed text-muted">
        {nothingPaidYetSentence(first)}
      </p>
      <div className="mt-4 rounded-2xl bg-soft px-4 py-3">
        <div className="font-semibold">{provider?.name}</div>
        <p className="mt-1 text-[1rem] text-muted">
          {accepted ? `${first} har accepterat. Nu kan ni chatta.` : `Väntar på att ${first} accepterar…`}
        </p>
      </div>
      {accepted ? (
        <Btn className="mt-4" onClick={openChat}>
          Öppna chatt
        </Btn>
      ) : (
        <p className="mt-4 text-center text-[1rem] text-muted">Förfrågan är skickad.</p>
      )}
      <Btn variant="secondary" className="mt-2" onClick={cancelActive}>
        Avbryt — släpp reservationen
      </Btn>
    </BottomSheet>
  );
}

export function SortSheet() {
  const closeSheet = useVelio((state) => state.closeSheet);
  const setSort = useVelio((state) => state.setSort);
  const sort = useVelio((state) => state.sort);
  const screen = useVelio((state) => state.screen);
  const sellerFilter = useSellerFilterMenu((state) => state.value);
  const setSellerFilter = useSellerFilterMenu((state) => state.set);
  const keys = Object.keys(sortLabels) as SortKey[];
  return (
    <BottomSheet title="Sortera" onClose={closeSheet}>
      <div className="space-y-2">
        {keys.map((key) => (
          <Btn key={key} variant="secondary" aria-pressed={sort === key} onClick={() => setSort(key)}>
            {sortLabels[key]}
            {screen === "service" && sort === key ? <Check className="size-4" aria-hidden /> : null}
          </Btn>
        ))}
      </div>
      {screen === "service" && setSellerFilter ? (
        <div className="mt-5 border-t border-line pt-4" role="group" aria-labelledby="seller-filter-heading">
          <p id="seller-filter-heading" className="mb-2 text-[0.875rem] font-semibold text-muted">Visa</p>
          <div className="overflow-hidden rounded-2xl border border-line bg-paper">
            {sellerFilterOptions.map((item, index) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={sellerFilter === item.id}
                onClick={() => {
                  setSellerFilter(item.id);
                  closeSheet();
                }}
                className={cn("velio-tap flex min-h-12 w-full items-center justify-between px-4 py-3 text-left text-[1rem]", index > 0 && "border-t border-line", sellerFilter === item.id ? "font-semibold text-ink" : "text-ink")}
              >
                <span>{item.label}</span>
                {sellerFilter === item.id ? <Check className="size-5 shrink-0" aria-hidden /> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </BottomSheet>
  );
}

export function CartSheet() {
  const cart = useVelio((state) => state.cart);
  const removeFromCart = useVelio((state) => state.removeFromCart);
  const checkoutCart = useVelio((state) => state.checkoutCart);
  const closeSheet = useVelio((state) => state.closeSheet);
  const openProvider = useVelio((state) => state.openProvider);

  return (
    <BottomSheet title="Kundvagn" onClose={closeSheet}>
      {cart.length === 0 ? (
        <p className="mb-4 text-[1rem] text-muted">Inget sparat ännu.</p>
      ) : (
        <div className="mb-4 space-y-2">
          {cart.map((item) => {
            const provider = providerById(item.providerId);
            const service = serviceById(item.serviceId);
            if (!provider || !service) return null;
            return (
              <div key={item.id} className="flex items-center gap-3 rounded-2xl border border-line p-3">
                <button type="button" onClick={() => openProvider(provider.id)} className="min-w-0 flex-1 text-left">
                  <span className="block font-semibold">{service.name}</span>
                  <span className="text-[1rem] text-muted">
                    {provider.name} · {formatListingFromPrice(provider.price, provider.offers)}
                  </span>
                </button>
                <button type="button" onClick={() => removeFromCart(item.id)} className="text-[1rem] font-semibold">
                  Ta bort
                </button>
              </div>
            );
          })}
        </div>
      )}
      <Btn disabled={!cart.length} onClick={checkoutCart}>
        Boka alla
      </Btn>
    </BottomSheet>
  );
}

export function ReceiptSheet() {
  const receiptId = useVelio((state) => state.receiptId);
  const bookings = useVelio((state) => state.bookings);
  const closeSheet = useVelio((state) => state.closeSheet);
  const go = useVelio((state) => state.go);
  const rebook = useVelio((state) => state.rebook);
  const booking = bookings.find((item) => item.id === receiptId);
  const directory = useVelio((state) => state.directory);
  const showToast = useVelio((state) => state.showToast);
  if (!booking) return null;
  const service = serviceById(booking.serviceId);
  const provider = providerById(booking.providerId) ?? directory.find((item) => item.id === booking.providerId);

  const work = booking.cost;
  const fee = Math.round(work * 0.1);
  const total = work + fee;
  const paid = booking.status === "done";

  return (
    <FullScreen title="Kvitto" onBack={closeSheet}>
      <div className="space-y-3 bg-soft px-5 pt-5 pb-[calc(2rem+env(safe-area-inset-bottom))]">
        <div className="rounded-[1.4rem] border border-line bg-paper px-5 py-5">
          <p className="font-serif text-[1.6rem] tracking-[0.22em] text-brown">VELIO</p>
          <p className="mt-4 text-[0.8125rem] font-semibold tracking-wide text-muted">KVITTO</p>
          <div className="mt-3 space-y-2 text-[1rem]">
            <p className="flex justify-between"><span className="text-muted">Nummer</span><span>{booking.id.slice(0, 8).toUpperCase()}</span></p>
            <p className="flex justify-between"><span className="text-muted">Datum</span><span>{booking.whenLabel}</span></p>
            <p className="flex justify-between"><span className="text-muted">Status</span><span className="font-semibold">{paid ? "Betald" : bookingStatusLabel(booking.status)}</span></p>
          </div>
          <div className="mt-4 border-t border-line pt-3 text-[1rem]">
            <p className="font-semibold">Uppdrag</p>
            <p className="mt-1">{service?.name || "Uppdrag"}</p>
            <p className="text-muted">{booking.whenLabel}</p>
            <p className="text-muted">{booking.location}</p>
            <p className="mt-2"><span className="text-muted">Hjälpare </span>{provider?.name || "Hjälpare"}</p>
          </div>
          <div className="mt-4 space-y-1.5 border-t border-line pt-3 text-[1rem]">
            <p className="flex justify-between"><span>Jobbpris</span><span>{kr(work)}</span></p>
            <p className="flex justify-between text-muted"><span>Serviceavgift</span><span>{kr(fee)}</span></p>
            <p className="flex justify-between border-t border-line pt-2 font-semibold"><span>Totalt</span><span>{kr(total)}</span></p>
          </div>
          <p className="mt-3 text-[1rem] text-muted">Betalsätt Kort</p>
        </div>
        <Btn onClick={() => showToast("Kvittot hittar du under Historik.")}>
          <FileText className="size-4" /> Ladda ner kvitto
        </Btn>
        <Btn onClick={() => rebook(booking.id)}>Boka om</Btn>
        <Btn
          variant="secondary"
          onClick={() => {
            closeSheet();
            go("help");
          }}
        >
          Hjälp med bokningen
        </Btn>
      </div>
    </FullScreen>
  );
}

function Row({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  return (
    <div className={last ? "flex items-center justify-between py-3.5" : "flex items-center justify-between border-b border-line py-3.5"}>
      <span className="text-muted">{label}</span>
      <strong className="text-right text-[1rem]">{value}</strong>
    </div>
  );
}

export function TrackSheet() {
  const booking = useVelio((state) => state.bookings.find((item) => item.id === state.activeBookingId) ?? null);
  const closeSheet = useVelio((state) => state.closeSheet);
  const cancelActive = useVelio((state) => state.cancelActive);
  const completeActive = useVelio((state) => state.completeActive);
  const openChat = useVelio((state) => state.openChat);
  const openProvider = useVelio((state) => state.openProvider);
  const locationOn = useVelio((state) => state.locationOn);
  const userLocation = useVelio((state) => state.userLocation);
  const [rating, setRating] = useState(5);
  const [tip, setTip] = useState(50);
  const [doneStep, setDoneStep] = useState(false);

  if (!booking) return null;
  const provider = providerById(booking.providerId);
  const service = serviceById(booking.serviceId);
  if (!provider) return null;

  return (
    <FullScreen title="På väg" onBack={closeSheet}>
      <div className="flex h-full min-h-[28rem] flex-col">
        <div className="min-h-64 flex-1">
          <CityMap
            people={[provider]}
            locationOn={locationOn}
            userLocation={userLocation}
            activeArea={provider.area}
            onArea={() => undefined}
            onClear={() => undefined}
            onProvider={openProvider}
          />
        </div>
        <div className="space-y-3 px-5 py-4">
          <div>
            <div className="font-display text-xl font-semibold">{provider.name}</div>
            <p className="text-[1rem] text-muted">
              {service?.name} · ca {provider.etaMin} min · {booking.location}
            </p>
          </div>
          {doneStep ? (
            <>
              <div className="flex gap-1">
                {Array.from({ length: 5 }, (_, index) => (
                  <button key={index} type="button" aria-label={`${index + 1} stjärnor`} onClick={() => setRating(index + 1)}>
                    <Star className={index < rating ? "size-7 fill-ink text-ink" : "size-7 text-ink"} />
                  </button>
                ))}
              </div>
              {DEMO_TIP_PICKERS ? (
              <div className="flex gap-2">
                {[0, 20, 50, 100].map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    onClick={() => setTip(amount)}
                    className={
                      tip === amount
                        ? "rounded-full bg-ink px-3 py-2 text-[1rem] font-semibold text-paper"
                        : "rounded-full bg-soft px-3 py-2 text-[1rem] font-semibold"
                    }
                  >
                    {amount === 0 ? "Ingen dricks" : kr(amount)}
                  </button>
                ))}
              </div>
              ) : null}
              <Btn onClick={() => completeActive(rating, DEMO_TIP_PICKERS ? tip : 0)}>Skicka betyg</Btn>
            </>
          ) : (
            <>
              <Btn
                variant="secondary"
                onClick={() => {
                  openProvider(provider.id);
                  openChat();
                }}
              >
                Skriv till {shownName(provider)}
              </Btn>
              <Btn onClick={() => setDoneStep(true)}>Markera som klar</Btn>
              <button type="button" onClick={cancelActive} className="w-full py-2 text-[1rem] font-semibold text-muted">
                Avbryt uppdrag
              </button>
            </>
          )}
        </div>
      </div>
    </FullScreen>
  );
}

export function LocationSheet() {
  const closeSheet = useVelio((state) => state.closeAddressSheet);
  const allowLocation = useVelio((state) => state.allowLocation);
  const locationBusy = useVelio((state) => state.locationBusy);
  const locationError = useVelio((state) => state.locationError);
  const locationFailure = useVelio((state) => state.locationFailure);
  const addresses = useVelio((state) => state.addresses);
  const searchRef = useRef<HTMLDivElement | null>(null);
  const activeAddressId = useVelio((state) => state.activeAddressId);
  const selectAddress = useVelio((state) => state.selectAddress);
  const go = useVelio((state) => state.go);
  const locationOn = useVelio((state) => state.locationOn);
  const userLocation = useVelio((state) => state.userLocation);
  const [typing, setTyping] = useState(true);
  const [typedHit, setTypedHit] = useState<AddressHit | null>(null);
  const useTypedAddress = () => {
    const hit = typedHit;
    if (!hit) return;
    const apply = (lat: number, lng: number) =>
      useVelio.setState({
        locationOn: true,
        locationError: null,
        activeAddressId: null,
        placeChoice: "free",
        addressOpen: false,
        userLocation: { lat, lng, label: hit.label, accuracy: null },
      });
    useVelio.getState().rememberAddress({ line: hit.label, lat: hit.lat, lng: hit.lng });
    if (hit.lat != null && hit.lng != null) {
      apply(hit.lat, hit.lng);
      return;
    }
    void geocodePlace(hit.label).then((point) => {
      if (point) apply(point.lat, point.lng);
      else useVelio.getState().showToast("Hittade inte adressen. Prova gata och ort.");
    });
  };
  return (
    <BottomSheet title="Välj plats" onClose={closeSheet}>
      {locationError ? (
        <div className="mb-3">
          <LocationProblem
            failure={locationFailure}
            message={locationError}
            busy={locationBusy}
            onRetry={() => {
              void allowLocation().then(() => {
                if (useVelio.getState().locationOn) useVelio.setState({ activeAddressId: null, placeChoice: "gps" });
              });
            }}
            onSearch={() => {
              setTyping(true);
              window.setTimeout(() => searchRef.current?.querySelector("input")?.focus(), 50);
            }}
          />
        </div>
      ) : null}
      <div className="overflow-hidden rounded-2xl border border-line bg-paper">
        <button
          type="button"
          disabled={locationBusy}
          onClick={() => {
            void allowLocation().then(() => {
              if (useVelio.getState().locationOn) useVelio.setState({ activeAddressId: null });
            });
          }}
          className="flex w-full items-center gap-3 border-b border-line px-4 py-3.5 text-left text-[1rem] font-semibold disabled:opacity-60"
        >
          {locationBusy ? <Loader2 className="size-4 shrink-0 animate-spin text-ink" /> : <Navigation className="size-4 shrink-0 text-ink" />}
          <span className="flex-1">{locationBusy ? "Hämtar din plats…" : "Använd min nuvarande plats"}</span>
          {!locationBusy && locationOn && !activeAddressId && userLocation ? <Check className="size-4 shrink-0 text-ink" /> : null}
        </button>
        <button
          type="button"
          aria-expanded={typing}
          onClick={() => setTyping((open) => !open)}
          className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-[1rem] font-semibold"
        >
          <Pencil className="size-4 shrink-0 text-ink" />
          <span className="flex-1">Välj en annan plats</span>
          <ChevronDown className={cn("size-4 text-muted transition-transform", typing && "rotate-180")} />
        </button>
        {typing ? (
          <div ref={searchRef} className="border-t border-line px-4 pt-3 pb-4">
            <AddressSearch hideLocate placeholder="Skriv gata och ort" picked={typedHit} onPick={setTypedHit} onClear={() => setTypedHit(null)} />
            {typedHit ? (
              <button type="button" onClick={useTypedAddress} className="mt-3 h-11 w-full rounded-full bg-ink text-[1rem] font-semibold text-white">
                Använd den här adressen
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {addresses.length ? (
        <div className="mt-3 space-y-2">
          {addresses.map((item) => {
            const active = item.id === activeAddressId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectAddress(item.id)}
                className={cn("flex w-full items-start gap-3 rounded-2xl border px-3 py-3 text-left", active ? "border-ink bg-sand" : "border-line bg-paper")}
              >
                <MapPin className="mt-0.5 size-4 shrink-0 text-ink" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{item.label}</span>
                  <span className="block text-[1rem] text-muted">{item.line}</span>
                </span>
                {active ? <Check className="size-4 text-ink" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      <RecentAddressList
        variant="rows"
        activeLine={activeAddressId ? null : locationOn ? userLocation?.label : null}
        onUse={(item) => {
          useVelio.getState().useRecentAddress(item.id);
          closeSheet();
        }}
      />
      <button
        type="button"
        className="mt-3 h-11 w-full text-[1rem] font-semibold text-muted underline-offset-4 hover:underline"
        onClick={() => {
          closeSheet();
          go("addresses");
        }}
      >
        Hantera sparade adresser
      </button>
    </BottomSheet>
  );
}

export function BankIdSheet() {
  const closeSheet = useVelio((state) => state.closeSheet);
  const showToast = useVelio((state) => state.showToast);
  return (
    <BottomSheet title="ID-kontroll" onClose={closeSheet}>
      <p className="text-[1rem] leading-relaxed text-ink">{ID_CHECK_EXPLAINER}</p>
      <div className="mt-4">
        <IdentityChoice
          onStripeVerified={() => {
            showToast("Identiteten är verifierad.");
            closeSheet();
          }}
          onBankIdVerified={() => {
            showToast("BankID klart. Kontot är verifierat.");
            closeSheet();
          }}
        />
      </div>
      <Btn variant="secondary" className="mt-3" onClick={closeSheet}>
        Stäng
      </Btn>
    </BottomSheet>
  );
}

/** Identity check over a pending booking or post. The sheet below stays mounted. */
export function BankIdGateSheet() {
  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end bg-ink/45" onClick={cancelBankIdGate}>
      <div
        role="dialog"
        aria-label="ID-kontroll"
        className="sheet-in max-h-[88%] overflow-y-auto rounded-t-[1.7rem] bg-paper px-5 pt-2.5 pb-6 shadow-soft"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-[3px] w-9 rounded-full bg-line" />
        <h2 className="font-serif text-[1.85rem] leading-none font-semibold tracking-tight">ID-kontroll</h2>
        <p className="mt-2 text-[1rem] leading-relaxed text-ink">{ID_CHECK_EXPLAINER} Det du har fyllt i finns kvar.</p>
        <div className="mt-4">
          <IdentityChoice onStripeVerified={() => resumeBankIdGate()} onBankIdVerified={() => resumeBankIdGate()} />
        </div>
        <button type="button" onClick={cancelBankIdGate} className="mt-3 h-12 w-full rounded-full border border-line bg-white text-[1rem] font-semibold">
          Avbryt
        </button>
      </div>
    </div>
  );
}


function ProviderHero({ provider, preview = false }: { provider: NonNullable<ReturnType<typeof providerById>>; preview?: boolean }) {
  const canShow = useCanShowHelperPhoto(provider);
  const showPhoto = preview ? isCompanyHelper(provider) : canShow;
  if (isGoldActive(provider)) {
    return (
      <div className="velio-guldram-hero">
        <span className="velio-guldram-frame velio-guldram-large size-32 rounded-full">
          {showPhoto && provider.photo ? (
            <img src={provider.photo} alt="" className="object-cover object-[center_20%]" />
          ) : showPhoto && provider.companyForm ? (
            <span className="place-items-center bg-sand text-5xl font-semibold text-brown">{provider.initials}</span>
          ) : (
            <SilhouetteAvatar className="size-full rounded-full" iconClassName="h-[58%] w-[58%]" />
          )}
        </span>
      </div>
    );
  }
  if (showPhoto && provider.photo) {
    return <img src={provider.photo} alt="" className="h-56 w-full object-cover object-[center_20%]" />;
  }
  if (!showPhoto || !provider.companyForm) {
    return (
      <div className="grid h-44 place-items-center border-b border-[#E5E7EB] bg-white">
        <SilhouetteAvatar className="size-24 rounded-full" iconClassName="h-[58%] w-[58%]" />
      </div>
    );
  }
  return <div className="grid h-44 place-items-center bg-sand text-5xl font-semibold text-brown">{provider.initials}</div>;
}
