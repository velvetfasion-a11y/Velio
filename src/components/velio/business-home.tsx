import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Briefcase, Calendar, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Coffee, MapPin, MessageCircle } from "lucide-react";
import { formatPublicName } from "@/lib/velio/person-name";
import { approximateJobCoords, distanceKm, greetingName, publicAreaLabel, serviceById, SERVICE_IDS, type ServiceId } from "@/lib/velio/data";
import { WITHDRAW_LOCK_NOTE, unlockInLabel, walletSaldo } from "@/lib/velio/wallet";
import { OutsideAreaBanner, useOutsideWorkArea, WorkAreaChip, WorkAreaSheet } from "@/components/velio/work-area";
import { jobOfferAmount, jobPriceCard, jobPriceDetail } from "@/lib/velio/price";
import { defaultSchedule, hoursOn, loadSchedule, sameLocalDay, saveSchedule, weekDates, withDateHours, type DayHours, type WorkSchedule } from "@/lib/velio/schedule";
import { ownBusiness, useVelio, type PostedJob } from "@/lib/velio/store";
import { AppHeader } from "@/components/velio/header";
import { GoldBadge, HIRING_COMPANY_CARD_CLASS, HiringCompanyBadge, ProfilePhoto } from "@/components/velio/ui";
import { GoldUpgradeSheet } from "@/components/velio/gold-upgrade-sheet";
import { computeProfileStrength } from "@/lib/velio/profile-strength";
import { isGoldActive } from "@/lib/velio/activity";
import { getHelperCvStatus } from "@/lib/velio/cv-api";
import { isCloudActive } from "@/lib/firebase/session";
import { cn } from "@/lib/cn";
import { helperAge, youthJobBlockReason } from "@/lib/velio/youth";
import { asset } from "@/lib/velio/asset";
import { customerRatingLabel } from "@/lib/velio/identity";
import { badgeFor, bizPrice } from "@/lib/velio/category-badge";
import { JobMap } from "@/components/velio/osm-map";
import { bucketTotal, completedWorkTimes, jobsWord, monthBuckets, weekBuckets } from "@/lib/velio/completed-jobs";

const catalogIndex = (id: string) => {
  const index = (SERVICE_IDS as readonly string[]).indexOf(id);
  return index < 0 ? SERVICE_IDS.length : index;
};
import { List, Map as MapIcon, X } from "lucide-react";

type Offer = {
  id: string;
  title: string;
  place: string;
  when: string;
  tag: string;
  price: string;
  priceDetail?: string;
  category?: string;
  serviceId?: string;
  image: string;
  status: "new" | "active" | "done";
  ownerId?: string;
  /** Approximate (~500 m grid) job position, when the job has one. */
  lat?: number;
  lng?: number;
  own?: boolean;
  /** Offer amount when taking the job as posted; 0 means the worker must name a price. */
  amount?: number;
};

const seedOffers: Offer[] = [];

/** Map position for a job: saved coordinates, otherwise the district or a stable spread. */
function jobPoint(job: { id: string; place?: string; lat?: number; lng?: number }) {
  return approximateJobCoords({ id: job.id, address: job.place, lat: job.lat, lng: job.lng });
}

function jobImage(serviceId: string) {
  return serviceById(serviceId)?.imageThumb ?? asset("/velio/categories/stad-thumb.webp");
}

const dayLabels = ["Mån", "Tis", "Ons", "Tor", "Fre", "Lör", "Sön"];
export const START_HOUR_OPTIONS = Array.from({ length: 24 }, (_, index) => `${String(index).padStart(2, "0")}:00`);
export const END_HOUR_OPTIONS = Array.from({ length: 25 }, (_, index) => `${String(index).padStart(2, "0")}:00`);

function weekdayIndex(date: Date) {
  return (date.getDay() + 6) % 7;
}

function monthName(date: Date) {
  return date.toLocaleDateString("sv-SE", { month: "short" }).replace(".", "");
}

function rangeLabel(now: Date, offset: number) {
  const days = weekDates(now, offset);
  const first = days[0];
  const last = days[6];
  if (first.getMonth() === last.getMonth()) return `${first.getDate()}–${last.getDate()} ${monthName(last)}`;
  return `${first.getDate()} ${monthName(first)}–${last.getDate()} ${monthName(last)}`;
}

/**
 * Small "Utförda uppdrag" bar chart for the worker dashboard (Apple Health / Uber Driver style).
 * Real data only: jobs this worker carried out, from the live jobs list.
 */
function CompletedJobsChart({ jobs, workerId, now }: { jobs: readonly PostedJob[]; workerId: string | null; now: Date | null }) {
  const [range, setRange] = useState<"week" | "month">("week");
  const [picked, setPicked] = useState<number | null>(null);
  const times = useMemo(() => completedWorkTimes(jobs, workerId), [jobs, workerId]);
  const buckets = useMemo(() => {
    const today = now ?? new Date();
    return range === "week" ? weekBuckets(times, today) : monthBuckets(times, today);
  }, [times, now, range]);
  const total = bucketTotal(buckets);
  const currentIndex = Math.max(0, buckets.findIndex((bucket) => bucket.current));
  const activeIndex = picked !== null && picked < buckets.length ? picked : currentIndex;
  const active = buckets[activeIndex];
  const max = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const readout =
    total === 0
      ? "Dina avslutade uppdrag visas här så fort första jobbet är klart."
      : active
        ? `${active.name} · ${jobsWord(active.count)}`
        : "";
  const switchRange = (next: "week" | "month") => {
    setRange(next);
    setPicked(null);
  };
  return (
    <section
      aria-label="Utförda uppdrag"
      style={{ ["--stagger" as string]: 4 }}
      className="velio-card-in mt-3.5 rounded-2xl border border-[#ECEEF1] bg-white p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] font-medium text-[#5B6168]">Utförda uppdrag</p>
          <p className="mt-0.5 flex items-baseline gap-1.5">
            <span className="text-[24px] leading-none font-extrabold tracking-[-0.02em] text-[#0B0B0C] tabular-nums">{total}</span>
            <span className="text-[12px] font-medium text-[#8A9099]">{range === "week" ? "denna vecka" : "denna månad"}</span>
          </p>
        </div>
        <div role="group" aria-label="Period" className="flex shrink-0 rounded-full bg-[#F3F4F6] p-0.5">
          {(
            [
              ["week", "Vecka"],
              ["month", "Månad"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={range === id}
              onClick={() => switchRange(id)}
              className={cn(
                "velio-tap h-7 rounded-full px-3 text-[12px] font-semibold transition-colors duration-200",
                range === id ? "bg-[#111111] text-white shadow-[0_1px_3px_rgba(17,17,17,0.18)]" : "text-[#5B6168]",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div
        key={range}
        className={cn("mt-3 grid h-24 items-end gap-2", range === "week" ? "grid-cols-7" : "grid-cols-4")}
        role="group"
        aria-label={range === "week" ? "Utförda uppdrag per dag" : "Utförda uppdrag per vecka"}
      >
        {buckets.map((bucket, index) => {
          const selected = index === activeIndex;
          const height = bucket.count > 0 ? Math.max(14, Math.round((bucket.count / max) * 100)) : 0;
          return (
            <button
              key={bucket.key}
              type="button"
              aria-pressed={selected}
              aria-label={`${bucket.name}: ${jobsWord(bucket.count)}`}
              onClick={() => setPicked(index)}
              className="velio-tap group flex h-full min-w-0 flex-col items-center justify-end gap-1.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <span className="flex w-full flex-1 items-end justify-center">
                {bucket.count > 0 ? (
                  <span
                    className={cn(
                      "velio-bar-grow block w-full max-w-[22px] rounded-t-[7px] rounded-b-[3px] transition-colors duration-200",
                      selected ? "bg-[var(--color-accent)]" : "bg-[var(--color-accent-soft-line)] group-hover:bg-[#C3D2FF]",
                    )}
                    style={{ height: `${height}%`, animationDelay: `${index * 40}ms` }}
                  />
                ) : (
                  <span
                    className={cn(
                      "velio-bar-grow block h-1.5 w-full max-w-[22px] rounded-full transition-colors duration-200",
                      selected ? "bg-[var(--color-accent)]" : "bg-[#ECEEF1]",
                    )}
                    style={{ animationDelay: `${index * 40}ms` }}
                  />
                )}
              </span>
              <span
                className={cn(
                  "text-[11px] leading-none tabular-nums transition-colors duration-200",
                  selected ? "font-bold text-[#0B0B0C]" : bucket.current ? "font-semibold text-[#3A3F45]" : "font-medium text-[#8A9099]",
                )}
              >
                {bucket.label}
              </span>
            </button>
          );
        })}
      </div>

      <p aria-live="polite" className="mt-2.5 truncate text-[12px] leading-snug font-medium text-[#5B6168]">
        {readout}
      </p>
    </section>
  );
}

export function BusinessHome() {
  const profile = useVelio((state) => state.profile);
  const setAccountMode = useVelio((state) => state.setAccountMode);
  const showToast = useVelio((state) => state.showToast);
  const go = useVelio((state) => state.go);
  const takePostedJob = useVelio((state) => state.takePostedJob);
  const removePosted = useVelio((state) => state.removePosted);
  const accountId = useVelio((state) => state.accountId);
  const loggedIn = useVelio((state) => state.loggedIn);
  const directory = useVelio((state) => state.directory);
  const listing = useVelio((state) => state.listing);
  const posted = useVelio((state) => state.posted);
  const identities = useVelio((state) => state.identities);
  const wallet = useVelio((state) => state.wallet);
  const prevSaldo = useRef<number | null>(null);
  const [saldoPulse, setSaldoPulse] = useState(0);
  useEffect(() => {
    const next = walletSaldo(wallet);
    const prev = prevSaldo.current;
    prevSaldo.current = next;
    if (prev == null || !(next > prev)) return;
    setSaldoPulse((n) => n + 1);
  }, [wallet.available, wallet.pending, wallet.credited]);
  const helperDob = useVelio((state) => state.helperDob);
  const ageBand = useVelio((state) => state.ageBand);
  const youthApproval = useVelio((state) => state.youthApproval);
  const isYouth = helperAge({ dob: helperDob, ageBand }) === "youth";
  const [editing, setEditing] = useState(false);
  const [offersOpen, setOffersOpen] = useState(false);
  const [feedScope, setFeedScope] = useState<"category" | "all">("category");
  const [goldOpen, setGoldOpen] = useState(false);
  const [hasCv, setHasCv] = useState(false);
  const [mapFocus, setMapFocus] = useState<string | null>(null);
  const [confirmFocus, setConfirmFocus] = useState<string | null>(null);
  useEffect(() => {
    const openJob = (id: string | null) => {
      if (!id) return;
      setMapFocus(null);
      setConfirmFocus(id);
      setOffersOpen(true);
      try {
        window.sessionStorage.removeItem("velio-pending-job-from-alert");
      } catch {
        /* ignore */
      }
    };
    const onAlert = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      openJob(typeof id === "string" ? id : null);
    };
    window.addEventListener("velio-open-job-from-alert", onAlert);
    try {
      openJob(window.sessionStorage.getItem("velio-pending-job-from-alert"));
    } catch {
      /* ignore */
    }
    return () => window.removeEventListener("velio-open-job-from-alert", onAlert);
  }, []);
  const [offers, setOffers] = useState<Offer[]>(seedOffers);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [schedule, setSchedule] = useState<WorkSchedule>(defaultSchedule());
  const [now, setNow] = useState<Date | null>(null);
  const [breakOn, setBreakOn] = useState(false);
  const [breakFrom, setBreakFrom] = useState("12:00");
  const [breakTo, setBreakTo] = useState("13:00");
  const [areaOpen, setAreaOpen] = useState(false);
  const setSheet = useVelio((state) => state.setSheet);
  useEffect(() => {
    setSchedule(loadSchedule());
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 30_000);
    const onShow = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", tick);
    };
  }, []);
  useEffect(() => {
    if (loggedIn) void import("@/lib/velio/wallet-sync").then((m) => m.refreshWalletBalance());
  }, [loggedIn]);
  const updateSchedule = (next: WorkSchedule) => {
    setSchedule(next);
    saveSchedule(next);
  };
  const own = ownBusiness({ accountId, directory, loggedIn });
  const tradeIds: ServiceId[] = own?.serviceIds
    ? own.serviceIds
    : listing?.serviceIds
      ? listing.serviceIds
      : own?.serviceId
        ? [own.serviceId]
        : listing?.serviceId
          ? [listing.serviceId]
          : [];
  const tradeNames: string[] = tradeIds.map((id) => serviceById(id)?.name ?? "").filter((name) => name.length > 0);
  const otherTrade = own?.otherTrade || listing?.otherTrade;
  if (otherTrade) tradeNames.push(otherTrade);
  const workerLat = own?.lat;
  const workerLng = own?.lng;
  const radiusKm = own?.radiusKm ?? listing?.radiusKm ?? 0;
  const canFilterDistance = typeof workerLat === "number" && typeof workerLng === "number" && radiusKm > 0;
  const workerPoint = canFilterDistance ? { lat: workerLat as number, lng: workerLng as number } : null;
  // Job area shown on the chip and in the "outside your work area" prompt, e.g. "Stockholm" from "Stockholm · 15 km".
  const areaLabel = publicAreaLabel(own?.areas?.[0] ?? listing?.areas?.[0] ?? own?.place ?? "") || (own ? own.area : "");
  const areaPrompt = useOutsideWorkArea({ enabled: loggedIn && Boolean(own), center: workerPoint, radiusKm });
  const areaSheet = areaOpen ? <WorkAreaSheet label={areaLabel} radiusKm={radiusKm} onClose={() => setAreaOpen(false)} /> : null;
  const areaChip = own ? <WorkAreaChip label={areaLabel} radiusKm={radiusKm} onOpen={() => setAreaOpen(true)} /> : null;
  const headerAreaLabel = areaLabel ? (radiusKm > 0 ? `${areaLabel} · ${radiusKm} km` : areaLabel) : "Välj område";
  const headerAreaChip = own ? (
    <button
      type="button"
      aria-label={`Jobbområde: ${headerAreaLabel}`}
      onClick={() => setAreaOpen(true)}
      className="velio-tap inline-flex h-10 max-w-[calc(100%-0.375rem)] items-center gap-1 rounded-full bg-white px-2 text-left text-[0.6875rem] leading-none font-medium text-ink shadow-[0_1px_2px_rgba(17,17,17,0.06)] ring-1 ring-[#ECEEF1]"
    >
      <MapPin className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span className="truncate">{headerAreaLabel}</span>
    </button>
  ) : null;
  const ownOpen = posted.filter((job) => {
    if (!accountId || job.ownerId !== accountId) return false;
    return job.status !== "cancelled" && job.status !== "completed" && job.status !== "worker_completed";
  });
  const openJobs = posted.filter((job) => {
    // Only jobs nobody has taken. Jobs assigned to me (or anyone) are not up for grabs, they are in my own list.
    if (job.status && job.status !== "open") return false;
    if (job.directWorkerId && job.directWorkerId !== accountId) return false;
    if (skipped.includes(job.id) || job.ownerId === accountId) return false;
    if (feedScope === "category" && !tradeIds.includes(job.serviceId)) return false;
    // 16-17: only light daytime tasks are listed (the rules and checkout refuse the rest anyway).
    if (isYouth && youthJobBlockReason({ serviceId: job.serviceId, subcategoryId: job.subcategoryId, when: job.when, estHours: job.estHours })) return false;
    if (!workerPoint) return true;
    const point = jobPoint({ id: job.id, place: job.address, lat: job.lat, lng: job.lng });
    return distanceKm(workerPoint, point) <= radiusKm + 0.5;
  });
  const listedJobs = openJobs;
  useEffect(() => {
    if (!isCloudActive() || !accountId) return;
    void getHelperCvStatus()
      .then((res) => setHasCv(Boolean(res.hasCv)))
      .catch(() => undefined);
  }, [accountId]);

  const ownProvider = useVelio((state) => state.directory).find((item) => item.id === accountId);
  const isGold = isGoldActive(ownProvider);
  const strength = computeProfileStrength({
    about: listing?.desc ?? ownProvider?.about,
    serviceOffersCount: listing?.offers?.length ?? ownProvider?.offers?.length ?? 0,
    photoCount: listing?.photos?.length ?? ownProvider?.photos?.length ?? 0,
    hasAvatar: Boolean(profile.avatar || ownProvider?.photo),
    languagesCount: listing?.languages?.length ?? ownProvider?.languages?.length ?? 0,
    serviceArea: listing?.areas?.[0] ?? ownProvider?.place ?? ownProvider?.area,
    hasCv,
    selfEmployed: listing?.selfEmployed ?? ownProvider?.selfEmployed,
    isGold,
  });

  const first = greetingName(profile.name);

  const newCount = offers.filter((offer) => offer.status === "new").length + listedJobs.length;

  if (offersOpen) {
    return (
      <>
      {areaSheet}
      <OffersPage
        areaChip={areaChip}
        offers={offers}
        posted={(confirmFocus && !listedJobs.some((job) => job.id === confirmFocus)
          ? [
              ...listedJobs,
              ...posted.filter(
                (job) =>
                  job.id === confirmFocus &&
                  job.ownerId !== accountId &&
                  (!job.status || job.status === "open") &&
                  !skipped.includes(job.id),
              ),
            ]
          : listedJobs
        ).map((job) => ({
          id: job.id,
          title: job.text,
          place: job.address,
          when: job.when,
          tag: [
            formatPublicName(identities[job.ownerId ?? ""]?.shortName || job.ownerName || "") || "Kund",
            customerRatingLabel(identities[job.ownerId ?? ""]),
            identities[job.ownerId ?? ""]?.verified ? "Verifierad" : "",
          ]
            .filter(Boolean)
            .join(" · "),
          price: jobPriceCard(job),
          priceDetail: jobPriceDetail(job),
          category: serviceById(job.serviceId)?.name ?? "Uppdrag",
          image: jobImage(job.serviceId),
          serviceId: job.serviceId,
          status: "new" as const,
          ownerId: job.ownerId,
          lat: job.lat,
          lng: job.lng,
          amount: jobOfferAmount(job),
        }))}
        onBack={() => setOffersOpen(false)}
        onTake={async (id, amount) => {
          if (offers.some((offer) => offer.id === id)) {
            setOffers(offers.map((offer) => (offer.id === id ? { ...offer, status: "active" } : offer)));
            showToast("Offerten är skickad");
            return true;
          }
          const job = posted.find((entry) => entry.id === id);
          if (!job?.ownerId) {
            showToast("Uppdraget finns inte längre. Någon annan har redan tagit det.");
            return false;
          }
          if (job.status && job.status !== "open") {
            showToast("Uppdraget har redan tagits av någon annan.");
            return false;
          }
          const ok = await takePostedJob(job, amount);
          if (ok) {
            setSkipped((current) => [...current, id]);
            setOffersOpen(false);
          }
          return ok;
        }}
        onDecline={(id) => {
          if (offers.some((offer) => offer.id === id)) setOffers(offers.filter((offer) => offer.id !== id));
          else setSkipped([...skipped, id]);
          showToast("Uppdraget är dolt för dig");
        }}
        ownPosted={ownOpen.map((job) => ({
          id: job.id,
          title: job.text,
          place: job.address,
          when: job.when,
          tag: "Ditt uppdrag",
          price: jobPriceCard(job),
          priceDetail: jobPriceDetail(job),
          category: serviceById(job.serviceId)?.name ?? "Uppdrag",
          image: jobImage(job.serviceId),
          serviceId: job.serviceId,
          status: "new" as const,
          ownerId: job.ownerId,
          lat: job.lat,
          lng: job.lng,
          own: true,
        }))}
        initialPicked={mapFocus}
        initialConfirm={confirmFocus}
        onDeleteOwn={(id) => {
          void removePosted(id);
        }}
        onManageOwn={() => {
          setOffersOpen(false);
          go("posted");
        }}
      />
      </>
    );
  }

  if (editing && now) {
    return (
      <HoursEditor
        now={now}
        schedule={schedule}
        setSchedule={updateSchedule}
        breakOn={breakOn}
        breakFrom={breakFrom}
        breakTo={breakTo}
        setBreakOn={setBreakOn}
        setBreakFrom={setBreakFrom}
        setBreakTo={setBreakTo}
        onBack={() => setEditing(false)}
        onSave={() => {
          showToast("Jobbtider sparade");
          setEditing(false);
        }}
      />
    );
  }

  const activeOffers = offers.filter((offer) => offer.status === "active");
  const completedJobCount = completedWorkTimes(posted, loggedIn ? accountId : null).length;
  const emojiChips = ["handla", "stad", "trad", "flytt", "el", "mon"];

  return (
    <div className="bg-white pb-8">
      <AppHeader leftSlot={headerAreaChip} />
      <div className="px-4 sm:px-6">
        {/* Greeting + availability */}
        <div className="velio-card-in mt-1 flex items-center gap-3">
          <ProfilePhoto />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-sans text-[1.6rem] leading-tight font-extrabold tracking-[-0.03em] text-[#111111]">{first ? `Hej ${first}` : "Hej"}</h1>
            <p className="text-[1rem] font-medium text-[#4B5563]">Du är i arbetsläget</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setAccountMode("customer")}
          className="velio-tap mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-full border-2 border-[#111111] bg-white text-[1.0625rem] font-bold text-[#111111]"
        >
          <ArrowLeftRight className="size-5" /> Byt till kundläge
        </button>
        {isYouth ? (
          <button
            type="button"
            onClick={() => setSheet("youth")}
            className={cn(
              "velio-tap mt-4 flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left",
              youthApproval === "approved" ? "border-[#BBE5CB] bg-[#F0FAF4]" : "border-[#F2D98A] bg-[#FFF8E1]",
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[1rem] font-bold text-[#111111]">Ung hjälpare</span>
              <span className="block text-[0.9375rem] text-[#4B5563]">
                {youthApproval === "approved"
                  ? "Godkänd av vårdnadshavare · lätta uppdrag 06–22"
                  : youthApproval === "pending"
                    ? "Väntar på godkännande från vårdnadshavare"
                    : "Din vårdnadshavare behöver godkänna innan du kan ta uppdrag"}
              </span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-[#6B7280]" />
          </button>
        ) : null}
        {tradeNames.length ? (
          <div className="biz-scroll -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 sm:-mx-6 sm:px-6">
            {tradeIds.map((id, index) => (
              <span key={id} style={{ ["--stagger" as string]: index + 1 }} className="velio-card-in inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#F3F4F6] px-3 text-[0.8125rem] font-semibold text-[#111111]">
                <span aria-hidden>{badgeFor(id).emoji}</span> {serviceById(id)?.name ?? badgeFor(id).short}
              </span>
            ))}
            {otherTrade ? <span className="inline-flex h-8 shrink-0 items-center rounded-full bg-[#F3F4F6] px-3 text-[0.8125rem] font-semibold">✨ {otherTrade}</span> : null}
          </div>
        ) : null}
        {areaPrompt.outside ? (
          <OutsideAreaBanner
            areaLabel={areaLabel}
            outside={areaPrompt.outside}
            radiusKm={radiusKm > 0 ? radiusKm : 15}
            onDismiss={areaPrompt.dismiss}
            onSwitched={areaPrompt.clear}
          />
        ) : null}
        {areaSheet}
      <GoldUpgradeSheet open={goldOpen} onClose={() => setGoldOpen(false)} />

        <div className="mt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:gap-8">
          <div>
            {/* Balance hero + live stats */}
            <button
              type="button"
              onClick={() => go("wallet")}
              style={{ ["--stagger" as string]: 1 }}
              className="velio-card-in velio-tap block w-full rounded-[1.5rem] bg-[#111111] px-5 py-5 text-left text-white shadow-[0_12px_30px_rgba(17,17,17,0.18)]"
            >
              <div className="flex items-center justify-between">
                <span className="text-[0.8125rem] font-semibold text-white/65">Saldo</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-3 py-1.5 text-[0.8125rem] font-bold">
                  Utbetalningar <ChevronRight className="size-3.5" />
                </span>
              </div>
              <p className="mt-1 font-sans text-[2.4rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums">
                <span key={saldoPulse} className={saldoPulse > 0 ? "velio-saldo-pop" : undefined}>
                  {walletSaldo(wallet).toLocaleString("sv-SE")} <span className="text-[1.4rem] font-bold opacity-80">kr</span>
                </span>
              </p>
              {wallet.locked > 0 ? (
                <p className="mt-2 text-[0.8125rem] font-medium text-white/60 tabular-nums">
                  {WITHDRAW_LOCK_NOTE}{unlockInLabel(wallet.lockedUntil) ? " · " + unlockInLabel(wallet.lockedUntil) : ""}
                </p>
              ) : null}
            </button>

            <div className="mt-3.5 grid grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => setOffersOpen(true)}
                style={{ ["--stagger" as string]: 2 }}
                className="velio-card-in velio-tap velio-lift rounded-[1.3rem] border border-[#ECEEF1] bg-white p-4 text-left"
              >
                <span className="flex items-center gap-1.5 whitespace-nowrap text-[0.8125rem] font-semibold text-[#6B7280]">
                  <CheckCircle2 className="size-3.5 shrink-0" /> Utförda jobb
                </span>
                <span className="mt-2 block text-[1.75rem] leading-none font-extrabold tabular-nums">{completedJobCount}</span>
              </button>
              <button
                type="button"
                onClick={() => setOffersOpen(true)}
                style={{ ["--stagger" as string]: 3 }}
                className="velio-card-in velio-tap velio-lift rounded-[1.3rem] border border-[#ECEEF1] bg-white p-4 text-left"
              >
                <span className="flex items-center gap-1.5 whitespace-nowrap text-[0.8125rem] font-semibold text-[#6B7280]">
                  <Briefcase className="size-3.5 shrink-0" /> Aktiva uppdrag
                </span>
                <span className="mt-2 block text-[1.75rem] leading-none font-extrabold tabular-nums">{activeOffers.length}</span>
              </button>
            </div>

            {/* Utförda uppdrag: small bar chart, real completed jobs only */}
            <CompletedJobsChart jobs={posted} workerId={loggedIn ? accountId : null} now={now} />

            {/* Din vecka: compact entry to Jobbtider */}
            <button
              type="button"
              onClick={() => now && setEditing(true)}
              style={{ ["--stagger" as string]: 4 }}
              className="velio-card-in velio-tap mt-6 flex w-full items-center gap-3 rounded-[1.4rem] border border-[#ECEEF1] bg-white p-4 text-left sm:p-5"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[1rem] font-extrabold tracking-[-0.01em] text-[#111111]">Din vecka</span>
                <span className="mt-0.5 block text-[0.875rem] font-medium text-[#6B7280]">Anpassa dina jobbtider</span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-[0.8125rem] font-semibold text-[#0052FF]">
                Jobbtider <ChevronRight className="size-3.5" />
              </span>
            </button>

            {activeOffers.length ? (
              <section className="velio-card-in mt-6 rounded-[1.4rem] border border-[#ECEEF1] bg-white p-4 sm:p-5">
                <h2 className="text-[1rem] font-extrabold">Pågående</h2>
                {activeOffers.map((job, index) => (
                  <div key={job.id} className="mt-2.5 flex items-center gap-3 border-t border-[#ECEEF1] pt-2.5">
                    <img src={job.image} alt="" className="size-12 rounded-xl object-cover" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[1rem] font-bold">{job.title}</p>
                      <p className="mt-0.5 flex items-center gap-1 text-[0.8125rem] text-[#6B7280]">
                        <Calendar className="size-3.5" /> {job.when} · {job.price} · {index === 0 ? "Betald" : "Delbetald"}
                        {index === 0 ? <Check className="size-3.5 text-ok" /> : null}
                      </p>
                    </div>
                    <button type="button" aria-label="Meddelanden" onClick={() => go("inbox")} className="velio-tap grid size-10 place-items-center rounded-full bg-[#F3F4F6]">
                      <MessageCircle className="size-4" />
                    </button>
                  </div>
                ))}
              </section>
            ) : null}
          </div>

          <div>
            {/* Hero CTA */}
            <button
              type="button"
              onClick={() => {
                setMapFocus(null);
                setConfirmFocus(null);
                setOffersOpen(true);
              }}
              style={{ ["--stagger" as string]: 5 }}
              className="velio-card-in velio-tap velio-nudge-parent mt-6 flex h-14 w-full items-center gap-3 rounded-full bg-[#111111] pr-2 pl-5 text-left text-white shadow-[0_10px_24px_rgba(17,17,17,0.18)] lg:mt-0"
            >
              <span className="min-w-0 flex-1 text-[1rem] font-bold">Se nya uppdrag</span>
              {newCount > 0 ? (
                <span className="velio-pop-in grid h-7 min-w-7 place-items-center rounded-full bg-[#0052FF] px-2 text-[0.8125rem] font-extrabold tabular-nums">{newCount}</span>
              ) : null}
              <span className="grid size-10 place-items-center rounded-full bg-white/12">
                <ChevronRight className="velio-nudge size-5" />
              </span>
            </button>

            {/* Neighbourhood job map preview */}
            {listedJobs.length || ownOpen.length ? (
              <section style={{ ["--stagger" as string]: 6 }} className="velio-card-in -mx-4 mt-6 sm:mx-0">
                <div className="relative h-56 overflow-hidden sm:rounded-[1.5rem]">
                  <JobMap
                    pins={[...ownOpen, ...listedJobs].map((job) => ({
                      id: job.id,
                      serviceId: job.serviceId,
                      own: job.ownerId === accountId,
                      ...jobPoint({ id: job.id, place: job.address, lat: job.lat, lng: job.lng }),
                    }))}
                    onSelect={(id) => {
                      setMapFocus(id);
                      setOffersOpen(true);
                    }}
                  />
                  <div className="pointer-events-none absolute inset-x-0 top-0 z-[500] flex items-center justify-between gap-2 p-3">
                    <span className="pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-[0.8125rem] font-bold text-[#111111] shadow-[0_4px_12px_rgba(0,0,0,0.12)]">
                      <span className="velio-live text-[#0052FF]" /> {listedJobs.length + ownOpen.length} uppdrag {canFilterDistance ? "nära dig" : "i dina kategorier"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMapFocus(null);
                      setOffersOpen(true);
                    }}
                    className="velio-tap absolute right-3 bottom-3 z-[500] inline-flex h-10 items-center gap-1.5 rounded-full bg-[#111111] px-4 text-[0.8125rem] font-bold text-white shadow-[0_8px_20px_rgba(0,0,0,0.25)]"
                  >
                    <MapIcon className="size-4" /> Öppna karta
                  </button>
                </div>
              </section>
            ) : null}

            {/* Profile strength & Guldram upsell */}
            {listing ? (
              <section className="mt-5 rounded-[1.4rem] border border-[#ECEEF1] bg-white p-4 shadow-[0_1px_2px_rgba(17,17,17,0.04)]">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-[1rem] font-extrabold text-[#111111]">Profilstyrka · {strength.percent}%</h2>
                      {isGold ? <GoldBadge compact /> : null}
                    </div>
                    <p className="mt-0.5 text-[0.8125rem] text-[#6B7280]">
                      {strength.percent >= 90 ? "Stark profil som lockar fler kunder." : "Fyll i fler detaljer för fler bokningar."}
                    </p>
                  </div>
                  {!isGold ? (
                    <button
                      type="button"
                      onClick={() => setGoldOpen(true)}
                      className="velio-tap shrink-0 rounded-full bg-gradient-to-r from-[#9A6B13] via-[#D4AF37] to-[#9A6B13] px-3 py-1.5 text-[0.75rem] font-bold text-white shadow-xs"
                    >
                      Guldram · 79 kr/v
                    </button>
                  ) : null}
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#F3F4F6]">
                  <div
                    className="h-full rounded-full bg-[#111111] transition-all duration-300"
                    style={{ width: `${strength.percent}%` }}
                  />
                </div>
                {strength.tips.length > 0 ? (
                  <div className="mt-3 space-y-1.5">
                    {strength.tips.map((tip) => (
                      <button
                        key={tip.id}
                        type="button"
                        onClick={() => (tip.action === "gold" ? setGoldOpen(true) : setSheet("onboard"))}
                        className="flex w-full items-center justify-between gap-2 rounded-xl bg-[#F8FAFC] px-3 py-2 text-left text-[0.8125rem] font-medium text-[#111111] active:bg-[#F1F5F9]"
                      >
                        <span className="truncate">{tip.label}</span>
                        <span className="shrink-0 font-bold text-[#6B7280]">→</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* Live job feed */}
            <section className="mt-7">
              <div className="mb-3 flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[1.125rem] font-extrabold tracking-[-0.02em]">
                    {feedScope === "all" ? "Alla uppdrag i ditt område" : tradeNames.length === 1 ? `Uppdrag inom ${tradeNames[0]}` : "Uppdrag för dig"}
                  </h2>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] font-medium text-[#6B7280]">
                    <span className="velio-live text-[#15803D]" />
                    Live · uppdateras automatiskt
                  </p>
                </div>
                {listedJobs.length ? (
                  <button type="button" onClick={() => setOffersOpen(true)} className="velio-tap shrink-0 text-[0.8125rem] font-semibold text-[#0052FF]">
                    Visa alla
                  </button>
                ) : null}
              </div>
              <div className="mb-4 inline-flex rounded-full bg-[#F3F4F6] p-1" role="tablist" aria-label="Filtrera uppdrag">
                <button
                  type="button"
                  role="tab"
                  aria-selected={feedScope === "category"}
                  onClick={() => setFeedScope("category")}
                  className={cn(
                    "velio-tap rounded-full px-3.5 py-1.5 text-[0.8125rem] font-bold transition-colors",
                    feedScope === "category" ? "bg-[#111111] text-white" : "text-[#6B7280]",
                  )}
                >
                  Min kategori
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={feedScope === "all"}
                  onClick={() => setFeedScope("all")}
                  className={cn(
                    "velio-tap rounded-full px-3.5 py-1.5 text-[0.8125rem] font-bold transition-colors",
                    feedScope === "all" ? "bg-[#111111] text-white" : "text-[#6B7280]",
                  )}
                >
                  Alla
                </button>
              </div>
              {(feedScope === "category" && tradeNames.length === 0) || openJobs.length === 0 ? (
                <div className="velio-card-in rounded-[1.5rem] bg-[#F7F8FA] px-5 py-7 text-center" style={{ ["--stagger" as string]: 6 }}>
                  <div className="mx-auto mb-4 flex w-fit gap-1.5" aria-hidden>
                    {emojiChips.map((id, index) => (
                      <span key={id} className="velio-float grid size-10 place-items-center rounded-full text-lg shadow-sm ring-2 ring-white" style={{ background: badgeFor(id).bg, ["--stagger" as string]: index }}>
                        {badgeFor(id).emoji}
                      </span>
                    ))}
                  </div>
                  {tradeNames.length === 0 ? (
                    <>
                      <p className="text-[1.0625rem] font-extrabold">Publicera ditt yrke</p>
                      <p className="mx-auto mt-1 max-w-[17rem] text-[1rem] leading-relaxed text-[#6B7280]">Välj vad du gör, så dyker jobb upp här.</p>
                      <button type="button" onClick={() => setSheet("onboard")} className="velio-tap mt-4 h-12 w-full rounded-full bg-[#111111] text-[1rem] font-bold text-white">
                        Kom igång
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="text-[1.0625rem] font-extrabold">Inga nya uppdrag just nu</p>
                      <p className="mx-auto mt-1 max-w-[17rem] text-[1rem] leading-relaxed text-[#6B7280]">Nya jobb inom {tradeNames.join(", ")} syns här så fort de postas.</p>
                      <button type="button" onClick={() => now && setEditing(true)} className="velio-tap mt-4 h-12 w-full rounded-full bg-[#111111] text-[1rem] font-bold text-white">
                        Ställ in jobbtider
                      </button>
                      {canFilterDistance ? (
                        <button type="button" onClick={() => setAreaOpen(true)} className="velio-tap mt-2 h-11 w-full rounded-full text-[1rem] font-bold text-[#0052FF]">
                          Fel område? Byt jobbområde{areaLabel ? " (" + areaLabel + ")" : ""}
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-4 pb-2 lg:grid lg:grid-cols-1 lg:gap-4 lg:space-y-0">
                  {listedJobs.slice(0, 5).map((job, index) => (
                    <JobFeedCard key={job.id} job={job} index={index} onOpen={() => { setMapFocus(null); setConfirmFocus(job.id); setOffersOpen(true); }} />
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

function JobFeedCard({ job, index, onOpen }: { job: PostedJob; index: number; onOpen: () => void }) {
  const identities = useVelio((state) => state.identities);
  const isCompanyPoster = identities[job.ownerId ?? ""]?.kind === "company";
  const trade = serviceById(job.serviceId)?.name ?? "Uppdrag";
  const badge = badgeFor(job.serviceId);
  return (
    <article
      style={{ ["--stagger" as string]: Math.min(index + 6, 12) }}
      className={cn(
        "velio-card-in velio-lift overflow-hidden rounded-[1.4rem] border shadow-[0_1px_2px_rgba(17,17,17,0.04)]",
        isCompanyPoster ? HIRING_COMPANY_CARD_CLASS : "border-[#ECEEF1] bg-white",
      )}
    >
      <button type="button" onClick={onOpen} className="velio-tap group relative block h-40 w-full overflow-hidden text-left">
        <img src={jobImage(job.serviceId)} alt="" className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105" />
        <span className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/35 to-transparent" />
        <span className="absolute top-3 left-3 grid size-11 place-items-center rounded-full text-[1.375rem] shadow-md ring-[3px] ring-white" style={{ background: badge.bg }} aria-hidden>
          {badge.emoji}
        </span>
        <span className="absolute top-3.5 right-3 inline-flex items-center gap-1.5 rounded-full bg-[#0052FF] px-2.5 py-1 text-[0.8125rem] font-extrabold tracking-wide text-white">
          <span className="velio-live size-1.5 text-white" /> NY
        </span>
      </button>
      <div className="p-4 sm:p-5">
        {isCompanyPoster ? (
          <div className="mb-2">
            <HiringCompanyBadge label="Anlitande företag" compact />
          </div>
        ) : null}
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-[1.0625rem] leading-snug font-bold text-[#111111]">{job.text}</p>
          <span className="shrink-0 text-[1.0625rem] font-extrabold text-[#0052FF] tabular-nums">{bizPrice(jobPriceCard(job))}</span>
        </div>
        <p className="mt-1.5 flex items-center gap-1.5 text-[0.8125rem] text-[#6B7280]">
          <MapPin className="size-4 shrink-0 text-[#111111]" /> <span className="truncate">{job.address || trade}</span>
        </p>
        {job.when ? (
          <p className="mt-1 flex items-center gap-1.5 text-[0.8125rem] text-[#6B7280]">
            <Clock className="size-4 shrink-0 text-[#111111]" /> {job.when}
          </p>
        ) : null}
        <div className="mt-4 grid grid-cols-[1fr_1.6fr] gap-2.5">
          <button type="button" onClick={onOpen} className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[1rem] font-bold text-[#111111]">
            Visa
          </button>
          <button type="button" onClick={onOpen} className="velio-tap h-12 rounded-full bg-[#111111] text-[1rem] font-bold text-white">
            {jobOfferAmount(job) > 0 ? "Ta uppdrag" : "Skicka offert"}
          </button>
        </div>
      </div>
    </article>
  );
}

function OffersPage({
  offers,
  posted,
  ownPosted,
  initialPicked,
  initialConfirm,
  onBack,
  onTake,
  onDecline,
  onDeleteOwn,
  onManageOwn,
  areaChip,
}: {
  areaChip?: React.ReactNode;
  offers: Offer[];
  posted: Offer[];
  ownPosted: Offer[];
  initialPicked?: string | null;
  initialConfirm?: string | null;
  onBack: () => void;
  onTake: (id: string, amount?: number) => Promise<boolean> | boolean;
  onDecline: (id: string) => void;
  onDeleteOwn: (id: string) => void;
  onManageOwn: () => void;
}) {
  const [tab, setTab] = useState<"new" | "active" | "done">("new");
  const fresh = [...posted, ...offers.filter((offer) => offer.status === "new")];
  const [confirm, setConfirm] = useState<Offer | null>(() => (initialConfirm ? fresh.find((job) => job.id === initialConfirm) ?? null : null));
  const freshIds = fresh.map((job) => job.id).join("|");
  // "Visa" on the home feed opens the job right away, also when the job list arrives a moment later.
  useEffect(() => {
    if (!initialConfirm) return;
    const hit = fresh.find((job) => job.id === initialConfirm);
    if (hit) setConfirm((current) => current ?? hit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialConfirm, freshIds]);
  const active = offers.filter((offer) => offer.status === "active");
  const done = offers.filter((offer) => offer.status === "done");
  const base = tab === "new" ? fresh : tab === "active" ? active : done;
  const [filter, setFilter] = useState<string>("alla");
  const [view, setView] = useState<"map" | "list">("map");
  const [picked, setPicked] = useState<string | null>(initialPicked ?? null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // "Handla och hjälp" is always the first category pill; the rest follow the catalogue order.
  const cats = Array.from(new Set(["handla", ...base.map((job) => job.serviceId).filter((id): id is string => Boolean(id))])).sort(
    (a, b) => catalogIndex(a) - catalogIndex(b),
  );
  const list = base.filter((job) => {
    if (filter === "alla") return true;
    if (filter === "idag") return /idag|snart|asap|nu/i.test(job.when);
    return job.serviceId === filter;
  });
  const ownVisible = ownPosted.filter((job) => {
    if (tab !== "new") return false;
    if (filter === "alla") return true;
    if (filter === "idag") return /idag|snart|asap|nu/i.test(job.when);
    return job.serviceId === filter;
  });
  const pins = useMemo(
    () => [...ownVisible, ...list].map((job) => ({ id: job.id, serviceId: job.serviceId, own: job.own, ...jobPoint(job) })),
    [ownVisible, list],
  );
  const preview = picked ? ownVisible.find((job) => job.id === picked) ?? list.find((job) => job.id === picked) ?? null : null;
  const chips = [{ id: "alla", label: "Alla" }, { id: "idag", label: "Idag" }, ...cats.map((id) => ({ id, label: `${badgeFor(id).emoji} ${badgeFor(id).short}` }))];
  const pill = (active: boolean) =>
    cn(
      "velio-tap h-10 shrink-0 rounded-full px-4 text-[1rem] font-bold whitespace-nowrap transition-colors duration-200",
      active ? "bg-[#111111] text-white shadow-[0_6px_16px_rgba(17,17,17,0.22)]" : "bg-white text-[#111111] shadow-[0_2px_8px_rgba(17,17,17,0.10)]",
    );

  return (
    <div className="bg-white pb-8">
      <AppHeader onBack={onBack} />
      <div className="px-4 sm:px-6">
      <div className="velio-card-in mt-1 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-[2rem] leading-none font-extrabold tracking-[-0.03em] text-[#111111]">Se uppdrag</h1>
          <p className="mt-1.5 text-[1rem] text-[#6B7280]">Nya jobb från kunder som matchar din profil.</p>
          {areaChip ? <div className="mt-2.5 flex">{areaChip}</div> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1 rounded-full bg-[#F3F4F6] p-1" role="tablist" aria-label="Visa som">
          <button type="button" role="tab" aria-selected={view === "map"} onClick={() => setView("map")} className={cn("velio-tap inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-bold transition-colors duration-200", view === "map" ? "bg-[#111111] text-white" : "text-[#6B7280]")}>
            <MapIcon className="size-4" /> Karta
          </button>
          <button type="button" role="tab" aria-selected={view === "list"} onClick={() => { setView("list"); setPicked(null); }} className={cn("velio-tap inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-bold transition-colors duration-200", view === "list" ? "bg-[#111111] text-white" : "text-[#6B7280]")}>
            <List className="size-4" /> Lista
          </button>
        </div>
      </div>

      <div style={{ ["--stagger" as string]: 1 }} className="velio-card-in mt-5 flex items-center gap-1 rounded-full bg-[#F3F4F6] p-1 text-[1rem]">
        <button type="button" onClick={() => setTab("new")} className={cn("velio-tap transition-colors duration-200 flex flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-2.5 font-semibold", tab === "new" ? "bg-[#111111] text-white" : "text-[#4B5563]")}>
          Nya uppdrag
          <span className={cn("grid min-w-5 place-items-center rounded-full px-1.5 text-[0.8125rem] font-bold", tab === "new" ? "bg-[#0052FF] text-white" : "bg-white text-[#111111]")}>{fresh.length}</span>
        </button>
        <button type="button" onClick={() => setTab("active")} className={cn("velio-tap transition-colors duration-200 flex flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-2.5 font-semibold", tab === "active" ? "bg-[#111111] text-white" : "text-[#4B5563]")}>
          Pågående
          <span className={cn("grid min-w-5 place-items-center rounded-full px-1.5 text-[0.8125rem] font-bold", tab === "active" ? "bg-white text-[#111111]" : "bg-white text-[#111111]")}>{active.length}</span>
        </button>
        <button type="button" onClick={() => setTab("done")} className={cn("velio-tap transition-colors duration-200 flex-1 rounded-full px-2 py-2.5 font-semibold", tab === "done" ? "bg-[#111111] text-white" : "text-[#4B5563]")}>
          Avslutade
        </button>
      </div>
      </div>

      {view === "map" ? (
        <div style={{ ["--stagger" as string]: 2 }} className="velio-card-in relative mt-5 h-[24rem] overflow-hidden sm:mx-6 sm:rounded-[1.5rem] lg:h-[28rem]">
          <JobMap pins={pins} activeId={picked} onSelect={(id) => { setPicked(id); setConfirmDelete(false); }} />
          <div className="biz-scroll absolute inset-x-0 top-0 z-[500] flex gap-2 overflow-x-auto p-3">
            {chips.map((chip) => (
              <button key={chip.id} type="button" aria-pressed={filter === chip.id} onClick={() => { setFilter(chip.id); setPicked(null); setConfirmDelete(false); }} className={pill(filter === chip.id)}>
                {chip.label}
              </button>
            ))}
          </div>
          {!pins.length ? (
            <div className="velio-scale-in absolute inset-x-4 bottom-4 z-[500] rounded-[1.3rem] bg-white px-4 py-3.5 text-center text-[1rem] font-semibold text-[#111111] shadow-[0_8px_24px_rgba(0,0,0,0.16)]">
              Inga uppdrag på kartan just nu
              <span className="mt-0.5 block text-[0.8125rem] font-normal text-[#6B7280]">Nya jobb i dina yrken dyker upp här direkt.</span>
            </div>
          ) : null}
          {preview ? (
            <article key={preview.id} className="velio-sheet-up absolute inset-x-3 bottom-3 z-[500] overflow-hidden rounded-[1.4rem] bg-white shadow-[0_12px_32px_rgba(0,0,0,0.22)]">
              <div className="flex gap-3.5 p-3.5">
                <div className="relative shrink-0">
                  <img src={preview.image} alt="" className="size-[5.25rem] rounded-2xl object-cover" />
                  <span className="absolute -top-1.5 -left-1.5 grid size-9 place-items-center rounded-full text-[1.0625rem] shadow-md ring-[3px] ring-white" style={{ background: badgeFor(preview.serviceId).bg }} aria-hidden>{badgeFor(preview.serviceId).emoji}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="line-clamp-2 min-w-0 text-[1rem] leading-snug font-bold text-[#111111]">{preview.title}</p>
                    <button type="button" aria-label="Stäng" onClick={() => setPicked(null)} className="velio-tap -mt-1 -mr-1 grid size-8 shrink-0 place-items-center rounded-full bg-[#F3F4F6]">
                      <X className="size-4" />
                    </button>
                  </div>
                  {preview.own ? <p className="mt-1 text-[0.8125rem] font-bold tracking-wide text-[#111111]">Ditt uppdrag</p> : null}
                  <p className="mt-1 text-[1rem] font-extrabold text-[#111111] tabular-nums">{bizPrice(preview.price)}</p>
                  <p className="mt-1 flex items-center gap-1.5 truncate text-[0.8125rem] text-[#6B7280]">
                    <MapPin className="size-3.5 shrink-0 text-[#111111]" /> <span className="truncate">{preview.place}</span>
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-[#6B7280]">
                    <Clock className="size-3.5 shrink-0 text-[#111111]" /> {preview.when}
                  </p>
                </div>
              </div>
              <div className="px-3.5 pb-3.5">
                {preview.own ? (
                  confirmDelete ? (
                    <div>
                      <p className="mb-2 text-[1rem] leading-snug text-[#374151]">Ta bort uppdraget?</p>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button type="button" onClick={() => setConfirmDelete(false)} className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[1rem] font-bold text-[#111111]">Avbryt</button>
                        <button type="button" onClick={() => { onDeleteOwn(preview.id); setPicked(null); setConfirmDelete(false); }} className="velio-tap h-12 rounded-full bg-[#111111] text-[1rem] font-bold text-white">Ta bort</button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
                      <button type="button" onClick={onManageOwn} className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[1rem] font-bold text-[#111111]">Hantera</button>
                      <button type="button" onClick={() => setConfirmDelete(true)} className="velio-tap h-12 rounded-full bg-[#111111] text-[1rem] font-bold text-white">Ta bort uppdrag</button>
                    </div>
                  )
                ) : (
                  <div className="grid grid-cols-[1fr_1.6fr] gap-2.5">
                    <button type="button" onClick={() => setConfirm(preview)} className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[1rem] font-bold text-[#111111]">Visa</button>
                    {tab === "new" ? (
                      <button type="button" onClick={() => setConfirm(preview)} className="velio-tap h-12 rounded-full bg-[#111111] text-[1rem] font-bold text-white">{Number(preview.amount) > 0 ? "Ta uppdrag" : "Skicka offert"}</button>
                    ) : (
                      <button type="button" onClick={() => setPicked(null)} className="velio-tap h-12 rounded-full bg-[#111111] text-[1rem] font-bold text-white">Stäng</button>
                    )}
                  </div>
                )}
              </div>
            </article>
          ) : null}
        </div>
      ) : (
        <div className="biz-scroll mt-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:px-6">
          {chips.map((chip) => (
            <button key={chip.id} type="button" aria-pressed={filter === chip.id} onClick={() => setFilter(chip.id)} className={cn(pill(filter === chip.id), filter !== chip.id && "border border-[#ECEEF1] shadow-none")}>
              {chip.label}
            </button>
          ))}
        </div>
      )}

      <div className="px-4 sm:px-6">
      <div className={cn("space-y-4 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0", view === "map" ? "mt-6" : "mt-4")}>
        {view === "map" && list.length ? <h2 className="text-[1.125rem] font-extrabold tracking-[-0.02em] text-[#111111] lg:col-span-2">Alla uppdrag ({list.length})</h2> : null}
        {list.length ? list.map((job, index) => (
          <article key={`${tab}-${filter}-${job.id}`} style={{ ["--stagger" as string]: Math.min(index, 8) }} className="velio-card-in velio-lift overflow-hidden rounded-[1.4rem] border border-[#ECEEF1] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.04)]">
            <div className="relative h-40 w-full">
              <img src={job.image} alt="" className="h-full w-full object-cover" />
              <span className="absolute top-3 left-3 grid size-11 place-items-center rounded-full text-[1.375rem] ring-[3px] ring-white shadow-md" style={{ background: badgeFor(job.serviceId).bg }} aria-hidden>{badgeFor(job.serviceId).emoji}</span>
              {tab === "new" ? <span className="absolute top-3.5 right-3 inline-flex items-center gap-1.5 rounded-full bg-[#0052FF] px-2.5 py-1 text-[0.8125rem] font-bold tracking-wide text-white"><span className="velio-live size-1.5 text-white" /> NY</span> : null}
              {tab === "active" ? <span className="absolute top-3.5 right-3 rounded-full bg-[#E8F8EE] px-2.5 py-1 text-[0.8125rem] font-bold text-[#15803D]">Bekräftad</span> : null}
            </div>
            <div className="p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 text-[1.0625rem] leading-snug font-bold text-[#111111]">{job.title}</p>
                <span className="shrink-0 text-[1.0625rem] font-extrabold text-[#0052FF]">{bizPrice(job.price)}</span>
              </div>
              <p className="mt-1.5 flex items-center gap-1.5 text-[1rem] text-[#6B7280]">
                <MapPin className="size-4 shrink-0 text-[#111111]" /> <span className="truncate">{job.place}</span>
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-[1rem] text-[#6B7280]">
                <Calendar className="size-4 shrink-0 text-[#111111]" /> {job.when}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {job.category ? <span className="rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[0.8125rem] font-medium text-[#374151]">{job.category}</span> : null}
                <span className="rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[0.8125rem] font-medium text-[#374151]">{job.tag}</span>
              </div>
              {tab === "new" ? (
                <div className="mt-4 grid grid-cols-[1fr_2fr] gap-2.5">
                  <button type="button" onClick={() => onDecline(job.id)} className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[1rem] font-bold text-[#111111]">Dölj</button>
                  <button type="button" onClick={() => setConfirm(job)} className="velio-tap h-12 rounded-full bg-[#111111] text-[1rem] font-bold text-white">{Number(job.amount) > 0 ? "Visa och ta uppdrag" : "Visa och skicka offert"}</button>
                </div>
              ) : null}
            </div>
          </article>
        )) : (
          <div className="velio-card-in flex flex-col items-center py-10 text-center"><div className="mb-3 flex gap-1.5">{["handla","stad","trad","flytt","el","mon"].map((id, index) => <span key={id} className="velio-float grid size-9 place-items-center rounded-full text-[1.0625rem] ring-2 ring-white" style={{ background: badgeFor(id).bg, ["--stagger" as string]: index }} aria-hidden>{badgeFor(id).emoji}</span>)}</div><p className="text-[1rem] font-bold">Inga uppdrag här just nu</p><p className="mt-1 text-[1rem] text-muted">Nya jobb i dina yrken dyker upp här direkt.</p></div>
        )}
      </div>
      </div>
      {confirm ? (
        <JobSheet job={confirm} canAct={tab === "new" && !confirm.own} onClose={() => setConfirm(null)} onTake={onTake} />
      ) : null}
    </div>
  );
}

/** One job, opened from "Visa" or "Ta uppdrag": full details, and the offer (with a required price for quote jobs). */
function JobSheet({ job, canAct, onClose, onTake }: { job: Offer; canAct: boolean; onClose: () => void; onTake: (id: string, amount?: number) => Promise<boolean> | boolean }) {
  const needsPrice = !(Number(job.amount) > 0);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    if (busy) return;
    const amount = needsPrice ? Math.round(Number(price.replace(/\s/g, "").replace(",", "."))) : Number(job.amount);
    if (!(amount > 0)) {
      setError("Skriv ditt pris i kronor, till exempel 500.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const ok = await onTake(job.id, amount);
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="velio-backdrop-in fixed inset-0 z-40 flex flex-col justify-end bg-black/30" onClick={busy ? undefined : onClose}>
      <div role="dialog" aria-modal="true" aria-label="Uppdraget" className="velio-sheet-up max-h-[92dvh] overflow-y-auto rounded-t-[1.6rem] bg-white px-5 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:mx-auto lg:mb-6 lg:w-full lg:max-w-lg lg:rounded-[1.6rem]" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between">
          <span className="h-1 w-10 rounded-full bg-line" />
          <button type="button" onClick={onClose} disabled={busy} className="velio-tap flex h-11 items-center gap-1 rounded-full px-3 text-[1rem] font-semibold text-[#111111]">
            <X className="size-5" /> Stäng
          </button>
        </div>
        <h2 className="mt-1 text-[1.5rem] leading-tight font-extrabold tracking-[-0.02em]">{job.category || "Uppdrag"}</h2>
        <p className="mt-2 text-[1rem] leading-relaxed text-[#111111]">{job.title}</p>
        <div className="mt-4 space-y-2 rounded-[1.2rem] border border-line bg-white px-4 py-3 text-[1rem]">
          <p className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0" /> <span><span className="font-semibold">Plats:</span> {job.place || "Visas när du är bokad"}</span></p>
          <p className="flex items-start gap-2"><Clock className="mt-0.5 size-4 shrink-0" /> <span><span className="font-semibold">När:</span> {job.when || "Bestäms i chatten"}</span></p>
          <p><span className="font-semibold">Kundens pris:</span> {job.priceDetail || job.price}</p>
          {job.tag ? <p><span className="font-semibold">Kund:</span> {job.tag}</p> : null}
        </div>
        {canAct ? (
          <>
            {needsPrice ? (
              <label className="mt-4 block">
                <span className="block text-[1rem] font-semibold">Ditt pris för hela jobbet (kr)</span>
                <input
                  inputMode="numeric"
                  value={price}
                  onChange={(event) => { setPrice(event.target.value.replace(/[^\d\s,]/g, "")); setError(""); }}
                  placeholder="Till exempel 500"
                  aria-label="Ditt pris i kronor"
                  className="mt-2 h-14 w-full rounded-2xl border-2 border-[#111111] px-4 text-[1.25rem] font-bold outline-none"
                />
              </label>
            ) : (
              <p className="mt-4 text-[1rem] leading-snug text-[#111111]">Du erbjuder kunden jobbet för <span className="font-bold">{job.priceDetail || job.price}</span>.</p>
            )}
            <p className="mt-3 rounded-2xl bg-[#F3F4F6] px-4 py-3 text-[1rem] leading-snug text-[#111111]">
              Du får ett meddelande när kunden godkänt jobbet.
            </p>
            {error ? <p role="alert" className="mt-3 text-[1rem] font-semibold text-[#B91C1C]">{error}</p> : null}
            <button type="button" onClick={() => void send()} disabled={busy} className="velio-tap mt-4 h-14 w-full rounded-full bg-[#111111] text-[1.0625rem] font-bold text-white disabled:opacity-70">
              {busy ? "Skickar…" : needsPrice ? "Skicka offert" : "Ta uppdrag"}
            </button>
          </>
        ) : null}
        <button type="button" onClick={onClose} disabled={busy} className="velio-tap mt-2 h-12 w-full rounded-full border border-line bg-white text-[1rem] font-semibold">
          {canAct ? "Avbryt" : "Stäng"}
        </button>
      </div>
    </div>
  );
}

function HoursEditor(props: {
  now: Date;
  schedule: WorkSchedule;
  setSchedule: (schedule: WorkSchedule) => void;
  breakOn: boolean;
  breakFrom: string;
  breakTo: string;
  setBreakOn: (on: boolean) => void;
  setBreakFrom: (value: string) => void;
  setBreakTo: (value: string) => void;
  onBack: () => void;
  onSave: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const [openDay, setOpenDay] = useState<number | null>(null);
  const [breakOpen, setBreakOpen] = useState(false);
  const dates = weekDates(props.now, offset);
  const title = offset === 0 ? "Denna vecka" : offset === 1 ? "Nästa vecka" : offset === -1 ? "Förra veckan" : rangeLabel(props.now, offset);

  const update = (date: Date, patch: Partial<DayHours>) => {
    const current = hoursOn(props.schedule, date);
    props.setSchedule(withDateHours(props.schedule, date, { ...current, ...patch }));
  };

  return (
    <div className="bg-cream pb-6">
      <AppHeader onBack={props.onBack} />
      <div className="px-4">
      <h1 className="mt-2 text-[2rem] leading-none font-extrabold tracking-[-0.03em]">Jobbtider</h1>
      <p className="mt-2 text-[1rem] text-muted">Välj dagar och tider du kan jobba.</p>

      <div className="mt-4 flex items-center justify-between rounded-full border border-line bg-paper/80 backdrop-blur-xl px-2 py-2">
        <button type="button" aria-label="Föregående vecka" onClick={() => setOffset(offset - 1)} className="grid size-8 place-items-center">
          <ChevronLeft className="size-4" />
        </button>
        <div className="text-center">
          <p className="flex items-center justify-center gap-2 font-semibold">
            <Calendar className="size-4" /> {title}
          </p>
          <p className="text-[1rem] text-muted">{rangeLabel(props.now, offset)}</p>
        </div>
        <button type="button" aria-label="Nästa vecka" onClick={() => setOffset(offset + 1)} className="grid size-8 place-items-center">
          <ChevronRight className="size-4" />
        </button>
      </div>

      <div className="mt-3 space-y-2">
        {dates.map((date, index) => {
          const day = hoursOn(props.schedule, date);
          const isToday = sameLocalDay(date, props.now);
          return (
            <div key={date.toDateString()} className={cn("rounded-2xl border bg-paper/80 backdrop-blur-xl px-3 py-3", isToday ? "border-ok" : "border-line")}>
              <div className="flex items-center gap-3">
                <div className="w-16">
                  <p className="font-semibold">{isToday ? "Idag" : dayLabels[weekdayIndex(date)]}</p>
                  <p className="text-[0.8125rem] text-muted">
                    {date.getDate()} {monthName(date)}
                  </p>
                </div>
                <button
                  type="button"
                  aria-pressed={day.on}
                  onClick={() => update(date, { on: !day.on })}
                  className={cn("velio-tap relative h-7 w-12 shrink-0 rounded-full transition-colors duration-300", day.on ? "bg-[#16A34A]" : "bg-line")}
                >
                  <span className={cn("absolute top-0.5 left-0.5 size-6 rounded-full bg-white shadow-sm transition-transform duration-300 [transition-timing-function:var(--ease-pop)]", day.on ? "translate-x-5" : "translate-x-0")} />
                </button>
                {day.on ? (
                  <button type="button" onClick={() => setOpenDay(openDay === index ? null : index)} className="ml-auto flex items-center gap-2 rounded-full border border-line px-3 py-2 text-[1rem]">
                    {day.from} – {day.to}
                    <ChevronRight className={cn("size-4 text-muted transition-transform duration-200", openDay === index && "rotate-90")} />
                  </button>
                ) : (
                  <span className="ml-auto text-[1rem] text-muted">Ej tillgänglig</span>
                )}
              </div>
              {day.on && openDay === index ? (
                <div className="mt-3 flex items-center gap-2">
                  <HourSelect value={day.from} options={START_HOUR_OPTIONS} onChange={(from) => update(date, { from })} />
                  <span>–</span>
                  <HourSelect value={day.to} options={END_HOUR_OPTIONS} onChange={(to) => update(date, { to })} />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="mt-3 rounded-2xl border border-line bg-paper/80 backdrop-blur-xl px-3 py-3">
        <div className="flex items-center gap-3">
          <Coffee className="size-5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Rast (valfritt)</span>
            <span className="block text-[0.8125rem] text-muted">Lägg till en rasttid som gäller dina arbetsdagar.</span>
          </span>
          <button type="button" aria-pressed={props.breakOn} onClick={() => props.setBreakOn(!props.breakOn)} className={cn("velio-tap relative h-7 w-12 shrink-0 rounded-full transition-colors duration-300", props.breakOn ? "bg-[#16A34A]" : "bg-line")}>
            <span className={cn("absolute top-0.5 left-0.5 size-6 rounded-full bg-white shadow-sm transition-transform duration-300 [transition-timing-function:var(--ease-pop)]", props.breakOn ? "translate-x-5" : "translate-x-0")} />
          </button>
        </div>
        {props.breakOn ? (
          <>
            <button type="button" onClick={() => setBreakOpen(!breakOpen)} className="mt-3 flex items-center gap-2 rounded-full border border-line px-3 py-2 text-[1rem]">
              {props.breakFrom} – {props.breakTo}
              <span className="text-muted">✎</span>
            </button>
            {breakOpen ? (
              <div className="mt-2 flex items-center gap-2">
                <HourSelect value={props.breakFrom} options={START_HOUR_OPTIONS} onChange={props.setBreakFrom} />
                <span>–</span>
                <HourSelect value={props.breakTo} options={END_HOUR_OPTIONS} onChange={props.setBreakTo} />
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      <button type="button" onClick={props.onSave} className="velio-tap mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-brown py-3.5 font-semibold text-white">
        Spara jobbtider <Check className="size-4" />
      </button>
      </div>
    </div>
  );
}

function HourSelect({ value, options = START_HOUR_OPTIONS, onChange }: { value: string; options?: string[]; onChange: (value: string) => void }) {
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} className="flex-1 rounded-full border border-line bg-white px-3 py-2 text-[1rem]">
      {options.map((hour) => (
        <option key={hour}>{hour}</option>
      ))}
    </select>
  );
}
