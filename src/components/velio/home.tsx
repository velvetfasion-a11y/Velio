import { openBecomeHelper } from "@/lib/velio/helper-entry";
import { chatRoleForPeer, chatVisibleInMode } from "@/lib/velio/chat-roles";
import { useEffect, useRef, useState } from "react";
import { applyHiddenForMe } from "@/lib/velio/chat-actions";
import { chatListPreview } from "@/lib/velio/chat-preview";
import {
  ArrowLeft,
  BadgeCheck,
  Calculator,
  Calendar,
  Check,
  ChevronRight,
  ClipboardList,
  Clock,
  CircleEllipsis,
  Drill,
  Droplets,
  Eye,
  Hammer,
  Heart,
  KeyRound,
  Laptop,
  Leaf,
  MapPin,
  Search,
  Shield,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Star,
  Truck,
  UserRound,
  Users,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { distanceKm, distanceLabel, greetingName, isDiscoverable, providerCoords, providerById, providerTradeNames, resolveServiceId, serviceById, services, subcategoryById, type ServiceIcon, type ServiceId } from "@/lib/velio/data";
import { runWithBankId } from "@/lib/velio/bankid-gate";
import { hasLiveIdentity } from "@/lib/velio/identity-label";
import { useVelio } from "@/lib/velio/store";
import { excludeOwnProviders } from "@/lib/velio/helper-avatar-privacy";
import { jobPriceDetail, listingPriceUnit } from "@/lib/velio/price";
import { AppHeader, VelioWordmark } from "@/components/velio/header";
import { markThreadRead, unreadCount } from "@/components/velio/chat-chrome";
import { cn } from "@/lib/cn";
import { FSkattBadge } from "@/components/velio/fskatt";
import { ActiveMark, BottomSheet, Btn, GOLD_CARD_CLASS, GoldBadge, HIRING_COMPANY_CARD_CLASS, HiringCompanyBadge, RatingOrNew, SellerBadge, StepProgress, TrustNote } from "@/components/velio/ui";
import { activityLabel, compareProviderPriority, isDemotedByInactivity, isGoldActive, isHiringCompany, isVisibleInDiscovery } from "@/lib/velio/activity";
import { HelperAvatar } from "@/components/velio/helper-avatar";
import { asset } from "@/lib/velio/asset";
import "./customer-home.css";
import { badgeFor } from "@/lib/velio/category-badge";
import type { AddressHit } from "@/lib/velio/geo";
import { AddressSearch } from "@/components/velio/address-search";
import { JobPhotoPicker, JobPhotos } from "@/components/velio/job-photos";
import { ModerationNotice, ModerationResultSheet } from "@/components/velio/moderation-ui";
import { precheckTextLocally, type ModerationDecision } from "@/lib/velio/moderation";
import { jobPhotosFromData, resolveJobWizardContext, resumedJobCategory, type JobWizardContext } from "@/lib/velio/job-wizard";

const icons: Record<ServiceIcon, LucideIcon> = {
  zap: Zap,
  sparkles: Sparkles,
  leaf: Leaf,
  wrench: Wrench,
  shield: Shield,
  hammer: Hammer,
  user: UserRound,
  users: Users,
  calculator: Calculator,
  key: KeyRound,
  eye: Eye,
  truck: Truck,
  drill: Drill,
  droplets: Droplets,
  heart: Heart,
  laptop: Laptop,
  ellipsis: CircleEllipsis,
  "shopping-bag": ShoppingBag,
};

const popular = services
  .filter((service) => service.popular)
  .map((service) => ({ id: service.id, label: service.name, icon: icons[service.icon], image: service.image }));

function matchesService(query: string, id: ServiceId) {
  const service = serviceById(id);
  if (!service) return false;
  const hay = [service.name, service.desc, service.intro, ...service.subcategories.flatMap((item) => [item.name, item.desc])]
    .join(" ")
    .toLowerCase();
  return hay.includes(query);
}

export function ServiceIcon({ name, className }: { name: ServiceIcon; className?: string }) {
  const Icon = icons[name];
  return <Icon className={className} aria-hidden="true" />;
}

export function CategoryGrid({ compact = false, filter = true }: { compact?: boolean; filter?: boolean }) {
  const openService = useVelio((state) => state.openService);
  const search = useVelio((state) => state.search);
  const query = filter ? search.trim().toLowerCase() : "";
  const visible = services.filter((service) => !query || matchesService(query, service.id));

  if (!visible.length) {
    return <p className="mb-6 text-[1rem] text-muted">Inga tjänster matchar “{search.trim()}”.</p>;
  }

  return (
    <div className={cn(compact ? "mb-6 flex gap-3 overflow-x-auto pb-1" : "mb-7 grid grid-cols-4 gap-x-2 gap-y-4")}>
      {visible.map((service) => (
        <button
          key={service.id}
          type="button"
          onClick={() => openService(service.id)}
          className={cn("flex flex-col items-center gap-2 text-center", compact && "w-20 shrink-0")}
        >
          <span className="grid size-14 place-items-center rounded-full bg-ink text-paper">
            <ServiceIcon name={service.icon} className="size-6" />
          </span>
          <span className="text-[0.8125rem] leading-tight font-semibold">{service.name}</span>
        </button>
      ))}
    </div>
  );
}

export function Home() {
  const search = useVelio((state) => state.search);
  const setSearch = useVelio((state) => state.setSearch);
  const setSheet = useVelio((state) => state.setSheet);
  const openService = useVelio((state) => state.openService);
  const profile = useVelio((state) => state.profile);
  const directory = useVelio((state) => state.directory);
  const addresses = useVelio((state) => state.addresses);
  const activeAddressId = useVelio((state) => state.activeAddressId);
  const userLocation = useVelio((state) => state.userLocation);
  const favorites = useVelio((state) => state.favorites);
  const toggleFavorite = useVelio((state) => state.toggleFavorite);
  const posted = useVelio((state) => state.posted);
  const bookings = useVelio((state) => state.bookings);
  const firstName = greetingName(profile.name);
  const loggedIn = useVelio((state) => state.loggedIn);
  const accountId = useVelio((state) => state.accountId);
  const openAddressSheet = useVelio((state) => state.openAddressSheet);
  const [showAll, setShowAll] = useState(false);
  const query = search.trim().toLowerCase();
  // A search that narrows Hem to one category is the current context for the lower create buttons.
  const searchCategories = query ? services.filter((service) => matchesService(query, service.id)) : [];
  const searchContext: JobWizardContext = { serviceId: searchCategories.length === 1 ? searchCategories[0].id : null };
  const cards = popular.filter((item) => !query || matchesService(query, item.id));
  const extra = services.filter((service) => !service.popular && service.id !== "annat");
  const annat = services.find((service) => service.id === "annat");
  const activeAddress = addresses.find((item) => item.id === activeAddressId) ?? null;
  const origin =
    activeAddress?.lat != null && activeAddress.lng != null
      ? { lat: activeAddress.lat, lng: activeAddress.lng }
      : userLocation
        ? { lat: userLocation.lat, lng: userLocation.lng }
        : null;
  // Customer discovery never lists the signed-in person's own helper profile, private helpers, or >90d inactive helpers.
  const people = excludeOwnProviders(directory, { accountId, loggedIn })
    .filter(
      (person) =>
        isVisibleInDiscovery(person) &&
        (!query ||
          person.name.toLowerCase().includes(query) ||
          person.area.toLowerCase().includes(query) ||
          serviceById(person.serviceId)?.name.toLowerCase().includes(query) ||
          person.serviceIds?.some((id) => serviceById(id)?.name.toLowerCase().includes(query)) ||
          person.otherTrade?.toLowerCase().includes(query)),
    )
    .sort((a, b) => {
      const prio = compareProviderPriority(a, b);
      if (prio !== 0) return prio;
      if (!origin) return 0;
      const left = distanceKm(origin, providerCoords(a));
      const right = distanceKm(origin, providerCoords(b));
      return left - right;
    });

  // Recently hired helpers shown at the bottom of Home ("Senast anlitade").
  const recentHiredIds: string[] = [];
  const seenHired = new Set<string>();
  for (const job of posted) {
    if (accountId && job.ownerId === accountId && job.workerId && job.status !== "cancelled" && !seenHired.has(job.workerId)) {
      seenHired.add(job.workerId);
      recentHiredIds.push(job.workerId);
    }
  }
  for (const b of bookings) {
    if (b.providerId && b.status !== "declined" && !seenHired.has(b.providerId)) {
      seenHired.add(b.providerId);
      recentHiredIds.push(b.providerId);
    }
  }
  const recentHired = recentHiredIds
    .map((id) => directory.find((p) => p.id === id) ?? providerById(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p && p.id !== accountId))
    .slice(0, 6);

  return (
    <div className="bg-cream">
      <section className="relative vh-home" data-testid="customer-home-hero">
        <AppHeader tone="home" />
        <div className="vh-home-photo">
          <picture>
            <source media="(max-width: 768px)" srcSet={asset("/velio/home-grocery-780.webp")} type="image/webp" />
            <img
              src={asset("/velio/home-grocery.webp")}
              alt=""
              width={1200}
              height={675}
              fetchPriority="high"
              decoding="async"
            />
          </picture>
          <div className="vh-home-copy">
            <p className="velio-card-in vh-home-greeting">
              {loggedIn && firstName ? "Hej " + firstName + "!" : "Hej!"}
            </p>
            <h1 className="velio-card-in vh-home-title" style={{ ["--stagger" as string]: 1 }}>
              Vad behöver<br />du hjälp med<br />idag?
            </h1>
          </div>
        </div>

        <div className="relative z-10 vh-home-actions px-4 sm:px-6">
          <label className="velio-pop-in vh-home-search">
            <Search className="size-5 shrink-0" aria-hidden="true" />
            <input
              aria-label="Sök efter en tjänst"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Sök efter en tjänst"
            />
            <button type="button" aria-label="Filtrera" onClick={() => setSheet("filters")} className="velio-tap vh-home-filter">
              <SlidersHorizontal className="size-5" aria-hidden="true" />
            </button>
          </label>
          <button
            type="button"
            onClick={() => setSheet("job", { serviceId: null })}
            className="velio-tap velio-nudge-parent vh-home-create"
          >
            Skapa uppdrag <span aria-hidden className="velio-nudge inline-block">→</span>
          </button>
          {!loggedIn ? (
            <div className="biz-scroll -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
              <button type="button" onClick={() => openAddressSheet()} className="velio-tap flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[#111111] px-4 text-[0.8125rem] font-semibold text-white">
                <MapPin className="size-4" /> Välj område
              </button>
              {[
                { id: "handla", label: "🛍️ Handla och hjälp" },
                { id: "stad", label: "🧹 Städning" },
                { id: "trad", label: "🌿 Trädgård" },
                { id: "flytt", label: "📦 Flytt" },
                { id: "el", label: "⚡ El" },
              ].map((chip, index) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => openService(chip.id as ServiceId)}
                  style={{ ["--stagger" as string]: index + 2 }}
                  className="velio-card-in velio-tap h-9 shrink-0 rounded-full border border-line bg-white px-4 text-[0.8125rem] font-semibold whitespace-nowrap text-ink"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="mt-4 grid grid-cols-3 gap-2.5 pb-1 text-[0.8125rem] text-ink lg:max-w-2xl">
            <Trust icon={Zap} label="Snabbt & enkelt" />
            <Trust icon={ShieldCheck} label="Trygga hjälpare" />
            <Trust icon={Star} label="Betyg & omdömen" />
          </div>
        </div>
      </section>

      <section className="px-4 pt-6 sm:px-6">
        <div className="mb-4 flex items-end justify-between">
          <h2 className="ios-section text-[1.35rem]">Populära tjänster</h2>
          <button type="button" onClick={() => setShowAll((value) => !value)} className="velio-tap text-[1rem] text-muted">
            {showAll ? "Visa färre" : "Visa alla →"}
          </button>
        </div>
        {cards.length ? (
          // Three-up through the phone frame (max-w-phone until lg). Wider columns only once the shell opens up.
          <div lang="sv" className="grid grid-cols-3 gap-2.5 sm:gap-3 lg:grid-cols-6 lg:gap-3.5 xl:grid-cols-8">
            {cards.map((item, index) => (
              <PhotoTile key={item.id} index={index} label={item.label} image={item.image} icon={item.icon} onClick={() => openService(item.id)} />
            ))}
            {showAll
              ? extra
                  .filter((service) => !query || matchesService(query, service.id))
                  .map((service) => (
                    <PhotoTile
                      key={service.id}
                      label={service.name}
                      image={service.image}
                      icon={icons[service.icon]}
                      onClick={() => openService(service.id)}
                    />
                  ))
              : null}
            {annat && (!query || matchesService(query, annat.id)) ? (
              <button
                type="button"
                onClick={() => openService(annat.id)}
                className="velio-card-in velio-tap velio-lift relative flex aspect-[4/5] min-w-0 flex-col items-center justify-center gap-2.5 overflow-hidden rounded-2xl border border-[#ECEEF1] bg-[#F7F8FA] px-2 text-center"
              >
                <span className="grid size-12 place-items-center rounded-full bg-white text-[#111111] shadow-[0_4px_12px_rgba(0,0,0,0.08)]" aria-hidden>
                  <span className="flex gap-1"><span className="size-1.5 rounded-full bg-current" /><span className="size-1.5 rounded-full bg-current" /><span className="size-1.5 rounded-full bg-current" /></span>
                </span>
                <span className="text-[0.8125rem] leading-tight font-semibold text-[#111111] lg:text-[1rem]">{annat.name}</span>
              </button>
            ) : null}
          </div>
        ) : (
          <p className="text-[1rem] text-muted">Inga tjänster matchar “{search.trim()}”.</p>
        )}
      </section>

      <section className="px-4 pt-7 sm:px-6">
        <button
          type="button"
          onClick={() => setSheet("job", searchContext)}
          className="velio-card-in velio-tap velio-lift relative block w-full overflow-hidden rounded-[1.6rem] bg-gradient-to-br from-[#111111] via-[#1C1917] to-[#292524] p-5 text-left text-white shadow-[0_10px_28px_rgba(17,17,17,0.18)]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-1 text-[0.75rem] font-semibold text-white/90">
                <Sparkles className="size-3.5 text-[#FACC15]" /> Snabbt & enkelt
              </span>
              <span className="mt-2.5 block text-[1.35rem] leading-tight font-extrabold tracking-[-0.02em]">
                Skapa ett uppdrag
              </span>
              <span className="mt-1 block max-w-[16rem] text-[0.875rem] leading-snug text-white/75">
                Beskriv vad du behöver hjälp med och få svar från tillgängliga hjälpare.
              </span>
            </div>
            <div className="flex shrink-0 -space-x-2 pt-1" aria-hidden>
              {["stad", "trad", "flytt"].map((id) => (
                <span key={id} className="grid size-9 place-items-center rounded-full text-base ring-2 ring-[#1C1917]" style={{ background: badgeFor(id).bg }}>
                  {badgeFor(id).emoji}
                </span>
              ))}
            </div>
          </div>
          <span className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-[0.875rem] font-bold text-[#111111]">
            Skapa uppdrag <span aria-hidden>→</span>
          </span>
        </button>
      </section>

      <section className="px-4 pt-7 pb-8 sm:px-6">
        <div className="mb-4 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="ios-section text-[1.25rem]">Hjälpare nära dig</h2>
            <p className="mt-0.5 truncate text-[0.8125rem] text-[#6B7280]">
              {activeAddress ? `${activeAddress.label} · ${activeAddress.line.split(",")[0]}` : people.length ? `${people.length} ${people.length === 1 ? "publicerad profil" : "publicerade profiler"} i Stockholm` : "Publicerade profiler i Stockholm"}
            </p>
          </div>
          <button type="button" onClick={() => void openBecomeHelper()} className="velio-tap shrink-0 text-[0.8125rem] leading-normal font-semibold text-[#1F3D2B]">
            Bli hjälpare →
          </button>
        </div>
        {people.length === 0 ? (
          <NearbyEmpty
            filtered={Boolean(query)}
            onAll={() => setSearch("")}
            onJob={() => setSheet("job", searchContext)}
            onProfile={() => void openBecomeHelper()}
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {people.slice(0, 6).map((provider, index) => {
                const km = origin ? distanceKm(origin, providerCoords(provider)) : null;
                return (
                  <ProviderCard
                    key={provider.id}
                    index={index}
                    name={provider.name}
                    rating={provider.rating}
                    reviews={provider.reviews}
                    photo={provider.photo ?? ""}
                    provider={provider}
                    serviceId={provider.serviceId}
                    sellerKind={provider.sellerKind}
                    trade={providerTradeNames(provider)[0] ?? serviceById(provider.serviceId)?.name ?? "Tjänster"}
                    place={provider.place ?? provider.area}
                    distance={distanceLabel(km)}
                    price={provider.price}
                    unit={listingPriceUnit(provider.offers, provider.price)}
                    saved={favorites.includes(provider.id)}
                    onSave={() => toggleFavorite(provider.id)}
                    onOpen={() => useVelio.getState().openProvider(provider.id)}
                  />
                );
              })}
            </div>
            {people.length < 4 ? (
              <div style={{ ["--stagger" as string]: Math.min(people.length + 1, 8) }} className="velio-card-in mt-3.5 flex flex-wrap items-center gap-3.5 rounded-[1.4rem] bg-[#F7F8FA] p-4">
                <div className="flex -space-x-2" aria-hidden>
                  {["handla", "stad", "trad"].map((id) => (
                    <span key={id} className="grid size-9 place-items-center rounded-full text-[1.0625rem] ring-2 ring-[#F7F8FA]" style={{ background: badgeFor(id).bg }}>{badgeFor(id).emoji}</span>
                  ))}
                </div>
                <p className="min-w-[11rem] flex-1 text-[0.8125rem] leading-snug text-[#4B5563]">
                  <span className="block font-bold text-[#111111]">Fler proffs ansluter varje vecka</span>
                  Posta ditt uppdrag så hör de av sig till dig.
                </p>
                <button type="button" onClick={() => setSheet("job", searchContext)} className="velio-tap h-11 w-full shrink-0 rounded-full bg-[#111111] px-5 text-[1rem] font-bold text-white sm:w-auto">
                  Skapa uppdrag
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      {recentHired.length > 0 ? (
        <section className="px-4 pb-10 sm:px-6" aria-label="Senast anlitade">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 className="ios-section text-[1.2rem]">Senast anlitade</h2>
            <span className="text-[0.8125rem] text-[#6B7280]">Boka igen</span>
          </div>
          <div className="biz-scroll -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
            {recentHired.map((provider) => {
              const gold = isGoldActive(provider);
              const company = isHiringCompany(provider);
              return (
                <button
                  key={provider.id}
                  type="button"
                  onClick={() => useVelio.getState().openProvider(provider.id)}
                  className={cn(
                    "velio-tap flex w-56 shrink-0 items-center gap-3 rounded-[1.3rem] border bg-white p-3 text-left shadow-[0_1px_2px_rgba(17,17,17,0.04)]",
                    gold ? cn(GOLD_CARD_CLASS, "velio-guldram") : company ? HIRING_COMPANY_CARD_CLASS : "border-[#ECEEF1]",
                  )}
                >
                  <HelperAvatar
                    provider={provider}
                    photo={provider.photo ?? ""}
                    className="size-12 shrink-0 rounded-xl"
                    imgClassName="size-12 rounded-xl object-cover"
                    fallback={<span className="grid size-12 place-items-center rounded-xl bg-[#F3F4F6] text-base font-bold text-[#111111]">{provider.name.slice(0, 1)}</span>}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1">
                      <span className="truncate text-[0.9375rem] font-bold text-[#111111]">{provider.name}</span>
                      {gold ? <GoldBadge compact /> : null}
                      <FSkattBadge show={provider.hasFSkatt} compact />
                    </span>
                    <span className="block truncate text-[0.75rem] text-[#6B7280]">
                      {providerTradeNames(provider)[0] ?? serviceById(provider.serviceId)?.name ?? "Hjälpare"}
                    </span>
                    <span className="mt-0.5 block text-[0.75rem] font-semibold text-[#111111]">Visa profil →</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function NearbyEmpty({ filtered, onAll, onJob, onProfile }: { filtered: boolean; onAll: () => void; onJob: () => void; onProfile: () => void }) {
  return (
    <div className="velio-card-in rounded-[1.4rem] bg-[#F7F8FA] px-5 py-6 text-center">
      <div className="mx-auto mb-4 flex w-fit gap-1.5" aria-hidden>
        {["handla", "stad", "trad", "flytt", "el"].map((id, index) => (
          <span key={id} className="velio-float grid size-10 place-items-center rounded-full text-lg shadow-sm ring-2 ring-white" style={{ background: badgeFor(id).bg, ["--stagger" as string]: index }}>
            {badgeFor(id).emoji}
          </span>
        ))}
      </div>
      <p className="text-[1.0625rem] font-extrabold text-[#111111]">{filtered ? "Ingen matchar din sökning här" : "Proffsen är på väg in"}</p>
      <p className="mx-auto mt-1 max-w-[18rem] text-[1rem] leading-relaxed text-[#6B7280]">
        {filtered ? "Eller lägg upp ditt uppdrag." : "VELIO visar bara riktiga, publicerade profiler. Posta ditt uppdrag så hör tillgängliga proffs av sig."}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2.5">
        {filtered ? (
          <button type="button" onClick={onAll} className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[1rem] font-bold text-[#111111]">Visa alla områden</button>
        ) : (
          <button type="button" onClick={onProfile} className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[1rem] font-bold text-[#111111]">Bli hjälpare</button>
        )}
        <button type="button" onClick={onJob} className="velio-tap h-12 rounded-full bg-[#111111] text-[1rem] font-bold text-white">Skapa uppdrag</button>
      </div>
    </div>
  );
}

function Trust({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 rounded-2xl bg-paper px-1.5 py-2 text-center shadow-soft">
      <Icon className="size-3.5 shrink-0 text-brown" />
      <span className="leading-tight font-medium">{label}</span>
    </div>
  );
}

function PhotoTile({
  label,
  image,
  icon: Icon,
  onClick,
  index = 0,
}: {
  index?: number;
  label: string;
  image: string;
  icon: LucideIcon;
  onClick: () => void;
}) {
  // Phone tiles are ~110px wide (3-up). Use the 360w/600w category thumbs instead of the full-size photo.
  const thumb = /\/categories\/[^/]+\.webp$/.test(image) && !/-thumb(-360)?\.webp$/.test(image) ? image.replace(/\.webp$/, "-thumb-360.webp") : null;
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ ["--stagger" as string]: Math.min(index, 10) }}
      className="velio-card-in velio-tap group relative aspect-[4/5] min-w-0 overflow-hidden rounded-2xl text-left"
    >
      <img
        src={thumb ?? image}
        srcSet={thumb ? `${thumb} 360w, ${image.replace(/\.webp$/, "-thumb.webp")} 600w` : undefined}
        sizes={thumb ? "(min-width: 1280px) 140px, (min-width: 1024px) 16vw, 34vw" : undefined}
        alt=""
        loading={index > 7 ? "lazy" : undefined}
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
      />
      <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-ink/80 via-ink/35 to-transparent" />
      <span className="scrim-text absolute inset-x-1.5 bottom-2.5 flex flex-col items-start gap-1.5 text-[0.8125rem] leading-tight font-semibold break-words text-paper lg:text-[1rem]">
        <Icon className="size-[22px] shrink-0" />
        {label}
      </span>
    </button>
  );
}

function ProviderCard({
  index = 0,
  name,
  rating,
  reviews,
  photo,
  provider,
  serviceId,
  sellerKind,
  trade,
  place,
  distance,
  price,
  unit = "kr",
  saved,
  onSave,
  onOpen,
}: {
  index?: number;
  name: string;
  rating: number;
  reviews: number;
  photo: string;
  provider: { id: string; sellerKind?: "company" | "private"; companyForm?: string; title?: string; about?: string; name?: string; goldUntil?: number; lastActiveAt?: number; selfEmployed?: boolean; hiringCompany?: boolean };
  serviceId: string;
  sellerKind?: "company" | "private";
  trade: string;
  place: string;
  distance: string;
  price: number;
  unit?: "kr" | "kr/tim";
  saved: boolean;
  onSave: () => void;
  onOpen: () => void;
}) {
  const badge = badgeFor(serviceId);
  const gold = isGoldActive(provider);
  const company = isHiringCompany(provider);
  const activeText = activityLabel(provider.lastActiveAt);
  const recent = !isDemotedByInactivity(provider);
  return (
    <div
      style={{ ["--stagger" as string]: Math.min(index + 1, 8) }}
      className={cn(
        "velio-card-in velio-lift relative overflow-hidden rounded-[1.4rem] border bg-white shadow-[0_1px_2px_rgba(17,17,17,0.04)]",
        gold ? cn(GOLD_CARD_CLASS, "velio-guldram") : company ? HIRING_COMPANY_CARD_CLASS : "border-[#ECEEF1]",
      )}
    >
      <button type="button" onClick={onOpen} className="velio-tap group flex w-full items-center gap-3.5 p-3.5 pr-12 text-left">
        <span className="relative shrink-0">
          <HelperAvatar
            provider={provider}
            photo={photo}
            className="size-[4.5rem] rounded-2xl"
            imgClassName="size-[4.5rem] rounded-2xl object-cover object-[center_18%] transition-transform duration-500 ease-out group-hover:scale-105"
            fallback={
              <span className="grid size-[4.5rem] place-items-center rounded-2xl bg-[#F3F4F6] text-[1.6rem] font-extrabold text-[#111111]">{name.slice(0, 1)}</span>
            }
          />
          <span className="absolute -right-1.5 -bottom-1.5 grid size-8 place-items-center rounded-full text-[1rem] shadow-[0_4px_12px_rgba(0,0,0,0.18)] ring-[3px] ring-white" style={{ background: badge.bg }} aria-hidden>
            {badge.emoji}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[1rem] font-bold text-[#111111]">{trade}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[0.8125rem] text-[#6B7280]">{name}</span>
            {gold ? <GoldBadge compact /> : null}
            {company ? <HiringCompanyBadge compact /> : <SellerBadge sellerKind={sellerKind} />}
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] font-medium text-[#374151]">
            <RatingOrNew rating={rating} reviews={reviews} />
            <span className="inline-flex min-w-0 items-center gap-1 text-[#6B7280]">
              <MapPin className="size-3.5 shrink-0" />
              <span className="truncate">{distance || place}</span>
            </span>
          </span>
          {activeText ? (
            <span className="mt-1 block">
              <ActiveMark label={activeText} recent={recent} />
            </span>
          ) : null}
        </span>
        <span className="absolute top-[3.35rem] right-3.5 text-right text-[1rem] font-extrabold text-[#111111] tabular-nums whitespace-nowrap">
          <span className="block text-[0.8125rem] font-medium leading-tight text-[#6B7280]">från</span>
          {price ? `${price} ${unit}` : "Offert"}
        </span>
      </button>
      <button
        type="button"
        aria-label={saved ? `Ta bort ${name}` : `Spara ${name}`}
        onClick={onSave}
        className="velio-tap absolute top-3 right-3 grid size-8 place-items-center rounded-full bg-[#F3F4F6] text-[#111111]"
      >
        <Heart className={cn("size-4", saved && "fill-[#111111]")} />
      </button>
    </div>
  );
}

export function SearchScreen() {
  const search = useVelio((state) => state.search);
  const setSearch = useVelio((state) => state.setSearch);
  const openService = useVelio((state) => state.openService);
  const openProvider = useVelio((state) => state.openProvider);
  const query = search.trim().toLowerCase();
  const matched = services
    .filter((service) => !query || matchesService(query, service.id))
    .map((service) => ({ id: service.id, label: service.name, icon: icons[service.icon], image: service.image }));

  return (
    <div className="bg-cream px-4 pt-4">
      <h1 className="ios-title mb-3 text-[2.15rem]">Sök</h1>
      <label className="mb-5 flex items-center gap-2 rounded-full border border-line bg-paper px-4 py-3">
        <Search className="size-5 text-muted" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Sök tjänst, t.ex. städning, elektriker, renovering..."
          className="w-full bg-transparent text-[1rem] outline-none placeholder:text-muted"
        />
      </label>
      <div lang="sv" className="grid grid-cols-3 gap-2.5 sm:gap-3 lg:grid-cols-6 lg:gap-3.5 xl:grid-cols-8">
        {matched.map((item, index) => (
          <PhotoTile key={item.id} index={index} label={item.label} image={item.image} icon={item.icon} onClick={() => openService(item.id)} />
        ))}
      </div>
      <ProviderHits query={query} onOpen={openProvider} />
    </div>
  );
}

function ProviderHits({ query, onOpen }: { query: string; onOpen: (id: string) => void }) {
  const directory = useVelio((state) => state.directory);
  const accountId = useVelio((state) => state.accountId);
  const loggedIn = useVelio((state) => state.loggedIn);
  if (!query) return null;
  const hits = excludeOwnProviders(directory, { accountId, loggedIn }).filter(
    (provider) =>
      isDiscoverable(provider) &&
      (provider.name.toLowerCase().includes(query) ||
        serviceById(provider.serviceId)?.name.toLowerCase().includes(query) ||
        provider.serviceIds?.some((id) => serviceById(id)?.name.toLowerCase().includes(query)) ||
        provider.otherTrade?.toLowerCase().includes(query)),
  );
  if (!hits.length) return <p className="mt-4 text-[1rem] text-muted">Inga träffar bland publicerade profiler.</p>;
  return (
    <div className="mt-4 space-y-2">
      {hits.map((provider) => (
        <button
          key={provider.id}
          type="button"
          onClick={() => onOpen(provider.id)}
          className={cn("flex w-full items-center justify-between rounded-2xl bg-paper px-4 py-3 text-left", isGoldActive(provider) && "velio-guldram")}
        >
          {isGoldActive(provider) ? (
            <span className="mr-3 shrink-0">
              <HelperAvatar provider={provider} photo={provider.photo} className="size-11 rounded-full" imgClassName="size-11 rounded-full object-cover" />
            </span>
          ) : null}
          <span className={cn(isGoldActive(provider) && "min-w-0 flex-1")}>
            <span className="block font-semibold">{providerTradeNames(provider).join(" · ") || serviceById(provider.serviceId)?.name}</span>
            <span className="text-[1rem] text-muted">{provider.name}</span>
            {isGoldActive(provider) ? <span className="mt-1 block"><GoldBadge compact /></span> : null}
          </span>
          <RatingOrNew className="text-[1rem]" rating={provider.rating} reviews={provider.reviews} showCount={false} />
        </button>
      ))}
    </div>
  );
}

export function InboxScreen() {
  const accountMode = useVelio((state) => state.accountMode);
  const chats = useVelio((state) => state.chats);
  const peers = useVelio((state) => state.peers);
  const bookings = useVelio((state) => state.bookings);
  const blockedIds = useVelio((state) => state.blockedIds);
  const accountId = useVelio((state) => state.accountId);
  const jobOffers = useVelio((state) => state.jobOffers);
  const openThread = useVelio((state) => state.openThread);
  const closeSheet = useVelio((state) => state.closeSheet);
  const go = useVelio((state) => state.go);

  const [readyToCount, setReadyToCount] = useState(false);

  useEffect(() => {
    // Meddelanden is always the conversation list — never keep a chat sheet open here.
    closeSheet();
    // Unread badges read device-local markers, so only count after mount.
    const frame = window.requestAnimationFrame(() => setReadyToCount(true));
    return () => window.cancelAnimationFrame(frame);
  }, [closeSheet]);

  // Include booked providers even if a thread was never seeded (e.g. older sessions).
  const bookingPeerIds = bookings
    .filter((item) => item.status === "accepted" || item.status === "enroute" || item.status === "scheduled" || item.status === "requested")
    .map((item) => item.providerId)
    .filter((id) => !blockedIds.includes(id));

  const threadIds = Array.from(
    new Set([...Object.keys(chats), ...Object.keys(peers), ...bookingPeerIds].filter((id) => Boolean(id) && !blockedIds.includes(id))),
  ).filter((id) => (chats[id]?.length ?? 0) > 0 || bookingPeerIds.includes(id));

  // Role-aware lists: the customer view shows chats where I am the customer, the helper view chats where I am the helper.
  const visibleThreadIds = threadIds.filter((peerId) =>
    chatVisibleInMode(chatRoleForPeer(peerId, accountId || "", { offers: jobOffers }), accountMode === "business" ? "business" : "customer"),
  );

  const threads = visibleThreadIds
    .map((providerId) => {
      const messages = applyHiddenForMe(providerId, chats[providerId] ?? []).filter((message) => !message.deleted);
      const last = messages[messages.length - 1];
      const booking = bookings.find((item) => item.providerId === providerId);
      return { providerId, messages, last, booking };
    })
    .sort((a, b) => {
      const aTime = a.last?.time || "";
      const bTime = b.last?.time || "";
      if (aTime || bTime) return bTime.localeCompare(aTime);
      return (b.booking?.whenLabel || "").localeCompare(a.booking?.whenLabel || "");
    });

  return (
    <div className="min-h-full bg-white">
      <AppHeader />
      <div className="pt-4 pb-8">
        <div className="px-4">
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-[#0B0B0C]">Meddelanden</h1>
          <p className="mt-1 mb-2 text-[1rem] text-[#4B5563]">Betala alltid i VELIO – då är du skyddad.</p>
        </div>
        {threads.length === 0 ? (
          <div className="mx-4 mt-6 rounded-2xl bg-[#F8F9FA] px-5 py-8 text-center">
            <p className="text-[1.0625rem] font-semibold text-[#0B0B0C]">Inga meddelanden ännu</p>
            <p className="mt-1 text-[1rem] text-[#4B5563]">{accountMode === "business" ? "Chattar med kunder hamnar här." : "Dina chattar hamnar här."}</p>
            <button type="button" onClick={() => go("home")} className="mt-4 h-12 rounded-full bg-[#111111] px-5 text-[1rem] font-semibold text-white">
              {accountMode === "business" ? "Se nya uppdrag" : "Hitta hjälp"}
            </button>
          </div>
        ) : null}
        <ul>
          {threads.map(({ providerId, messages, last, booking }) => {
            const provider = providerById(providerId);
            const peer = peers[providerId];
            const name = provider?.name ?? peer?.name ?? "Kontakt";
            const initials =
              provider?.initials ??
              name
                .split(" ")
                .map((part) => part[0])
                .join("")
                .slice(0, 2)
                .toUpperCase();
            const card = [...messages].reverse().find((message) => message.card)?.card;
            const active = (provider?.etaMin ?? 0) > 0 && (provider?.etaMin ?? 99) <= 20;
            const presence =
              card?.kind === "enroute"
                ? "På väg"
                : card?.kind === "done"
                  ? "På plats"
                  : active
                    ? "Aktiv nu"
                    : null;
            const shown = chatListPreview(last, name);
            const preview =
              shown?.text ||
              (booking
                ? booking.status === "accepted"
                  ? "Bokning accepterad — öppna chatten"
                  : "Bokningsförfrågan"
                : "Öppna konversationen");
            const unread = readyToCount ? unreadCount(providerId, messages) : 0;
            const service = provider ? serviceById(provider.serviceId) : null;
            return (
              <li key={providerId} className={cn(isGoldActive(provider) && "velio-guldram")}>
                <button
                  type="button"
                  onClick={() => {
                    markThreadRead(providerId, messages.length);
                    openThread(providerId, peer && !provider ? { accountId: peer.id } : undefined);
                  }}
                  className="flex w-full items-center gap-3 px-4 text-left active:bg-[#F8F9FA]"
                >
                  <span className="relative shrink-0 py-3">
                    {provider ? (
                      <HelperAvatar
                        provider={provider}
                        photo={provider.photo}
                        className="size-12 rounded-full"
                        imgClassName="size-12 rounded-full object-cover"
                        fallback={
                          <span className="grid size-12 place-items-center rounded-full bg-[#111111] text-[1rem] font-semibold text-white">
                            {initials || "—"}
                          </span>
                        }
                      />
                    ) : (
                      <span className="grid size-12 place-items-center rounded-full bg-[#111111] text-[1rem] font-semibold text-white">
                        {initials || "—"}
                      </span>
                    )}
                    {active ? <span className="absolute right-0 bottom-3 size-3.5 rounded-full border-2 border-white bg-ok" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 border-b border-[#ECEEF1] py-3">
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1">
                        <span className={cn("truncate text-[1rem] text-[#0B0B0C]", unread ? "font-bold" : "font-semibold")}>{name}</span>
                        {provider && !provider.demo ? (
                          <BadgeCheck aria-label="Verifierad" className="velio-guldram-check size-4 shrink-0 fill-[#0052FF] text-white" />
                        ) : null}
                      </span>
                      <span className={cn("shrink-0 text-[0.8125rem]", unread ? "font-semibold text-[#0052FF]" : "text-[#5B6168]")}>{last?.time ?? ""}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span className={cn("min-w-0 flex-1 truncate text-[1rem]", unread ? "font-medium text-[#0B0B0C]" : "text-[#5B6168]")}>
                        {shown?.mine ? "Du: " : ""}
                        {preview}
                      </span>
                      {unread ? (
                        <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-[#0052FF] px-1.5 text-[0.8125rem] font-bold text-white">{unread > 9 ? "9+" : unread}</span>
                      ) : null}
                    </span>
                    {service || presence ? (
                      <span className="mt-0.5 block truncate text-[0.8125rem] text-[#5B6168]">
                        {service?.name}
                        {service && presence ? " · " : ""}
                        {presence ? <span className="font-medium text-ok">{presence}</span> : null}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export function HomeSheets() {
  const sheet = useVelio((state) => state.sheet);
  if (sheet === "menu") return <MenuSheet />;
  if (sheet === "job") return <JobSheet />;
  if (sheet === "filters") return <FilterSheet />;
  return null;
}

function MenuSheet() {
  const closeSheet = useVelio((state) => state.closeSheet);
  const go = useVelio((state) => state.go);
  return (
    <BottomSheet title="Meny" onClose={closeSheet}>
      <div className="space-y-2">
        <Btn variant="secondary" onClick={() => useVelio.getState().openAddressSheet()}>Välj adress</Btn>
        <Btn variant="secondary" onClick={() => go("history")}>Bokningar</Btn>
        <Btn variant="secondary" onClick={() => go("profile")}>Profil</Btn>
        <Btn variant="secondary" onClick={() => go("help")}>Hjälp</Btn>
      </div>
    </BottomSheet>
  );
}

type WhenMode = "asap" | "day";
type TimeWindow = "" | "morning" | "afternoon" | "evening";

const monthNames = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
const monthShort = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function stamp(date: Date) {
  return `${date.getDate()} ${monthShort[date.getMonth()]}`;
}

function timeSuffix(timeWindow: TimeWindow, clock: string) {
  if (timeWindow === "morning") return "förmiddag";
  if (timeWindow === "afternoon") return "eftermiddag";
  if (timeWindow === "evening") return "kväll";
  return clock;
}

function whenSummary(mode: WhenMode, start: Date | null, timeWindow: TimeWindow, clock: string) {
  const time = timeSuffix(timeWindow, clock);
  const withTime = (base: string) => (time ? `${base}, ${time}` : base);
  if (mode === "asap") return "Så snart som möjligt";
  if (mode === "day" && start) return withTime(stamp(start));
  return "";
}

/** Short card label for a picked day, e.g. "12 dec · Eftermiddag". */
function pickedDayLabel(start: Date | null, timeWindow: TimeWindow) {
  if (!start) return "";
  const time = timeSuffix(timeWindow, "");
  return time ? `${stamp(start)} · ${time.charAt(0).toUpperCase()}${time.slice(1)}` : stamp(start);
}

function currentJobAddress(): AddressHit | null {
  const state = useVelio.getState();
  const active = state.addresses.find((item) => item.id === state.activeAddressId);
  if (active) return { id: active.id, label: active.line, detail: active.label, lat: active.lat, lng: active.lng };
  // Current GPS position / typed / Senaste place chosen on Hem is the job address too.
  const here = state.locationOn ? state.userLocation : null;
  if (here?.label && here.label !== "Din plats") return { id: "current", label: here.label, detail: "Din plats", lat: here.lat, lng: here.lng };
  return null;
}

function JobSheet() {
  const closeSheet = useVelio((state) => state.closeSheet);
  const showToast = useVelio((state) => state.showToast);
  const addPosted = useVelio((state) => state.addPosted);
  const saveJobDraft = useVelio((state) => state.saveJobDraft);
  const jobDraft = useVelio((state) => state.jobDraft);
  const [entryContext] = useState<JobWizardContext>(() => {
    const state = useVelio.getState();
    const context = state.jobWizardContext ?? resolveJobWizardContext(undefined, { screen: state.screen, serviceId: state.serviceId });
    const service = resolveServiceId(context.serviceId);
    if (!service) return { serviceId: null, subcategoryId: null };
    const sub = subcategoryById(service.id, context.subcategoryId);
    return { serviceId: service.id, subcategoryId: sub?.id ?? (service.id === "annat" ? "annat" : null) };
  });
  const [serviceId, setServiceId] = useState<ServiceId | null>(() => (entryContext.serviceId as ServiceId | null));
  const [subcategoryId, setSubcategoryId] = useState<string | null>(() => entryContext.subcategoryId ?? null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [photosBusy, setPhotosBusy] = useState(false);
  const [photoReviewReportId, setPhotoReviewReportId] = useState<string | null>(null);
  const [moderationSheet, setModerationSheet] = useState<Exclude<ModerationDecision, "allow"> | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishedStatus, setPublishedStatus] = useState("open");
  const publishingRef = useRef(false);
  const [jobTitle, setJobTitle] = useState("");
  const [text, setText] = useState("");
  const [whenMode, setWhenMode] = useState<WhenMode>("asap");
  const [startDate, setStartDate] = useState<Date | null>(null);
  const [endDate, setEndDate] = useState<Date | null>(null);
  const [timeWindow, setTimeWindow] = useState<TimeWindow>("");
  const [clock, setClock] = useState("");
  const [pickedAddress, setPickedAddress] = useState<AddressHit | null>(() => currentJobAddress());
  const [budget, setBudget] = useState("");
  const [priceMode, setPriceMode] = useState<"quote" | "budget" | "fixed" | "hourly">("quote");
  const [estHours, setEstHours] = useState("");
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  const idVerified = useVelio((state) => state.idVerified);
  const idMethod = useVelio((state) => state.idMethod);
  const loggedIn = useVelio((state) => state.loggedIn);
  const go = useVelio((state) => state.go);
  const needsIdCheck = loggedIn && !hasLiveIdentity(idVerified, idMethod);
  const chosenWhen = whenSummary(whenMode, startDate, timeWindow, clock);
  useEffect(() => {
    if (done) return;
    if (step === 0 && text.trim().length < 3 && photos.length === 0) return;
    saveJobDraft({
      step,
      serviceId,
      subcategoryId,
      jobTitle,
      text,
      photos,
      whenMode,
      start: startDate ? startDate.toISOString() : null,
      end: endDate ? endDate.toISOString() : null,
      timeWindow,
      clock,
      address: pickedAddress,
      budget,
      priceMode,
      estHours,
    });
  }, [step, done, serviceId, subcategoryId, jobTitle, text, photos, whenMode, startDate, endDate, timeWindow, clock, pickedAddress, budget, priceMode, estHours, saveJobDraft]);
  const resumeJob = () => {
    const draft = jobDraft;
    if (!draft || photosBusy) return;
    const draftService = typeof draft.serviceId === "string" ? resolveServiceId(draft.serviceId)?.id ?? null : null;
    const draftSub = draftService && typeof draft.subcategoryId === "string" ? subcategoryById(draftService, draft.subcategoryId)?.id ?? null : null;
    const current = serviceId ? { serviceId, subcategoryId } : entryContext;
    const restored = resumedJobCategory(current, { serviceId: draftService, subcategoryId: draftSub });
    setServiceId(restored.serviceId as ServiceId | null);
    setSubcategoryId(restored.subcategoryId ?? (restored.serviceId === "annat" ? "annat" : null));
    if (typeof draft.step === "number") {
      const restoredStep = Math.max(0, Math.min(5, draft.step));
      setStep(!restored.serviceId ? 0 : !restored.sameCategory ? 1 : restoredStep);
    }
    if (restored.sameCategory) {
      if (typeof draft.jobTitle === "string") setJobTitle(draft.jobTitle);
      if (typeof draft.text === "string") setText(draft.text);
      setPhotos(jobPhotosFromData(draft));
    }
    if (typeof draft.whenMode === "string") setWhenMode(draft.whenMode === "asap" ? "asap" : typeof draft.start === "string" ? "day" : "asap");
    if (typeof draft.start === "string") setStartDate(new Date(draft.start));
    if (typeof draft.end === "string") setEndDate(new Date(draft.end));
    if (typeof draft.timeWindow === "string") setTimeWindow(draft.timeWindow as TimeWindow);
    if (typeof draft.clock === "string") setClock(draft.clock);
    if (draft.address && typeof draft.address === "object") setPickedAddress(draft.address as AddressHit);
    if (restored.sameCategory) {
      setBudget(typeof draft.budget === "string" ? draft.budget : "");
      if (draft.priceMode === "fixed" || draft.priceMode === "hourly" || draft.priceMode === "quote" || draft.priceMode === "budget") setPriceMode(draft.priceMode);
      if (typeof draft.estHours === "string") setEstHours(draft.estHours);
    }
  };
  // Two wide tiles per row with large text; the list scrolls instead of shrinking the text to fit.
  const catCols = 2;
  const stepNames = ["Tjänst", "Beskrivning", "Tid", "Plats", "Pris", "Granska"];


  const pickDate = (date: Date) => {
    const day = startOfDay(date);
    setStartDate(day);
    setEndDate(null);
  };

  const needsDetail = serviceId === "annat" || subcategoryId === "annat";
  const advance = () => {
    if (photosBusy) return;
    if (!serviceId) {
      setStep(0);
      return showToast("Välj en tjänst");
    }
    if (step === 1 && !subcategoryId) return showToast("Välj vad som ska göras");
    if (step === 1 && needsDetail && jobTitle.trim().length < 3) return showToast("Skriv en kort titel");
    if (step === 1 && text.trim().length < 8) return showToast(needsDetail ? "Beskriv vad du behöver hjälp med" : "Beskriv uppdraget lite till");
    if (step === 2) {
      if (!chosenWhen) return showToast("Välj ett datum, eller Så snart som möjligt");
    }
    if (step === 3 && !pickedAddress) return showToast("Välj en adress i listan, eller använd din plats");
    if (step === 4 && priceMode !== "quote" && (!/^\d+$/.test(budget) || Number(budget) <= 0)) return showToast("Skriv ett pris i hela kronor");
    if (step === 4 && priceMode === "hourly" && estHours && !/^\d+([.,]\d+)?$/.test(estHours)) return showToast("Skriv timmarna som ett tal");
    setStep((current) => Math.min(5, current + 1));
  };

  const publish = () => {
    if (publishingRef.current || photosBusy) return;
    if (!serviceId) {
      setStep(0);
      return showToast("Välj en tjänst");
    }
    if (needsDetail && jobTitle.trim().length < 3) return showToast("Skriv en kort titel");
    if (text.trim().length < 8) return showToast(needsDetail ? "Beskriv vad du behöver hjälp med" : "Beskriv uppdraget lite till");
    if (!chosenWhen) return showToast("Välj när uppdraget ska göras");
    if (!pickedAddress) return showToast("Välj en adress");
    const priceType = priceMode ?? "quote";
    const price = priceType === "quote" ? 0 : Number(budget);
    const hours = priceType === "hourly" && estHours ? Number(estHours.replace(",", ".")) : undefined;
    publishingRef.current = true;
    setPublishing(true);
    void (async () => {
      const local = precheckTextLocally([needsDetail ? jobTitle.trim() : "", text.trim()].filter(Boolean).join("\n"));
      if (local.decision === "block") {
        setModerationSheet("block");
        return;
      }
      const created = await addPosted({
        serviceId,
        ...(photos.length ? { photos } : {}),
        subcategoryId: subcategoryId ?? undefined,
        title: needsDetail ? jobTitle.trim() : undefined,
        text: text.trim(),
        when: chosenWhen,
        address: pickedAddress.label,
        rate: priceType === "hourly" ? "hour" : "fixed",
        price,
        priceType,
        ...(hours ? { estHours: hours } : {}),
        ...(typeof pickedAddress.lat === "number" && typeof pickedAddress.lng === "number" ? { lat: pickedAddress.lat, lng: pickedAddress.lng } : {}),
        initialStatus: "pending_review" as const,
      });
      if (!created) return;
      const { publishingJobStatus } = await import("@/lib/velio/moderation");
      const publication = typeof created === "string" ? (publishingJobStatus(created) || "open") : "open";
      setPublishedStatus(publication);
      setDone(true);
      saveJobDraft(null);
    })().finally(() => {
      publishingRef.current = false;
      setPublishing(false);
    });
  };

  const serviceName = services.find((item) => item.id === serviceId)?.name ?? "Tjänst";

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-cream">
      <div className="px-4 pt-3">
        <div className="mt-1 flex items-center">
          <button
            type="button"
            aria-label="Tillbaka"
            onClick={() => (step === 0 ? closeSheet() : setStep(step - 1))}
            className="grid size-10 place-items-center rounded-full"
          >
            <ArrowLeft className="size-5" />
          </button>
          <VelioWordmark className="flex-1" />
          <span className="size-10" />
        </div>
      </div>
      <div className={cn("min-h-0 flex-1 px-4 pt-2", step === 0 ? "flex flex-col overflow-hidden pb-2" : "overflow-y-auto pb-[calc(7rem+env(safe-area-inset-bottom))]")}>
        <div className={step === 0 ? "shrink-0" : undefined}>
        <StepProgress step={step + 1} total={6} label={stepNames[step]} />
        <h1 className={cn("ios-title", step === 0 ? "text-[1.35rem] leading-tight" : "text-[1.85rem]")}>
          {step === 0 ? "Vad behöver du hjälp med?" : step === 1 ? "Beskriv uppdraget" : step === 2 ? "När ska det göras?" : step === 3 ? "Var ska det utföras?" : step === 4 ? "Vilket pris?" : "Granska och publicera"}
        </h1>
        {step === 0 && needsIdCheck ? (
          <div className="mt-2 rounded-2xl border border-[#B8AEA4] bg-white px-3.5 py-3">
            <p className="text-[1rem] font-semibold text-ink">Innan du publicerar: ID-kontroll</p>
            <p className="mt-1 text-[1rem] leading-snug text-ink">Legitimation och selfie. Görs en gång och tar cirka två minuter.</p>
            <button type="button" onClick={() => runWithBankId(() => showToast("ID-kontrollen är klar. Fortsätt med uppdraget."))} className="velio-tap mt-2 h-11 w-full rounded-full border border-ink text-[1rem] font-semibold">
              Gör ID-kontrollen nu
            </button>
          </div>
        ) : null}
        {step === 0 && jobDraft ? (
          <button type="button" onClick={resumeJob} className="velio-tap mt-3 h-11 w-full rounded-full border border-line text-[1rem] font-semibold">
            Fortsätt där du slutade
          </button>
        ) : null}
        <p className={cn("leading-snug text-muted", step === 0 ? "mt-1 text-[1rem]" : "mt-2 text-[1rem]")}>
          {step === 4
            ? "Du betalar inget nu."
            : step === 0
              ? "Välj en tjänst."
              : step === 2
                ? "Välj hur snabbt du vill ha hjälp."
                : "Du kan ändra innan du publicerar."}
        </p>
        </div>
        <div key={step} className={cn("velio-screen-in", step === 0 ? "mt-2 min-h-0 flex-1 overflow-y-auto pb-2" : "mt-4 space-y-3")}>
        {step === 0 ? (
          <div
            className="grid gap-2"
            style={{
              gridTemplateColumns: `repeat(${catCols}, minmax(0, 1fr))`,
              gridAutoRows: "5.5rem",
            }}
          >
            {services.map((service, index) => {
              const selected = serviceId === service.id;
              return (
                <button
                  key={service.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setServiceId(service.id);
                    setSubcategoryId(service.id === "annat" ? "annat" : null);
                    if (service.id === "annat") {
                      setJobTitle("");
                      setText("");
                    }
                  }}
                  style={{ ["--stagger" as string]: Math.min(index, 14) }}
                  className={cn(
                    "velio-card-in velio-tap relative h-full min-h-0 overflow-hidden rounded-2xl border-2 text-left text-paper",
                    selected ? "border-brown" : "border-transparent",
                  )}
                >
                  <img src={service.image} alt="" className="absolute inset-0 h-full w-full object-cover" />
                  <span className={cn("absolute inset-0", selected ? "bg-brown/40" : "bg-gradient-to-t from-ink/80 via-ink/15 to-transparent")} />
                  {selected ? (
                    <span className="velio-pop-in absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-paper text-brown">
                      <Check className="size-3" />
                    </span>
                  ) : null}
                  <span lang="sv" className="scrim-text absolute inset-x-1.5 bottom-1 text-[1rem] leading-tight font-semibold break-words">
                    {service.name}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {step === 1 ? (
        <section className="rounded-[1.3rem] border border-line bg-paper/80 backdrop-blur-xl p-3">
          <p className="mb-2 text-[1rem] font-semibold">Vad ska göras?</p>
          <div className="mb-3 flex flex-wrap gap-2">
            {(serviceById(serviceId)?.subcategories ?? []).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={subcategoryId === item.id}
                onClick={() => {
                  const previous = subcategoryById(serviceId, subcategoryId);
                  setSubcategoryId(item.id);
                  if (item.id === "annat") {
                    if (previous && text.trim() === previous.desc.trim()) setText("");
                    return;
                  }
                  if (text.trim().length < 8) setText(item.desc);
                }}
                className={cn("velio-tap rounded-full border px-3 py-1.5 text-[1rem]", subcategoryId === item.id ? "border-brown bg-brown text-paper" : "border-line bg-paper")}
              >
                {item.name}
              </button>
            ))}
          </div>
          {subcategoryById(serviceId, subcategoryId)?.taxRelief ? (
            <p className="mb-3 text-[0.8125rem] text-muted">
              {subcategoryById(serviceId, subcategoryId)?.taxRelief.label}. {subcategoryById(serviceId, subcategoryId)?.taxRelief.note}{" "}
              <a className="underline" href={subcategoryById(serviceId, subcategoryId)?.taxRelief.source}>Skatteverket</a>
            </p>
          ) : null}
          {needsDetail ? (
            <label className="mb-3 block">
              <span className="text-[1rem] font-semibold">Titel</span>
              <input
                value={jobTitle}
                onChange={(event) => setJobTitle(event.target.value)}
                placeholder="Kort rubrik på uppdraget"
                className="mt-1 w-full rounded-2xl border border-line px-3 py-3 text-[1rem] outline-none"
              />
            </label>
          ) : null}
          <div className="mb-2 flex items-start gap-2">
            <ClipboardList className="mt-0.5 size-5" />
            <div>
              <p className="font-semibold">Beskriv uppdraget</p>
              <p className="text-[1rem] text-muted">{needsDetail ? "Skriv vad som ska göras." : "Berätta kort vad som ska göras."}</p>
            </div>
          </div>
          <textarea value={text} onChange={(event) => setText(event.target.value)} rows={4} placeholder={needsDetail ? "Beskriv vad du behöver hjälp med" : "T.ex. flyttstädning av 3 rum och kök."} className="w-full rounded-2xl border border-line px-3 py-3 text-[1rem] outline-none" />
          <JobPhotoPicker photos={photos} onChange={setPhotos} busy={photosBusy} onBusy={setPhotosBusy} onPendingReview={(rid) => setPhotoReviewReportId(rid || 'pending')} />
        </section>
        ) : null}

        {step === 2 ? (
          <section className="space-y-3">
            {(
              [
                { id: "asap", label: "Så snart som möjligt", sub: "Snabbast tillgängliga hjälpare nära dig", Icon: Zap },
                { id: "day", label: "Välj specifikt datum", sub: pickedDayLabel(startDate, timeWindow) || "Välj dag och ungefärlig tid", Icon: Calendar },
              ] as const
            ).map(({ id, label, sub, Icon }) => {
              const active = whenMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setWhenMode(id);
                    setEndDate(null);
                    if (id === "asap") {
                      setStartDate(null);
                      setTimeWindow("");
                      setClock("");
                    }
                  }}
                  className={cn(
                    "velio-tap flex min-h-[4.5rem] w-full items-center gap-3 rounded-2xl px-4 py-3 text-left",
                    active ? "bg-[#111111] text-white shadow-soft" : "border border-neutral-200 bg-white text-[#111111]",
                  )}
                >
                  <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", active ? "bg-white/10" : "bg-neutral-100")}>
                    <Icon className="size-5" strokeWidth={2.2} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[1.0625rem] leading-tight font-bold">{label}</span>
                    <span className={cn("mt-0.5 block text-[1rem] leading-snug", active ? "text-white/70" : "text-neutral-500")}>{sub}</span>
                  </span>
                  {active ? (
                    <span className="velio-pop-in grid size-7 shrink-0 place-items-center rounded-full bg-[#0052FF] text-white">
                      <Check className="size-4" strokeWidth={3} />
                    </span>
                  ) : (
                    <ChevronRight className="size-5 shrink-0 text-neutral-400" />
                  )}
                </button>
              );
            })}
            {whenMode === "day" ? (
              <div className="rounded-2xl border border-neutral-200 bg-white p-3">
                <JobCalendar start={startDate} end={null} onPick={pickDate} />
                <p className="mt-3 mb-2 flex items-center gap-2 text-[1rem] font-semibold">
                  <Clock className="size-4" /> Ungefärlig tid, valfritt
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["morning", "Förmiddag"],
                      ["afternoon", "Eftermiddag"],
                      ["evening", "Kväll"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={timeWindow === id}
                      onClick={() => {
                        setTimeWindow(timeWindow === id ? "" : id);
                        setClock("");
                      }}
                      className={cn(
                        "min-h-11 rounded-full border text-[1rem] font-semibold",
                        timeWindow === id ? "border-[#111111] bg-[#111111] text-white" : "border-neutral-200 bg-white text-[#111111]",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {step === 3 ? (
          <section className="relative z-10 rounded-[1.3rem] border border-line bg-paper p-3 shadow-soft">
            <AddressSearch picked={pickedAddress} onPick={setPickedAddress} onClear={() => setPickedAddress(null)} />
          </section>
        ) : null}


        {step === 4 ? (
          <section className="rounded-[1.3rem] border border-line bg-paper p-3 shadow-soft">
            <div className="grid grid-cols-2 gap-1 rounded-[1.15rem] bg-sand p-1">
              {([
                ["quote", "Be om offert"],
                ["budget", "Budget"],
                ["fixed", "Fast pris"],
                ["hourly", "Timpris"],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={priceMode === id}
                  onClick={() => {
                    setPriceMode(id);
                    if (id === "quote") {
                      setBudget("");
                      setEstHours("");
                    }
                  }}
                  className={cn(
                    "h-11 rounded-[0.9rem] text-[1rem] font-semibold",
                    priceMode === id ? "bg-brown text-paper" : "text-ink",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-3 text-[1rem] leading-snug text-muted">
              {priceMode === "budget"
                ? "Högsta belopp du vill betala."
                : priceMode === "fixed"
                  ? "Ett pris för hela uppdraget."
                  : priceMode === "hourly"
                    ? "Pris per timme. Uppskattade timmar är valfritt."
                    : "Hjälparen föreslår priset."}
            </p>
            {priceMode === "fixed" || priceMode === "hourly" || priceMode === "budget" ? (
              <label className="mt-3 flex items-center gap-2 rounded-2xl border border-line px-4">
                <input
                  inputMode="numeric"
                  value={budget}
                  onChange={(event) => setBudget(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder={priceMode === "hourly" ? "Kr per timme" : priceMode === "budget" ? "Högsta belopp" : "Belopp"}
                  aria-label={priceMode === "hourly" ? "Timpris i kronor" : priceMode === "budget" ? "Budget i kronor" : "Fast pris i kronor"}
                  className="h-12 min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none"
                />
                <span className="text-[1rem] font-semibold text-muted">{priceMode === "hourly" ? "kr/tim" : "kr"}</span>
              </label>
            ) : null}
            {priceMode === "hourly" ? (
              <label className="mt-3 flex items-center gap-2 rounded-2xl border border-line px-4">
                <input
                  inputMode="decimal"
                  value={estHours}
                  onChange={(event) => setEstHours(event.target.value.replace(/[^\d.,]/g, "").slice(0, 5))}
                  placeholder="Uppskattade timmar, valfritt"
                  aria-label="Uppskattade timmar"
                  className="h-12 min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none"
                />
                <span className="text-[1rem] font-semibold text-muted">tim</span>
              </label>
            ) : null}
            <div className="mt-3">
              <TrustNote>Du betalar inget nu.</TrustNote>
            </div>
          </section>
        ) : null}
        {step === 5 ? (
          <section className="space-y-2 rounded-[1.3rem] border border-line bg-paper p-4 text-[1rem] shadow-soft">
            <ReviewRow label="Tjänst" value={serviceName} />
            {needsDetail ? <ReviewRow label="Titel" value={jobTitle.trim()} /> : null}
            <ReviewRow label="Beskrivning" value={text.trim()} />
            <JobPhotos photos={photos} />
            <ReviewRow label="När" value={chosenWhen || "—"} />
            <ReviewRow label="Plats" value={pickedAddress?.label || "—"} />
            <ReviewRow label="Pris" value={priceMode ? jobPriceDetail({ priceType: priceMode, price: priceMode === "quote" ? 0 : Number(budget) || 0, estHours: estHours ? Number(estHours.replace(",", ".")) : undefined }) : "Inte valt"} />
          </section>
        ) : null}
        </div>
      </div>
      <div
        className="flex gap-2 border-t border-line bg-cream/95 px-4 py-3 backdrop-blur-xl"
      >
        {step < 5 ? (
          <button type="button" onClick={advance} disabled={(step === 0 && !serviceId) || photosBusy} className="velio-tap h-12 flex-1 rounded-full bg-[#111111] text-[1.0625rem] font-semibold text-white disabled:opacity-40">
            Nästa
          </button>
        ) : (
          <button type="button" onClick={() => runWithBankId(publish)} disabled={publishing || photosBusy || !serviceId} className="velio-tap h-12 flex-1 rounded-full bg-[#111111] text-[1.0625rem] font-semibold text-white disabled:opacity-40">
            {publishing ? "Publiceras…" : "Publicera uppdrag"}
          </button>
        )}
      </div>
      {done ? (
        <div role="dialog" aria-label={publishedStatus === "open" ? "Uppdraget är publicerat" : publishedStatus === "rejected" ? "Uppdraget avvisades" : "Granskas – publiceras snart"} className="absolute inset-0 z-10 flex flex-col justify-center bg-cream px-6">
          <div className="velio-klart flex flex-col items-center gap-3 text-center">
            <span className="grid size-20 place-items-center rounded-full bg-brown text-white shadow-lg">
              <Check className="size-10" strokeWidth={2.4} />
            </span>
            <h2 className="font-serif text-3xl">{publishedStatus === "open" ? "Uppdraget är publicerat" : publishedStatus === "rejected" ? "Uppdraget avvisades" : "Granskas – publiceras snart"}</h2>
            <p className="text-[1rem] leading-snug text-ink">{publishedStatus === "open"
              ? "Du får ett meddelande när någon svarar."
              : publishedStatus === "rejected"
                ? "Uppdraget har inte publicerats. Vi accepterar inte sexuellt explicit eller olagligt innehåll."
                : "Uppdraget visas för andra när granskningen är klar."}</p>
          </div>
          <div className="mt-5 rounded-2xl border border-line bg-white px-4 py-3 text-[1rem]">
            <p className="font-semibold">{needsDetail && jobTitle.trim() ? jobTitle.trim() : serviceName}</p>
            <p className="mt-1 line-clamp-3 text-ink">{text.trim()}</p>
            <p className="mt-2 text-[1rem] text-muted">{chosenWhen}</p>
            <p className="text-[1rem] text-muted">{pickedAddress?.label}</p>
          </div>
          <button type="button" onClick={() => { closeSheet(); go("posted"); }} className="velio-tap mt-5 h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-paper">
            Visa mina uppdrag
          </button>
          <button type="button" onClick={closeSheet} className="velio-tap mt-2 h-12 w-full rounded-full border border-ink text-[1rem] font-semibold">
            Klar
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line py-2 last:border-b-0">
      <span className="text-muted">{label}</span>
      <span className="max-w-[14rem] text-right font-medium">{value}</span>
    </div>
  );
}

function JobCalendar({
  start,
  end,
  onPick,
}: {
  start: Date | null;
  end: Date | null;
  onPick: (date: Date) => void;
}) {
  const today = startOfDay(new Date());
  const [cursor, setCursor] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const cells = [...Array(lead).fill(0), ...Array.from({ length: count }, (_, index) => index + 1)];

  return (
    <div className="rounded-2xl bg-neutral-50 p-2">
      <div className="mb-2 flex items-center justify-between text-[1rem] font-semibold">
        <button type="button" onClick={() => setCursor(new Date(year, month - 1, 1))} aria-label="Föregående månad" className="grid size-9 place-items-center rounded-full">‹</button>
        <span className="capitalize">{monthNames[month]} {year}</span>
        <button type="button" onClick={() => setCursor(new Date(year, month + 1, 1))} aria-label="Nästa månad" className="grid size-9 place-items-center rounded-full">›</button>
      </div>
      <div className="grid grid-cols-7 text-center text-[0.8125rem] text-muted">
        {["M", "T", "O", "T", "F", "L", "S"].map((day, index) => (
          <span key={`${day}-${index}`}>{day}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 text-center text-[1rem]">
        {cells.map((day, index) => {
          if (!day) return <span key={`e-${index}`} />;
          const date = startOfDay(new Date(year, month, day));
          const past = date.getTime() < today.getTime();
          const isToday = sameDay(date, today);
          const selected = (start && sameDay(date, start)) || (end && sameDay(date, end));
          return (
            <button
              key={date.toISOString()}
              type="button"
              disabled={past}
              onClick={() => onPick(date)}
              className={cn(
                "mx-auto flex h-11 w-full flex-col items-center justify-center rounded-xl",
                past && "text-muted/35",
                selected && "bg-[#111111] text-white",
              )}
            >
              <span className="leading-none">{day}</span>
              {isToday ? <span className={cn("text-[0.8125rem] leading-none font-semibold", selected ? "text-white" : "text-[#0052FF]")}>Idag</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function FilterSheet() {
  const closeSheet = useVelio((state) => state.closeSheet);
  const openService = useVelio((state) => state.openService);
  const annat = services.find((service) => service.id === "annat");
  const choices = [...popular, ...(annat ? [{ id: annat.id, label: annat.name }] : [])];
  return (
    <BottomSheet title="Filtrera" onClose={closeSheet}>
      <div className="grid grid-cols-2 gap-2">
        {choices.map((item) => (
          <Btn key={item.id} variant="secondary" onClick={() => openService(item.id)}>
            {item.label}
          </Btn>
        ))}
      </div>
    </BottomSheet>
  );
}
