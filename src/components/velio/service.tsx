import { useEffect, useState, type ReactNode } from "react";
import { useSellerFilterMenu, sellerFilterOptions, type SellerFilter } from "@/lib/velio/seller-filter-menu";
import { HelperAvatar } from "@/components/velio/helper-avatar";
import { nearestQuarter, TimeButtons } from "@/components/velio/time-buttons";
import {
  BadgeCheck,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Heart,
  List,
  MapPin,
  Shuffle,
  MessageCircle,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import {
  areaLayout,
  filterProviders,
  isOpenAt,
  providerById,
  serviceById,
  sortLabels,
  providerDistanceKm,
  servesLocation,
  type Provider,
} from "@/lib/velio/data";
import { formatListingFromPrice } from "@/lib/velio/price";
import { useVelio } from "@/lib/velio/store";
import { excludeOwnProviders } from "@/lib/velio/helper-avatar-privacy";
import { AppHeader } from "@/components/velio/header";
import { FSkattBadge, FSkattFilterChip } from "@/components/velio/fskatt";
import { useFskattUi } from "@/lib/velio/fskatt";
import { ActiveMark, GOLD_CARD_CLASS, GoldBadge, HIRING_COMPANY_CARD_CLASS, HiringCompanyBadge, RatingOrNew, SellerBadge } from "@/components/velio/ui";
import { activityLabel, compareProviderPriority, isDemotedByInactivity, isGoldActive, isHiringCompany, isVisibleInDiscovery, pickRandomHelper } from "@/lib/velio/activity";
import { cn } from "@/lib/cn";
import { CityMap } from "@/components/velio/osm-map";

function shiftDate(offset: number) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return date;
}

function dayStamp(date: Date) {
  const month = date.toLocaleDateString("sv-SE", { month: "short" }).replace(".", "");
  return `${date.getDate()} ${month}`;
}

function dateTimeChipLabel(quick: "today" | "tomorrow" | null, picked: Date | null, hour: string | null) {
  const datePart = quick === "today" ? "Idag" : quick === "tomorrow" ? "Imorgon" : picked ? dayStamp(picked) : null;
  if (datePart && hour) return `${datePart} · ${hour}`;
  if (datePart) return datePart;
  if (hour) return hour;
  return "Datum & tid";
}

function tagsOf(person: Provider) {
  return person.tags?.length ? person.tags : serviceById(person.serviceId)?.subcategories.map((item) => item.name) ?? [];
}

export function ServiceScreen() {
  const serviceId = useVelio((state) => state.serviceId);
  const mapMode = useVelio((state) => state.mapMode);
  const setMapMode = useVelio((state) => state.setMapMode);
  const sort = useVelio((state) => state.sort);
  const time = useVelio((state) => state.time);
  const area = useVelio((state) => state.area);
  const setArea = useVelio((state) => state.setArea);
  const setSheet = useVelio((state) => state.setSheet);
  const openProvider = useVelio((state) => state.openProvider);
  const bookings = useVelio((state) => state.bookings);
  const directory = useVelio((state) => state.directory);
  const accountId = useVelio((state) => state.accountId);
  const loggedIn = useVelio((state) => state.loggedIn);
  const openThread = useVelio((state) => state.openThread);
  const favorites = useVelio((state) => state.favorites);
  const toggleFavorite = useVelio((state) => state.toggleFavorite);
  const locationOn = useVelio((state) => state.locationOn);
  const userLocation = useVelio((state) => state.userLocation);
  const addresses = useVelio((state) => state.addresses);
  const activeAddressId = useVelio((state) => state.activeAddressId);
  const showToast = useVelio((state) => state.showToast);
  const service = serviceById(serviceId);
  const [menu, setMenu] = useState<"time" | "place" | "tags" | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [sellerFilter, setSellerFilter] = useState<SellerFilter>("all");
  useEffect(() => {
    useSellerFilterMenu.setState({ value: sellerFilter, set: setSellerFilter });
  }, [sellerFilter]);
  useEffect(() => {
    return () => {
      useSellerFilterMenu.setState({ value: "all", set: null });
    };
  }, []);
  const [subId, setSubId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [quick, setQuick] = useState<"today" | "tomorrow" | null>(null);
  const [picked, setPicked] = useState<Date | null>(null);
  const [hour, setHour] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);
  const chosenDate = quick === "today" ? shiftDate(0) : quick === "tomorrow" ? shiftDate(1) : picked;
  const dateFilterOn = Boolean(quick || picked || hour);
  const dateChipLabel = dateTimeChipLabel(quick, picked, hour);
  const clearDateTime = () => {
    setQuick(null);
    setPicked(null);
    setHour(null);
    setCustom(false);
    setMenu(null);
  };
  // Own helper profile stays out of customer browse lists, map pins and map preview cards.
  const people = filterProviders({ serviceId, time, sort, area, list: excludeOwnProviders(directory, { accountId, loggedIn }) }).filter(
    (person) => isVisibleInDiscovery(person) && isOpenAt(person, chosenDate, hour),
  );
  // Real radius matching: the requester's saved address or shared location, against each helper's area.
  const activeAddress = addresses.find((item) => item.id === activeAddressId) ?? null;
  const origin =
    activeAddress?.lat != null && activeAddress.lng != null
      ? { lat: activeAddress.lat, lng: activeAddress.lng }
      : locationOn && userLocation
        ? { lat: userLocation.lat, lng: userLocation.lng }
        : null;
  const nearby = people.filter((person) => servesLocation(person, origin));
  if (origin && sort === "best") {
    nearby.sort((a, b) => (providerDistanceKm(a, origin) ?? 0) - (providerDistanceKm(b, origin) ?? 0));
  }
  const onlyFskatt = useFskattUi((state) => state.onlyFskatt);
  const fskattNearby = onlyFskatt ? nearby.filter((person) => person.hasFSkatt) : nearby;
  const bySeller = sellerFilter === "all" ? fskattNearby : fskattNearby.filter((person) => (sellerFilter === "company" ? person.sellerKind === "company" : person.sellerKind !== "company"));
  const visible = tag ? bySeller.filter((person) => tagsOf(person).includes(tag)) : bySeller;
  const ordered = [...visible].sort((a, b) => compareProviderPriority(a, b));
  const handleRandomPick = () => {
    const pickedHelper = pickRandomHelper(ordered);
    if (!pickedHelper) {
      showToast("Inga aktiva hjälpare att slumpa bland just nu.");
      return;
    }
    showToast(`Slumpade fram ${pickedHelper.name}`);
    openProvider(pickedHelper.id);
  };
  const live = bookings.find(
    (item) => item.serviceId === serviceId && (item.status === "accepted" || item.status === "enroute" || item.status === "scheduled"),
  );
  const acceptedBy = live ? providerById(live.providerId) : null;
  const allTags = [...new Set(people.flatMap((person) => tagsOf(person)))];
  const areas = Object.keys(areaLayout);

  if (!service) return null;
  const hero = service.image;

  const createJob = () => setSheet("job", { serviceId: service.id, subcategoryId: subId });

  const book = (id: string) => {
    useVelio.setState({ providerId: id, sheet: "book" });
  };

  return (
    <div className={cn("bg-cream", mapMode && "flex h-full min-h-0 flex-col")}>
      <section className="relative overflow-hidden text-paper">
        <img src={hero} alt="" className="absolute inset-0 h-full w-full object-cover object-[72%_center]" />
        <div className="absolute inset-0 bg-gradient-to-b from-ink/60 via-ink/35 to-ink/65" />
        <div className="relative">
          <AppHeader tone="glass" />
          <div className="px-5 pt-1 pb-6">
          <h1 className="ios-title scrim-text text-[2.35rem] text-paper">{service.name}</h1>
          <p className="scrim-text mt-2 max-w-[18rem] text-[1rem] leading-snug text-paper">{service.intro}</p>
          </div>
        </div>
      </section>

      <div className="px-4 pt-5 sm:px-6">
        <div className="biz-scroll -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
          {service.subcategories.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={subId === item.id}
              onClick={() => setSubId(subId === item.id ? null : item.id)}
              className={cn(
                "velio-tap h-10 shrink-0 rounded-full border px-4 text-[1rem] font-semibold whitespace-nowrap transition-colors duration-200",
                subId === item.id ? "border-[#111111] bg-[#111111] text-white shadow-[0_6px_16px_rgba(17,17,17,0.2)]" : "border-[#ECEEF1] bg-white text-[#111111]",
              )}
            >
              {item.name}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-testid="category-create-job"
          onClick={createJob}
          className="velio-tap mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-4 text-[1rem] font-bold text-white"
        >
          <Plus className="size-5" aria-hidden /> Skapa uppdrag
        </button>
      </div>
      <div className="relative px-4 pt-4 sm:px-6">
        <div className="flex items-center gap-3">
            <div className="flex rounded-full bg-[#F3F4F6] p-1">
              <button
                type="button"
                onClick={() => setMapMode(false)}
                className={cn(
                  "velio-tap flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[1rem] font-bold text-[#6B7280] transition-colors duration-200",
                  !mapMode && "bg-[#111111] text-white",
                )}
              >
                <List className="size-4" /> Lista
              </button>
              <button
                type="button"
                onClick={() => {
                  setMapMode(true);
                  setMenu(null);
                }}
                className={cn(
                  "velio-tap flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[1rem] font-bold text-[#6B7280] transition-colors duration-200",
                  mapMode && "bg-[#111111] text-white",
                )}
              >
                <MapPin className="size-4" /> Karta
              </button>
            </div>
            <div className="ml-auto flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSheet("sort")}
                  aria-label={sellerFilter === "all" ? `Sortera: ${sortLabels[sort]}` : `Sortera: ${sortLabels[sort]}. Visa: ${sellerFilterOptions.find((item) => item.id === sellerFilter)?.label}`}
                  className="flex min-w-0 items-center gap-1 text-right text-[0.9375rem] font-medium text-ink"
                >
                  {sellerFilter !== "all" ? <span className="size-2 shrink-0 rounded-full bg-[#0052FF]" aria-hidden /> : null}
                  <span className="min-w-0">
                    <span className="block">{sortLabels[sort]}</span>
                    {sellerFilter !== "all" ? (
                      <span className="block text-[0.75rem] leading-tight text-[#0052FF]">Visa: {sellerFilterOptions.find((item) => item.id === sellerFilter)?.label}</span>
                    ) : null}
                  </span>
                  <ChevronDown className="size-4 shrink-0" />
                </button>
            </div>
        </div>
        <div className="mt-4 flex items-center gap-2">
          <div className="biz-scroll flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
            <Chip
              icon={Calendar}
              label={dateChipLabel}
              open={menu === "time"}
              active={dateFilterOn}
              onClick={() => setMenu(menu === "time" ? null : "time")}
              className="max-w-none"
            />
            <Chip
              icon={MapPin}
              label={area ?? "Plats"}
              open={menu === "place"}
              onClick={() => setMenu(menu === "place" ? null : "place")}
              className="max-w-[11.5rem]"
            />
          </div>
          <button
            type="button"
            onClick={() => setMenu(menu === "tags" ? null : "tags")}
            className={cn(
              "velio-tap flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-[#ECEEF1] bg-white px-4 text-[1rem] font-semibold text-[#111111] transition-colors duration-200",
              tag && "border-[#111111] bg-[#111111] text-white",
            )}
          >
            <SlidersHorizontal className="size-4" />
            Filter
          </button>
        </div>
        {menu === "time" && !mapMode ? (
          <DateTimeCard
            quick={quick}
            picked={picked}
            hour={hour}
            custom={custom}
            onQuick={(next) => {
              setQuick(next);
              setPicked(null);
            }}
            onPicked={(date) => {
              setPicked(date);
              setQuick(null);
            }}
            onHour={(next) => {
              setHour(next);
              setCustom(false);
            }}
            onCustom={(next) => {
              setHour(next);
              setCustom(true);
            }}
            onReset={clearDateTime}
            onConfirm={() => setMenu(null)}
          />
        ) : null}
        {menu === "place" ? (
          <MenuPanel>
            <MenuItem
              label="Hela Stockholm"
              active={!area}
              onClick={() => {
                setArea(null);
                setMenu(null);
              }}
            />
            {areas.map((name) => (
              <MenuItem
                key={name}
                label={name}
                active={area === name}
                onClick={() => {
                  setArea(name);
                  setMenu(null);
                }}
              />
            ))}
          </MenuPanel>
        ) : null}
        {menu === "tags" ? (
          <MenuPanel>
            <MenuItem
              label="Alla"
              active={!tag}
              onClick={() => {
                setTag(null);
                setMenu(null);
              }}
            />
            {allTags.map((name) => (
              <MenuItem
                key={name}
                label={name}
                active={tag === name}
                onClick={() => {
                  setTag(name);
                  setMenu(null);
                }}
              />
            ))}
          </MenuPanel>
        ) : null}
      </div>

      {acceptedBy && live ? (
        <button type="button" onClick={() => openThread(acceptedBy.id)} className="mx-4 mt-3 flex items-center gap-3 rounded-2xl bg-white px-3 py-2.5 text-left shadow-sm">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-sand text-[1rem] font-semibold">{acceptedBy.initials}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[1rem] font-semibold">{acceptedBy.name} har accepterat</span>
            <span className="block truncate text-[0.8125rem] text-muted">{live.whenLabel}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-brown px-3 py-1.5 text-[0.8125rem] font-semibold text-white">
            <MessageCircle className="size-3.5" /> Chatt
          </span>
        </button>
      ) : null}

      {mapMode ? (
        <div className="velio-card-in relative mt-4 min-h-[18rem] flex-1">
          <CityMap
            fullBleed
            people={visible}
            locationOn={locationOn}
            userLocation={userLocation}
            activeArea={area}
            activeId={focusId}
            onClear={() => setArea(null)}
            onArea={(next) => {
              setArea(next);
              const count = visible.filter((person) => person.area === next || person.place === "Hela Stockholm").length;
              showToast(`${count} hjälpare i ${next}`);
            }}
            onProvider={openProvider}
            onSelect={(id) => {
              setFocusId(id);
              document.getElementById(`map-card-${id}`)?.scrollIntoView({ behavior: "smooth", inline: "start", block: "nearest" });
            }}
          />
          <div className="biz-scroll absolute inset-x-0 bottom-24 z-[500] flex gap-3 overflow-x-auto px-4 pb-1">
            {visible.map((person) => (
              <article
                key={person.id}
                id={`map-card-${person.id}`}
                className={cn(
                  "velio-tap w-[80%] max-w-[22rem] shrink-0 rounded-[1.3rem] bg-white p-3 shadow-[0_10px_28px_rgba(0,0,0,0.18)] transition-shadow duration-200",
                  isGoldActive(person) && "velio-guldram",
                  focusId === person.id && "ring-2 ring-[#111111]",
                )}
              >
                <div className="flex gap-2.5">
                  <button type="button" onClick={() => openProvider(person.id)} className="shrink-0">
                    <HelperAvatar
                      provider={person}
                      photo={person.photo}
                      className="size-16 rounded-xl"
                      imgClassName="size-16 rounded-xl object-cover"
                      fallback={<span className="grid size-16 place-items-center rounded-xl bg-sand font-serif text-xl">{person.initials}</span>}
                    />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" onClick={() => openProvider(person.id)} className="min-w-0 text-left">
                        <span className="block truncate text-[1rem] font-semibold">{service.name}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-muted">
                          <span className="truncate">{person.name}</span>
                          {person.demo ? null : <BadgeCheck className="velio-guldram-check size-3.5 shrink-0 fill-gold text-paper" aria-label="Verifierad" />}
                          {isGoldActive(person) ? <GoldBadge compact /> : null}
                          <FSkattBadge show={person.hasFSkatt} compact />
                          <SellerBadge sellerKind={person.sellerKind} />
                        </span>
                        <span className="mt-0.5 flex items-center gap-1 text-[0.8125rem] text-muted">
                          <RatingOrNew rating={person.rating} reviews={person.reviews} />{person.etaMin > 0 ? ` · ${person.etaMin} min` : ""}
                        </span>
                      </button>
                      <span className="shrink-0 text-[0.8125rem] font-semibold whitespace-nowrap">{formatListingFromPrice(person.price, person.offers)}</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1 text-[0.8125rem] text-muted">
                        <MapPin className="size-3" />
                        {person.place ?? person.area}
                      </span>
                      <button
                        type="button"
                        onClick={() => (live?.providerId === person.id ? openThread(person.id) : book(person.id))}
                        className="rounded-full bg-bronze px-3 py-1 text-[0.8125rem] font-semibold text-paper"
                      >
                        {live?.providerId === person.id ? "Chatt" : "Boka →"}
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4 px-4 pt-5 pb-8 sm:px-6">
          <FSkattFilterChip />
          {ordered.length > 0 ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-[0.875rem] text-[#6B7280]">{ordered.length} hjälpare</p>
              <button
                type="button"
                onClick={handleRandomPick}
                className="velio-tap inline-flex h-10 items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-4 text-[0.875rem] font-semibold text-[#111111] shadow-xs"
              >
                <Shuffle className="size-4" />
                <span>Slumpa</span>
              </button>
            </div>
          ) : null}
          {visible.length === 0 ? (
            <div className="rounded-2xl bg-paper px-4 py-6 text-[1rem] text-muted">
              {directory.length === 0 ? (
                <>
                  <p className="text-[1.0625rem] font-semibold text-ink">Inga hjälpare här ännu</p>
                  <p className="mt-1 text-[1rem] leading-relaxed text-ink">
                    Lägg upp ditt uppdrag i stället.
                  </p>
                  <button
                    type="button"
                    onClick={createJob}
                    className="mt-3 h-12 w-full rounded-full bg-ink px-4 text-[1rem] font-semibold text-paper"
                  >
                    Lägg upp ett uppdrag
                  </button>
                </>
              ) : (
                <div className="velio-card-in text-center">
                  <div className="mx-auto mb-3 flex w-fit -space-x-2" aria-hidden>
                    {["🧹", "🌿", "🛒", "🚗"].map((emoji, index) => (
                      <span key={emoji} className="velio-float grid size-10 place-items-center rounded-full bg-soft text-lg ring-2 ring-white" style={{ ["--stagger" as string]: index }}>
                        {emoji}
                      </span>
                    ))}
                  </div>
                  <p className="text-[1.0625rem] font-bold text-ink">Ingen hjälpare passar ditt val just nu</p>
                  <p className="mt-1 text-[1rem] leading-relaxed text-ink">Lägg upp ditt uppdrag så får du pris från hjälpare nära dig.</p>
                  <button
                    type="button"
                    onClick={createJob}
                    className="velio-tap mt-4 h-12 w-full rounded-full bg-[#111111] text-[1rem] font-bold text-white"
                  >
                    Lägg upp ett uppdrag
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearDateTime();
                      setTag(null);
                      setSellerFilter("all");
                    }}
                    className="velio-tap mt-2 h-12 w-full rounded-full border border-ink bg-white text-[1rem] font-bold text-ink"
                  >
                    Ta bort tid och filter
                  </button>
                </div>
              )}
            </div>
          ) : (
            ordered.map((person, index) => {
              const gold = isGoldActive(person);
              const company = isHiringCompany(person);
              const activeText = activityLabel(person.lastActiveAt);
              const recent = !isDemotedByInactivity(person);
              return (
              <article
                key={person.id}
                style={{ ["--stagger" as string]: Math.min(index, 8) }}
                className={cn(
                  "velio-card-in velio-lift rounded-[1.35rem] border bg-paper p-3 shadow-soft",
                  gold ? cn(GOLD_CARD_CLASS, "velio-guldram") : company ? HIRING_COMPANY_CARD_CLASS : "border-line",
                )}
              >
                <div className="flex gap-3">
                  <button type="button" onClick={() => openProvider(person.id)} className="shrink-0">
                    <HelperAvatar
                      provider={person}
                      photo={person.photo}
                      className="size-[4.75rem] rounded-2xl"
                      imgClassName="size-[4.75rem] rounded-2xl object-cover"
                      fallback={
                        <span className="grid size-[4.75rem] place-items-center rounded-2xl bg-sand text-xl font-semibold text-brown">
                          {person.initials}
                        </span>
                      }
                    />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" onClick={() => openProvider(person.id)} className="min-w-0 text-left">
                        <span className="block truncate font-semibold">{service.name}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-muted">
                          <span className="truncate">{person.name}</span>
                          {person.demo ? null : (
                            <BadgeCheck className="velio-guldram-check size-4 shrink-0 fill-gold text-paper" aria-label="Verifierad" />
                          )}
                          {gold ? <GoldBadge compact /> : null}
                          <FSkattBadge show={person.hasFSkatt} compact />
                          {company ? <HiringCompanyBadge compact /> : <SellerBadge sellerKind={person.sellerKind} />}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={favorites.includes(person.id) ? `Ta bort ${person.name}` : `Spara ${person.name}`}
                        onClick={() => toggleFavorite(person.id)}
                      >
                        <Heart className={cn("size-5", favorites.includes(person.id) && "fill-ink")} />
                      </button>
                    </div>
                    <div className="mt-0.5 flex items-start justify-between gap-2">
                      <button type="button" onClick={() => openProvider(person.id)} className="min-w-0 text-left">
                        <span className="flex items-center gap-1 text-[0.8125rem] text-muted">
                          <RatingOrNew rating={person.rating} reviews={person.reviews} />{person.etaMin > 0 ? ` · ${person.etaMin} min` : ""}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1 text-[0.8125rem] text-muted">
                          <MapPin className="size-3.5" />
                          {person.place ?? person.area}
                        </span>
                        {activeText ? <span className="mt-1 block"><ActiveMark label={activeText} recent={recent} /></span> : null}
                      </button>
                      <span className="shrink-0 text-[1rem] font-semibold whitespace-nowrap">{formatListingFromPrice(person.price, person.offers)}</span>
                    </div>
                    <div className="mt-2 flex items-end justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap gap-1">
                        {tagsOf(person).slice(0, 2).map((label) => (
                          <span key={label} className="rounded-full bg-cream px-2.5 py-1 text-[0.8125rem] text-muted">
                            {label}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => (live?.providerId === person.id ? openThread(person.id) : book(person.id))}
                        className="min-h-10 shrink-0 rounded-full bg-brown px-4 py-2 text-[1rem] font-semibold text-white"
                      >
                        {live?.providerId === person.id ? "Chatt" : "Boka →"}
                      </button>
                    </div>
                  </div>
                </div>
              </article>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

function DateTimeCard({
  quick,
  picked,
  hour,
  custom,
  onQuick,
  onPicked,
  onHour,
  onCustom,
  onReset,
  onConfirm,
}: {
  quick: "today" | "tomorrow" | null;
  picked: Date | null;
  hour: string | null;
  custom: boolean;
  onQuick: (day: "today" | "tomorrow") => void;
  onPicked: (date: Date) => void;
  onHour: (hour: string) => void;
  onCustom: (hour: string) => void;
  onReset: () => void;
  onConfirm: () => void;
}) {
  const [calendar, setCalendar] = useState(false);
  const [clock, setClock] = useState(false);
  const [month, setMonth] = useState(() => new Date());
  const [draftHour, setDraftHour] = useState(9);
  const [draftMinute, setDraftMinute] = useState(0);
  const hours = ["08:00", "10:00", "12:00", "14:00", "16:00", "18:00"];
  const dateLabel = picked && !quick ? dayStamp(picked) : "Välj datum";
  const timeLabel = custom && hour ? hour : "Annan tid";

  return (
    <div className="mt-3 rounded-[1.35rem] border border-line bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 font-semibold">
          <Calendar className="size-4" />
          Välj datum
        </div>
        <button
          type="button"
          onClick={() => {
            setCalendar(false);
            setClock(false);
            onReset();
          }}
          className="text-[1rem] font-medium text-muted"
        >
          Nollställ
        </button>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <DateChoice label="Idag" sub={dayStamp(shiftDate(0))} active={quick === "today"} onClick={() => onQuick("today")} />
        <DateChoice label="Imorgon" sub={dayStamp(shiftDate(1))} active={quick === "tomorrow"} onClick={() => onQuick("tomorrow")} />
        <button
          type="button"
          onClick={() => {
            setCalendar((open) => !open);
            setClock(false);
          }}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-2xl border px-2 py-2 text-[1rem] font-semibold",
            picked && !quick ? "border-bronze bg-bronze text-white" : "border-line bg-white",
          )}
        >
          <Calendar className="size-4" />
          {dateLabel}
        </button>
      </div>
      {calendar ? (
        <MonthCalendar
          month={month}
          selected={picked}
          onMonth={setMonth}
          onSelect={(date) => {
            onPicked(date);
            setCalendar(false);
          }}
        />
      ) : null}
      <div className="mt-4 flex items-center gap-2 font-semibold">
        <Clock className="size-4" />
        Välj starttid
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {hours.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => onHour(item)}
            className={cn(
              "rounded-2xl border py-2.5 text-[1rem] font-medium",
              !custom && hour === item ? "border-bronze bg-bronze text-white" : "border-line bg-white",
            )}
          >
            {item}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => {
          if (hour) {
            const [nextHour, nextMinute] = hour.split(":").map(Number);
            setDraftHour(Math.min(22, Math.max(6, nextHour)));
            setDraftMinute(nearestQuarter(nextMinute));
          }
          setClock((open) => !open);
          setCalendar(false);
        }}
        className={cn(
          "mt-3 flex w-full items-center justify-between rounded-full border px-4 py-3 text-[1rem] font-medium",
          custom ? "border-bronze bg-bronze text-white" : "border-line",
        )}
      >
        {timeLabel}
        <ChevronRight className="size-4" />
      </button>
      {clock ? (
        <div className="mt-3">
          <TimeButtons hour={draftHour} minute={draftMinute} onHour={setDraftHour} onMinute={setDraftMinute} minHour={6} maxHour={22} />
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={() => {
                onCustom(`${String(draftHour).padStart(2, "0")}:${String(draftMinute).padStart(2, "0")}`);
                setClock(false);
              }}
              className="h-12 w-full rounded-full bg-bronze px-4 text-[1rem] font-semibold text-white"
            >
              Välj den här tiden
            </button>
          </div>
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => {
          if (clock) {
            onCustom(`${String(draftHour).padStart(2, "0")}:${String(draftMinute).padStart(2, "0")}`);
            setClock(false);
          }
          setCalendar(false);
          onConfirm();
        }}
        className="velio-tap mt-4 h-12 w-full rounded-full bg-[#111111] text-[1rem] font-bold text-white"
      >
        Bekräfta
      </button>
    </div>
  );
}

function MonthCalendar({
  month,
  selected,
  onMonth,
  onSelect,
}: {
  month: Date;
  selected: Date | null;
  onMonth: (date: Date) => void;
  onSelect: (date: Date) => void;
}) {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const first = new Date(year, monthIndex, 1).getDay();
  const lead = first === 0 ? 6 : first - 1;
  const count = new Date(year, monthIndex + 1, 0).getDate();
  const cells = [...Array.from({ length: lead }, () => null), ...Array.from({ length: count }, (_, index) => index + 1)];
  const title = month.toLocaleDateString("sv-SE", { month: "long", year: "numeric" });
  const today = shiftDate(0);

  return (
    <div className="mt-3 rounded-2xl bg-sand p-3">
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label="Föregående månad" onClick={() => onMonth(new Date(year, monthIndex - 1, 1))} className="px-2 text-lg">
          ‹
        </button>
        <span className="text-[1rem] font-semibold capitalize">{title}</span>
        <button type="button" aria-label="Nästa månad" onClick={() => onMonth(new Date(year, monthIndex + 1, 1))} className="px-2 text-lg">
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[0.8125rem] text-muted">
        {["M", "T", "O", "T", "F", "L", "S"].map((label, index) => (
          <span key={`${label}-${index}`} className="py-1">{label}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 text-center text-[1rem]">
        {cells.map((day, index) => {
          if (!day) return <span key={`e-${index}`} />;
          const date = new Date(year, monthIndex, day);
          const active = selected && date.toDateString() === selected.toDateString();
          const isToday = date.toDateString() === today.toDateString();
          return (
            <button
              key={day}
              type="button"
              onClick={() => onSelect(date)}
              className={cn(
                "mx-auto my-0.5 grid size-8 place-items-center rounded-full",
                active && "bg-bronze text-white",
                !active && isToday && "ring-1 ring-bronze",
              )}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function DateChoice({ label, sub, active, onClick }: { label: string; sub: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-2xl border px-2 py-2 text-center",
        active ? "border-bronze bg-bronze text-white" : "border-line bg-soft",
      )}
    >
      <span className="block text-[1rem] font-semibold">{label}</span>
      <span className={cn("block text-[0.8125rem]", active ? "text-white/80" : "text-muted")}>{sub}</span>
    </button>
  );
}

function Chip({
  icon: Icon,
  label,
  open,
  active = false,
  onClick,
  className,
}: {
  icon: typeof Calendar;
  label: string;
  open: boolean;
  active?: boolean;
  onClick: () => void;
  className?: string;
}) {
  const on = open || active;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-pressed={on}
      className={cn(
        "velio-tap flex h-10 max-w-[46%] shrink-0 items-center gap-1.5 rounded-full border border-[#ECEEF1] bg-white px-3.5 text-[1rem] font-semibold text-[#111111] transition-colors duration-200",
        on && "border-[#111111] bg-[#111111] text-white",
        className,
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className="truncate">{label}</span>
      <ChevronDown className={cn("size-4 shrink-0", on ? "text-white" : "text-muted")} />
    </button>
  );
}

function MenuPanel({ children }: { children: ReactNode }) {
  return <div className="absolute inset-x-4 z-10 mt-2 max-h-64 overflow-y-auto rounded-2xl bg-paper p-1 shadow-lg">{children}</div>;
}

function MenuItem({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("block w-full rounded-xl px-3 py-2.5 text-left text-[1rem]", active ? "bg-sand font-semibold" : "hover:bg-cream")}
    >
      {label}
    </button>
  );
}
