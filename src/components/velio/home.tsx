import { useEffect, useState } from "react";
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
  Navigation,
  Paperclip,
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
import { coordsForArea, distanceKm, distanceLabel, greetingName, providerCoords, providerById, providerTradeNames, resolveServiceId, serviceById, services, subcategoryById, type ServiceIcon, type ServiceId } from "@/lib/velio/data";
import { runWithBankId } from "@/lib/velio/bankid-gate";
import { useVelio } from "@/lib/velio/store";
import { jobPriceDetail } from "@/lib/velio/price";
import { AppHeader } from "@/components/velio/header";
import { markThreadRead, unreadCount } from "@/components/velio/chat-chrome";
import { cn } from "@/lib/cn";
import { BottomSheet, Btn, RatingOrNew, StepProgress, TrustNote } from "@/components/velio/ui";
import { asset } from "@/lib/velio/asset";
import { badgeFor } from "@/lib/velio/category-badge";
import { resolveCurrentLocation, searchAddresses, type AddressHit } from "@/lib/velio/geo";
import { AddressSearch } from "@/components/velio/address-search";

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
    return <p className="mb-6 text-sm text-muted">Inga tjänster matchar “{search.trim()}”.</p>;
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
          <span className="text-xs leading-tight font-semibold">{service.name}</span>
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
  const go = useVelio((state) => state.go);
  const profile = useVelio((state) => state.profile);
  const directory = useVelio((state) => state.directory);
  const addresses = useVelio((state) => state.addresses);
  const activeAddressId = useVelio((state) => state.activeAddressId);
  const userLocation = useVelio((state) => state.userLocation);
  const favorites = useVelio((state) => state.favorites);
  const toggleFavorite = useVelio((state) => state.toggleFavorite);
  const firstName = greetingName(profile.name);
  const loggedIn = useVelio((state) => state.loggedIn);
  const openAddressSheet = useVelio((state) => state.openAddressSheet);
  const [showAll, setShowAll] = useState(false);
  const query = search.trim().toLowerCase();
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
  const people = directory
    .filter(
      (person) =>
        !query ||
        person.name.toLowerCase().includes(query) ||
        person.area.toLowerCase().includes(query) ||
        serviceById(person.serviceId)?.name.toLowerCase().includes(query) ||
        person.serviceIds?.some((id) => serviceById(id)?.name.toLowerCase().includes(query)) ||
        person.otherTrade?.toLowerCase().includes(query),
    )
    .sort((a, b) => {
      if (!origin) return 0;
      const left = distanceKm(origin, providerCoords(a));
      const right = distanceKm(origin, providerCoords(b));
      return left - right;
    });

  return (
    <div className="bg-cream">
      <section className="relative">
        <div className={cn("relative overflow-hidden text-paper", loggedIn && firstName ? "h-52" : "h-64")}>
          {/* Same files the landing page preloads, so on phones the LCP image is usually already cached. */}
          <picture>
            <source media="(max-width: 768px)" srcSet={asset("/velio/hero-768.webp")} type="image/webp" />
            <img
              src={asset("/velio/hero.webp")}
              alt=""
              width={1280}
              height={720}
              fetchPriority="high"
              className="absolute inset-0 h-full w-full object-cover object-[center_20%]"
            />
          </picture>
          <div className="absolute inset-0 bg-gradient-to-b from-ink/55 via-ink/25 to-ink/60" />
          <div className="relative">
            <AppHeader tone="glass" />
            <div className="px-5 pt-2 pb-8">
              {loggedIn && firstName ? (
                <>
                  <h1 className="velio-card-in ios-title scrim-text text-[2.15rem] text-paper">Hej {firstName}</h1>
                  <p className="velio-card-in scrim-text mt-2 max-w-[18rem] text-[15px] leading-snug text-paper" style={{ ["--stagger" as string]: 1 }}>
                    Hitta rätt person för jobbet – snabbt, säkert och enkelt.
                  </p>
                </>
              ) : (
                <>
                  <h1 className="velio-card-in ios-title scrim-text max-w-[20rem] text-[1.85rem] text-paper lg:max-w-none">Hitta pålitlig hjälp nära dig</h1>
                  <p className="velio-card-in scrim-text mt-2 max-w-[19rem] text-[14px] leading-snug text-paper" style={{ ["--stagger" as string]: 1 }}>
                    Städning, trädgård, ärenden &amp; körning — boka på sekunder i VELIO
                  </p>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="relative z-10 -mt-6 px-4 sm:px-6">
          <label className="velio-pop-in glass flex min-h-14 items-center gap-2 rounded-full px-4 text-ink">
            <Search className="size-5 shrink-0 text-brown" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Sök tjänst, t.ex. städning, elektriker..."
              className="w-full bg-transparent text-[15px] outline-none placeholder:text-muted"
            />
            <button type="button" aria-label="Filter" onClick={() => setSheet("filters")} className="velio-tap grid size-10 place-items-center rounded-full text-ink active:bg-soft">
              <SlidersHorizontal className="size-5" />
            </button>
          </label>
          <button
            type="button"
            onClick={() => setSheet("job")}
            className="velio-tap velio-nudge-parent mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-brown text-[15px] font-semibold text-paper shadow-soft"
          >
            Skapa uppdrag <span aria-hidden className="velio-nudge inline-block">→</span>
          </button>
          {!loggedIn ? (
            <div className="biz-scroll -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
              <button type="button" onClick={() => openAddressSheet()} className="velio-tap flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[#111111] px-4 text-[13px] font-semibold text-white">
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
                  className="velio-card-in velio-tap h-9 shrink-0 rounded-full border border-line bg-white px-4 text-[13px] font-semibold whitespace-nowrap text-ink"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="mt-4 grid grid-cols-3 gap-2.5 pb-1 text-[11px] text-ink lg:max-w-2xl">
            <Trust icon={Zap} label="Snabbt & enkelt" />
            <Trust icon={ShieldCheck} label="Trygga tjänsteutövare" />
            <Trust icon={Star} label="Betyg & omdömen" />
          </div>
        </div>
      </section>

      <section className="px-4 pt-6 sm:px-6">
        <div className="mb-4 flex items-end justify-between">
          <h2 className="ios-section text-[1.35rem]">Populära tjänster</h2>
          <button type="button" onClick={() => setShowAll((value) => !value)} className="velio-tap text-sm text-muted">
            {showAll ? "Visa färre" : "Visa alla →"}
          </button>
        </div>
        {cards.length ? (
          <div lang="sv" className="grid grid-cols-4 gap-2.5 sm:gap-3 md:grid-cols-6 md:gap-3.5 lg:grid-cols-8">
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
                className="velio-card-in velio-tap velio-lift relative flex aspect-[4/5] flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-[#ECEEF1] bg-[#F7F8FA] px-1.5 text-center"
              >
                <span className="grid size-11 place-items-center rounded-full bg-white text-[#111111] shadow-[0_4px_12px_rgba(0,0,0,0.08)]" aria-hidden>
                  <span className="flex gap-1"><span className="size-1.5 rounded-full bg-current" /><span className="size-1.5 rounded-full bg-current" /><span className="size-1.5 rounded-full bg-current" /></span>
                </span>
                <span className="text-[12px] leading-tight font-semibold text-[#111111]">{annat.name}</span>
              </button>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted">Inga tjänster matchar “{search.trim()}”.</p>
        )}
      </section>

      <section className="px-4 pt-7 sm:px-6">
        <button
          type="button"
          onClick={() => setSheet("job")}
          className="velio-card-in velio-tap velio-lift flex w-full items-center gap-3.5 rounded-[1.4rem] border border-[#ECEEF1] bg-white p-4 text-left shadow-[0_1px_2px_rgba(17,17,17,0.04)]"
        >
          <img src={asset("/velio/notebook.jpg")} alt="" className="size-16 shrink-0 rounded-2xl object-cover" />
          <span className="min-w-0">
            <span className="ios-section block text-[1.05rem]">Behöver du hjälp redan idag?</span>
            <span className="mt-1 block text-[13px] leading-snug text-muted">
              Posta ditt uppdrag och få svar från tillgängliga proffs direkt.
            </span>
          </span>
        </button>
      </section>

      <section className="px-4 pt-7 pb-8 sm:px-6">
        <div className="mb-4 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="ios-section text-[1.25rem]">Tjänsteutövare nära dig</h2>
            <p className="mt-0.5 truncate text-[13px] text-[#6B7280]">
              {activeAddress ? `${activeAddress.label} · ${activeAddress.line.split(",")[0]}` : people.length ? `${people.length} ${people.length === 1 ? "publicerad profil" : "publicerade profiler"} i Stockholm` : "Publicerade profiler i Stockholm"}
            </p>
          </div>
          <button type="button" onClick={() => go("profile")} className="velio-tap shrink-0 text-[13px] font-semibold text-[#2563EB]">
            Bli utförare →
          </button>
        </div>
        {people.length === 0 ? (
          <NearbyEmpty
            filtered={Boolean(query)}
            onAll={() => setSearch("")}
            onJob={() => setSheet("job")}
            onProfile={() => go("profile")}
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
                    serviceId={provider.serviceId}
                    trade={providerTradeNames(provider)[0] ?? serviceById(provider.serviceId)?.name ?? "Tjänster"}
                    place={provider.place ?? provider.area}
                    distance={distanceLabel(km)}
                    price={provider.price}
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
                    <span key={id} className="grid size-9 place-items-center rounded-full text-base ring-2 ring-[#F7F8FA]" style={{ background: badgeFor(id).bg }}>{badgeFor(id).emoji}</span>
                  ))}
                </div>
                <p className="min-w-[11rem] flex-1 text-[13px] leading-snug text-[#4B5563]">
                  <span className="block font-bold text-[#111111]">Fler proffs ansluter varje vecka</span>
                  Posta ditt uppdrag så hör de av sig till dig.
                </p>
                <button type="button" onClick={() => setSheet("job")} className="velio-tap h-11 w-full shrink-0 rounded-full bg-[#111111] px-5 text-[14px] font-bold text-white sm:w-auto">
                  Skapa uppdrag
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>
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
      <p className="text-[17px] font-extrabold text-[#111111]">{filtered ? "Ingen matchar din sökning här" : "Proffsen är på väg in"}</p>
      <p className="mx-auto mt-1 max-w-[18rem] text-[14px] leading-relaxed text-[#6B7280]">
        {filtered ? "Visa alla områden och tjänster, eller posta ditt uppdrag så hör rätt person av sig." : "VELIO visar bara riktiga, publicerade profiler. Posta ditt uppdrag så hör tillgängliga proffs av sig."}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2.5">
        {filtered ? (
          <button type="button" onClick={onAll} className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[14px] font-bold text-[#111111]">Visa alla områden</button>
        ) : (
          <button type="button" onClick={onProfile} className="velio-tap h-12 rounded-full border border-[#E5E7EB] bg-white text-[14px] font-bold text-[#111111]">Bli utförare</button>
        )}
        <button type="button" onClick={onJob} className="velio-tap h-12 rounded-full bg-[#111111] text-[14px] font-bold text-white">Skapa uppdrag</button>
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
  // Tiles are ~90-140 px wide: use the 360w/600w category thumbs instead of the full-size photo.
  const thumb = /\/categories\/[^/]+\.webp$/.test(image) && !/-thumb(-360)?\.webp$/.test(image) ? image.replace(/\.webp$/, "-thumb-360.webp") : null;
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ ["--stagger" as string]: Math.min(index, 10) }}
      className="velio-card-in velio-tap group relative aspect-[4/5] overflow-hidden rounded-2xl text-left"
    >
      <img
        src={thumb ?? image}
        srcSet={thumb ? `${thumb} 360w, ${image.replace(/\.webp$/, "-thumb.webp")} 600w` : undefined}
        sizes={thumb ? "(min-width: 1024px) 140px, (min-width: 768px) 16vw, 25vw" : undefined}
        alt=""
        loading={index > 7 ? "lazy" : undefined}
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
      />
      <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-ink/80 via-ink/35 to-transparent" />
      <span className="scrim-text absolute right-1 bottom-2 left-1.5 flex flex-col items-start gap-1 text-[12px] leading-tight font-semibold break-words hyphens-auto text-paper sm:text-[13px]">
        <Icon className="size-5 shrink-0" />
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
  serviceId,
  trade,
  place,
  distance,
  price,
  saved,
  onSave,
  onOpen,
}: {
  index?: number;
  name: string;
  rating: number;
  reviews: number;
  photo: string;
  serviceId: string;
  trade: string;
  place: string;
  distance: string;
  price: number;
  saved: boolean;
  onSave: () => void;
  onOpen: () => void;
}) {
  const badge = badgeFor(serviceId);
  return (
    <div
      style={{ ["--stagger" as string]: Math.min(index + 1, 8) }}
      className="velio-card-in velio-lift relative overflow-hidden rounded-[1.4rem] border border-[#ECEEF1] bg-white shadow-[0_1px_2px_rgba(17,17,17,0.04)]"
    >
      <button type="button" onClick={onOpen} className="velio-tap group flex w-full items-center gap-3.5 p-3.5 pr-12 text-left">
        <span className="relative shrink-0">
          {photo ? (
            <img src={photo} alt="" className="size-[4.5rem] rounded-2xl object-cover object-[center_18%] transition-transform duration-500 ease-out group-hover:scale-105" />
          ) : (
            <span className="grid size-[4.5rem] place-items-center rounded-2xl bg-[#F3F4F6] text-[1.6rem] font-extrabold text-[#111111]">{name.slice(0, 1)}</span>
          )}
          <span className="absolute -right-1.5 -bottom-1.5 grid size-8 place-items-center rounded-full text-[15px] shadow-[0_4px_12px_rgba(0,0,0,0.18)] ring-[3px] ring-white" style={{ background: badge.bg }} aria-hidden>
            {badge.emoji}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-bold text-[#111111]">{name}</span>
          <span className="mt-0.5 block truncate text-[13px] text-[#6B7280]">{trade}</span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-medium text-[#374151]">
            <RatingOrNew rating={rating} reviews={reviews} />
            <span className="inline-flex min-w-0 items-center gap-1 text-[#6B7280]">
              <MapPin className="size-3.5 shrink-0" />
              <span className="truncate">{distance || place}</span>
            </span>
          </span>
        </span>
        <span className="absolute right-3.5 bottom-3.5 text-right text-[14px] font-extrabold text-[#111111] tabular-nums">
          <span className="block text-[11px] font-medium text-[#6B7280]">från</span>
          {price ? `${price} kr` : "Offert"}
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
          className="w-full bg-transparent text-sm outline-none placeholder:text-muted"
        />
      </label>
      <div className="grid grid-cols-4 gap-2.5 md:grid-cols-6 lg:grid-cols-8">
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
  if (!query) return null;
  const hits = directory.filter(
    (provider) =>
      provider.name.toLowerCase().includes(query) ||
      serviceById(provider.serviceId)?.name.toLowerCase().includes(query) ||
      provider.serviceIds?.some((id) => serviceById(id)?.name.toLowerCase().includes(query)) ||
      provider.otherTrade?.toLowerCase().includes(query),
  );
  if (!hits.length) return <p className="mt-4 text-sm text-muted">Inga träffar bland publicerade profiler.</p>;
  return (
    <div className="mt-4 space-y-2">
      {hits.map((provider) => (
        <button
          key={provider.id}
          type="button"
          onClick={() => onOpen(provider.id)}
          className="flex w-full items-center justify-between rounded-2xl bg-paper px-4 py-3 text-left"
        >
          <span>
            <span className="block font-semibold">{provider.name}</span>
            <span className="text-sm text-muted">{providerTradeNames(provider).join(" · ")}</span>
          </span>
          <RatingOrNew className="text-sm" rating={provider.rating} reviews={provider.reviews} showCount={false} />
        </button>
      ))}
    </div>
  );
}

export function InboxScreen() {
  const chats = useVelio((state) => state.chats);
  const peers = useVelio((state) => state.peers);
  const bookings = useVelio((state) => state.bookings);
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
    .map((item) => item.providerId);

  const threadIds = Array.from(
    new Set([...Object.keys(chats), ...Object.keys(peers), ...bookingPeerIds].filter(Boolean)),
  ).filter((id) => (chats[id]?.length ?? 0) > 0 || bookingPeerIds.includes(id));

  const threads = threadIds
    .map((providerId) => {
      const messages = chats[providerId] ?? [];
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
          <h1 className="text-[28px] leading-tight font-bold tracking-tight text-[#0B0B0C]">Meddelanden</h1>
          <p className="mt-1 mb-2 text-[12px] text-[#6B7280]">🛡️ Betala alltid i VELIO för fullt skydd</p>
        </div>
        {threads.length === 0 ? (
          <div className="mx-4 mt-6 rounded-2xl bg-[#F8F9FA] px-5 py-8 text-center">
            <p className="text-[15px] font-semibold text-[#0B0B0C]">Inga meddelanden ännu</p>
            <p className="mt-1 text-[13px] text-[#5B6168]">När du bokar eller tar ett uppdrag hamnar chatten här.</p>
            <button type="button" onClick={() => go("home")} className="mt-4 rounded-full bg-[#111111] px-5 py-2.5 text-[14px] font-semibold text-white">
              Hitta uppdrag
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
            const active = (provider?.etaMin ?? 99) <= 20;
            const presence =
              card?.kind === "enroute"
                ? "På väg"
                : card?.kind === "done"
                  ? "På plats"
                  : active
                    ? "Aktiv nu"
                    : null;
            const preview =
              last?.text ||
              (last?.card?.kind === "request"
                ? "Bokningsförfrågan"
                : last?.card
                  ? "Uppdatering i chatten"
                  : booking
                    ? booking.status === "accepted"
                      ? "Bokning accepterad — öppna chatten"
                      : "Bokningsförfrågan"
                    : "Öppna konversationen");
            const unread = readyToCount ? unreadCount(providerId, messages) : 0;
            const service = provider ? serviceById(provider.serviceId) : null;
            return (
              <li key={providerId}>
                <button
                  type="button"
                  onClick={() => {
                    markThreadRead(providerId, messages.length);
                    openThread(providerId, peer && !provider ? { accountId: peer.id } : undefined);
                  }}
                  className="flex w-full items-center gap-3 px-4 text-left active:bg-[#F8F9FA]"
                >
                  <span className="relative shrink-0 py-3">
                    {provider?.photo ? (
                      <img src={provider.photo} alt="" className="size-12 rounded-full object-cover" />
                    ) : (
                      <span className="grid size-12 place-items-center rounded-full bg-[#111111] text-[14px] font-semibold text-white">
                        {initials || "—"}
                      </span>
                    )}
                    {active ? <span className="absolute right-0 bottom-3 size-3.5 rounded-full border-2 border-white bg-[#16A34A]" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 border-b border-[#ECEEF1] py-3">
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1">
                        <span className={cn("truncate text-[15px] text-[#0B0B0C]", unread ? "font-bold" : "font-semibold")}>{name}</span>
                        {provider?.demo ? (
                          <span className="shrink-0 rounded-full bg-[#F3F4F6] px-1.5 py-0.5 text-[10px] font-semibold text-[#5B6168]">Demo</span>
                        ) : provider ? (
                          <BadgeCheck aria-label="Verifierad" className="size-4 shrink-0 fill-[#2563EB] text-white" />
                        ) : null}
                      </span>
                      <span className={cn("shrink-0 text-[12px]", unread ? "font-semibold text-[#2563EB]" : "text-[#8E95A0]")}>{last?.time ?? ""}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span className={cn("min-w-0 flex-1 truncate text-[14px]", unread ? "font-medium text-[#0B0B0C]" : "text-[#5B6168]")}>
                        {last?.from === "me" ? "Du: " : ""}
                        {preview}
                      </span>
                      {unread ? (
                        <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-[#2563EB] px-1.5 text-[11px] font-bold text-white">{unread > 9 ? "9+" : unread}</span>
                      ) : null}
                    </span>
                    {service || presence ? (
                      <span className="mt-0.5 block truncate text-[12px] text-[#8E95A0]">
                        {service?.name}
                        {service && presence ? " · " : ""}
                        {presence ? <span className="font-medium text-[#16A34A]">{presence}</span> : null}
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
  const setSheet = useVelio((state) => state.setSheet);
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
  if (!active) return null;
  return { id: active.id, label: active.line, detail: active.label, lat: active.lat, lng: active.lng };
}

function JobSheet() {
  const closeSheet = useVelio((state) => state.closeSheet);
  const showToast = useVelio((state) => state.showToast);
  const addPosted = useVelio((state) => state.addPosted);
  const saveJobDraft = useVelio((state) => state.saveJobDraft);
  const jobDraft = useVelio((state) => state.jobDraft);
  const [serviceId, setServiceId] = useState<ServiceId>("stad");
  const [subcategoryId, setSubcategoryId] = useState<string | null>(null);
  const [jobTitle, setJobTitle] = useState("");
  const [text, setText] = useState("");
  const [whenMode, setWhenMode] = useState<WhenMode>("asap");
  const [startDate, setStartDate] = useState<Date | null>(null);
  const [endDate, setEndDate] = useState<Date | null>(null);
  const [timeWindow, setTimeWindow] = useState<TimeWindow>("");
  const [clock, setClock] = useState("");
  const [addressQuery, setAddressQuery] = useState(() => currentJobAddress()?.label ?? "");
  const [pickedAddress, setPickedAddress] = useState<AddressHit | null>(() => currentJobAddress());
  const [addressHits, setAddressHits] = useState<AddressHit[]>([]);
  const [addressBusy, setAddressBusy] = useState(false);
  const [placeError, setPlaceError] = useState("");
  const [locating, setLocating] = useState(false);
  const [files, setFiles] = useState<string[]>([]);
  const [budget, setBudget] = useState("");
  const [priceMode, setPriceMode] = useState<"quote" | "budget" | "fixed" | "hourly">("quote");
  const [estHours, setEstHours] = useState("");
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  const [keyboard, setKeyboard] = useState(0);
  const chosenWhen = whenSummary(whenMode, startDate, timeWindow, clock);
  useEffect(() => {
    if (step === 0 && text.trim().length < 3) return;
    saveJobDraft({
      step,
      serviceId,
      subcategoryId,
      jobTitle,
      text,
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
  }, [step, serviceId, subcategoryId, jobTitle, text, whenMode, startDate, endDate, timeWindow, clock, pickedAddress, budget, priceMode, estHours, saveJobDraft]);
  const resumeJob = () => {
    const draft = jobDraft;
    if (!draft) return;
    if (typeof draft.step === "number") setStep(draft.step);
    if (typeof draft.serviceId === "string") setServiceId((resolveServiceId(draft.serviceId)?.id ?? "stad") as ServiceId);
    if (typeof draft.subcategoryId === "string") setSubcategoryId(draft.subcategoryId);
    if (typeof draft.jobTitle === "string") setJobTitle(draft.jobTitle);
    if (typeof draft.text === "string") setText(draft.text);
    if (typeof draft.whenMode === "string") setWhenMode(draft.whenMode === "asap" ? "asap" : typeof draft.start === "string" ? "day" : "asap");
    if (typeof draft.start === "string") setStartDate(new Date(draft.start));
    if (typeof draft.end === "string") setEndDate(new Date(draft.end));
    if (typeof draft.timeWindow === "string") setTimeWindow(draft.timeWindow as TimeWindow);
    if (typeof draft.clock === "string") setClock(draft.clock);
    if (draft.address && typeof draft.address === "object") setPickedAddress(draft.address as AddressHit);
    if (typeof draft.budget === "string") setBudget(draft.budget);
    if (draft.priceMode === "fixed" || draft.priceMode === "hourly" || draft.priceMode === "quote" || draft.priceMode === "budget") setPriceMode(draft.priceMode);
    if (typeof draft.estHours === "string") setEstHours(draft.estHours);
  };
  const catCols = services.length % 4 === 0 ? 4 : services.length % 2 === 0 ? 2 : 3;
  const catRows = Math.ceil(services.length / catCols);
  const stepNames = ["Tjänst", "Beskrivning", "Tid", "Plats", "Pris", "Granska"];

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(closeSheet, 1200);
    return () => window.clearTimeout(timer);
  }, [done, closeSheet]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const sync = () => {
      const overlap = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setKeyboard(overlap > 80 ? overlap : 0);
    };
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    sync();
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
    };
  }, []);

  useEffect(() => {
    if (pickedAddress || addressQuery.trim().length < 2) {
      setAddressHits([]);
      setAddressBusy(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setAddressBusy(true);
      void searchAddresses(addressQuery.trim(), controller.signal)
        .then((hits) => {
          if (!controller.signal.aborted) setAddressHits(hits);
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          if (!controller.signal.aborted) setAddressHits([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setAddressBusy(false);
        });
    }, 320);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [addressQuery, pickedAddress]);

  const pickDate = (date: Date) => {
    const day = startOfDay(date);
    setStartDate(day);
    setEndDate(null);
  };

  const useMyPlace = () => {
    setLocating(true);
    setPlaceError("");
    void resolveCurrentLocation()
      .then((place) => {
        setPickedAddress({ id: "gps", label: place.label, detail: "Din plats just nu" });
        setAddressQuery(place.label);
        setAddressHits([]);
      })
      .catch(() => setPlaceError("Platsen gick inte att hämta. Skriv adressen och välj ett förslag."))
      .finally(() => setLocating(false));
  };

  const needsDetail = serviceId === "annat" || subcategoryId === "annat";
  const advance = () => {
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
    if (needsDetail && jobTitle.trim().length < 3) return showToast("Skriv en kort titel");
    if (text.trim().length < 8) return showToast(needsDetail ? "Beskriv vad du behöver hjälp med" : "Beskriv uppdraget lite till");
    if (!chosenWhen) return showToast("Välj när uppdraget ska göras");
    if (!pickedAddress) return showToast("Välj en adress");
    const priceType = priceMode ?? "quote";
    const price = priceType === "quote" ? 0 : Number(budget);
    const hours = priceType === "hourly" && estHours ? Number(estHours.replace(",", ".")) : undefined;
    const attached = files.length ? `\n\nBifogat: ${files.join(", ")}` : "";
    addPosted({
      serviceId,
      subcategoryId: subcategoryId ?? undefined,
      title: needsDetail ? jobTitle.trim() : undefined,
      text: `${text.trim()}${attached}`,
      when: chosenWhen,
      address: pickedAddress.label,
      rate: priceType === "hourly" ? "hour" : "fixed",
      price,
      priceType,
      ...(hours ? { estHours: hours } : {}),
      ...(typeof pickedAddress.lat === "number" && typeof pickedAddress.lng === "number" ? { lat: pickedAddress.lat, lng: pickedAddress.lng } : {}),
    });
    setDone(true);
    saveJobDraft(null);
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
          <p className="flex-1 text-center font-serif text-[1.7rem] tracking-[0.28em]">VELIO</p>
          <span className="size-10" />
        </div>
      </div>
      <div className={cn("min-h-0 flex-1 px-4 pt-2", step === 0 ? "flex flex-col overflow-hidden pb-2" : "overflow-y-auto pb-[calc(7rem+env(safe-area-inset-bottom))]")}>
        <div className={step === 0 ? "shrink-0" : undefined}>
        <StepProgress step={step + 1} total={6} label={stepNames[step]} />
        <h1 className={cn("ios-title", step === 0 ? "text-[1.35rem] leading-tight" : "text-[1.85rem]")}>
          {step === 0 ? "Vad behöver du hjälp med?" : step === 1 ? "Beskriv uppdraget" : step === 2 ? "När ska det göras?" : step === 3 ? "Var ska det utföras?" : step === 4 ? "Vilket pris?" : "Granska och publicera"}
        </h1>
        {step === 0 && jobDraft ? (
          <button type="button" onClick={resumeJob} className="velio-tap mt-3 h-11 w-full rounded-full border border-line text-sm font-semibold">
            Fortsätt där du slutade
          </button>
        ) : null}
        <p className={cn("leading-snug text-muted", step === 0 ? "mt-1 text-xs" : "mt-2 text-sm")}>
          {step === 4
            ? "Välj hur priset ska anges. Du betalar när jobbet är klart."
            : step === 0
              ? "Välj en tjänst."
              : step === 2
                ? "Välj hur snabbt du vill ha hjälp."
                : "Kort steg för steg. Du kan gå tillbaka och ändra innan du publicerar."}
        </p>
        </div>
        <div key={step} className={cn("velio-screen-in", step === 0 ? "mt-2 min-h-0 flex-1" : "mt-4 space-y-3")}>
        {step === 0 ? (
          <div
            className="grid h-full min-h-0 gap-1.5"
            style={{
              gridTemplateColumns: `repeat(${catCols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${catRows}, minmax(0, 1fr))`,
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
                  <span lang="sv" className="scrim-text absolute inset-x-1.5 bottom-1 text-[clamp(0.62rem,2.1dvh,0.95rem)] leading-tight font-semibold break-words hyphens-auto">
                    {service.name}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {step === 1 ? (
        <section className="rounded-[1.3rem] border border-line bg-paper/80 backdrop-blur-xl p-3">
          <p className="mb-2 text-sm font-semibold">Vad ska göras?</p>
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
                className={cn("velio-tap rounded-full border px-3 py-1.5 text-sm", subcategoryId === item.id ? "border-brown bg-brown text-paper" : "border-line bg-paper")}
              >
                {item.name}
              </button>
            ))}
          </div>
          {subcategoryById(serviceId, subcategoryId)?.taxRelief ? (
            <p className="mb-3 text-xs text-muted">
              {subcategoryById(serviceId, subcategoryId)?.taxRelief.label}. {subcategoryById(serviceId, subcategoryId)?.taxRelief.note}{" "}
              <a className="underline" href={subcategoryById(serviceId, subcategoryId)?.taxRelief.source}>Skatteverket</a>
            </p>
          ) : null}
          {needsDetail ? (
            <label className="mb-3 block">
              <span className="text-sm font-semibold">Titel</span>
              <input
                value={jobTitle}
                onChange={(event) => setJobTitle(event.target.value)}
                placeholder="Kort rubrik på uppdraget"
                className="mt-1 w-full rounded-2xl border border-line px-3 py-3 text-sm outline-none"
              />
            </label>
          ) : null}
          <div className="mb-2 flex items-start gap-2">
            <ClipboardList className="mt-0.5 size-5" />
            <div>
              <p className="font-semibold">Beskriv uppdraget</p>
              <p className="text-sm text-muted">{needsDetail ? "Skriv vad som ska göras, så att rätt person kan svara." : "Berätta kort vad som ska göras."}</p>
            </div>
          </div>
          <textarea value={text} onChange={(event) => setText(event.target.value)} rows={4} placeholder={needsDetail ? "Beskriv vad du behöver hjälp med" : "T.ex. flyttstädning av 3 rum och kök."} className="w-full rounded-2xl border border-line px-3 py-3 text-sm outline-none" />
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
                    <span className="block text-base leading-tight font-bold">{label}</span>
                    <span className={cn("mt-0.5 block text-sm leading-snug", active ? "text-white/70" : "text-neutral-500")}>{sub}</span>
                  </span>
                  {active ? (
                    <span className="velio-pop-in grid size-7 shrink-0 place-items-center rounded-full bg-[#2563EB] text-white">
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
                <p className="mt-3 mb-2 flex items-center gap-2 text-sm font-semibold">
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
                        "min-h-11 rounded-full border text-sm font-semibold",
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
            <AddressSearch picked={pickedAddress} onPick={(hit) => { setPickedAddress(hit); setAddressQuery(hit.label); }} onClear={() => { setPickedAddress(null); setAddressQuery(""); }} />
          </section>
        ) : null}

        {step === 1 ? (
        <section className="flex items-center gap-2 rounded-[1.3rem] border border-line bg-paper/80 backdrop-blur-xl p-3">
          <Paperclip className="size-5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Bifoga (valfritt)</span>
            <span className="block text-sm text-muted">{files.length ? files.join(", ") : "Lägg till bilder eller filer som hjälper."}</span>
          </span>
          <label className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-xl border border-line text-lg">
            +
            <input
              type="file"
              accept="image/*,.pdf"
              className="hidden"
              onChange={(event) => {
                const name = event.target.files?.[0]?.name;
                if (name) setFiles((current) => [...current, name]);
                event.target.value = "";
              }}
            />
          </label>
        </section>
        ) : null}

        {step === 4 ? (
          <section className="rounded-[1.3rem] border border-line bg-paper p-3 shadow-soft">
            <div className="grid grid-cols-2 gap-1 rounded-[1.15rem] bg-sand p-1">
              {([
                ["quote", "Ge offert"],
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
                    "h-11 rounded-[0.9rem] text-sm font-semibold",
                    priceMode === id ? "bg-brown text-paper" : "text-ink",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-3 text-sm leading-snug text-muted">
              {priceMode === "budget"
                ? "Högsta belopp du vill betala."
                : priceMode === "fixed"
                  ? "Ett pris för hela uppdraget."
                  : priceMode === "hourly"
                    ? "Pris per timme. Uppskattade timmar är valfritt."
                    : "Utföraren föreslår priset."}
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
                <span className="text-sm font-semibold text-muted">{priceMode === "hourly" ? "kr/tim" : "kr"}</span>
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
                <span className="text-sm font-semibold text-muted">tim</span>
              </label>
            ) : null}
            <div className="mt-3">
              <TrustNote>Betalningen hålls tills jobbet är klart. Kvitto sparas i appen.</TrustNote>
            </div>
          </section>
        ) : null}
        {step === 5 ? (
          <section className="space-y-2 rounded-[1.3rem] border border-line bg-paper p-4 text-sm shadow-soft">
            <ReviewRow label="Tjänst" value={serviceName} />
            {needsDetail ? <ReviewRow label="Titel" value={jobTitle.trim()} /> : null}
            <ReviewRow label="Beskrivning" value={text.trim()} />
            <ReviewRow label="När" value={chosenWhen || "—"} />
            <ReviewRow label="Plats" value={pickedAddress?.label || "—"} />
            <ReviewRow label="Pris" value={priceMode ? jobPriceDetail({ priceType: priceMode, price: priceMode === "quote" ? 0 : Number(budget) || 0, estHours: estHours ? Number(estHours.replace(",", ".")) : undefined }) : "Inte valt"} />
            <ReviewRow label="Bilder" value={files.length ? files.join(", ") : "Inga"} />
          </section>
        ) : null}
        </div>
      </div>
      <div
        className="flex gap-2 border-t border-line bg-cream/95 px-4 py-3 backdrop-blur-xl"
        style={keyboard ? { transform: `translateY(-${keyboard}px)` } : undefined}
      >
        {step < 5 ? (
          <button type="button" onClick={advance} className="velio-tap h-12 flex-1 rounded-full bg-brown text-base font-semibold text-paper">
            Nästa
          </button>
        ) : (
          <button type="button" onClick={() => runWithBankId(publish)} className="velio-tap h-12 flex-1 rounded-full bg-brown text-base font-semibold text-paper">
            Publicera uppdrag
          </button>
        )}
      </div>
      {done ? (
        <div className="absolute inset-0 z-10 grid place-items-center bg-cream/80">
          <div className="velio-klart flex flex-col items-center gap-3">
            <span className="grid size-24 place-items-center rounded-full bg-brown text-white shadow-lg">
              <Check className="size-12" strokeWidth={2.4} />
            </span>
            <span className="font-serif text-3xl">Klart</span>
          </div>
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
      <div className="mb-2 flex items-center justify-between text-sm font-semibold">
        <button type="button" onClick={() => setCursor(new Date(year, month - 1, 1))} aria-label="Föregående månad" className="grid size-9 place-items-center rounded-full">‹</button>
        <span className="capitalize">{monthNames[month]} {year}</span>
        <button type="button" onClick={() => setCursor(new Date(year, month + 1, 1))} aria-label="Nästa månad" className="grid size-9 place-items-center rounded-full">›</button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] text-muted">
        {["M", "T", "O", "T", "F", "L", "S"].map((day, index) => (
          <span key={`${day}-${index}`}>{day}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 text-center text-sm">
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
              {isToday ? <span className={cn("text-[9px] leading-none font-semibold", selected ? "text-white" : "text-[#2563EB]")}>Idag</span> : null}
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
