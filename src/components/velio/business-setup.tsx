import { useEffect, useRef, useState } from "react";
import { Building2, Check, Shield, UserRound, type LucideIcon } from "lucide-react";
import { initialsOf, publicAreaLabel, publicServiceArea, services, type Provider, type ServiceId } from "@/lib/velio/data";
import {
  COMPANY_FORMS,
  companyFormLabel,
  formatOrg,
  isCompanyFormId,
  isPersonnummerShaped,
  orgDigits,
  searchCompanies,
  validOrg,
  type CompanyFormId,
  type CompanyRecord,
} from "@/lib/velio/company";
import { searchAddresses, type AddressHit } from "@/lib/velio/geo";
import { AddressSearch } from "@/components/velio/address-search";
import { useVelio, type Listing } from "@/lib/velio/store";
import { readHelperPrefill } from "@/components/velio/preregistration-effect";
import dynamic from "next/dynamic";
import { IdentityChoice } from "@/components/velio/identity-choice";
import { StripeIdentityVerify } from "@/components/velio/stripe-identity-verify";
import { hasLiveIdentity, liveIdentityLabel } from "@/lib/velio/identity-label";
import { runWithBankId } from "@/lib/velio/bankid-gate";
import { ProfilePhoto } from "@/components/velio/ui";
import { ProfileExtrasFields } from "@/components/velio/profile-extras-fields";
import { CvUploadCard } from "@/components/velio/cv-upload";
import { badgeFor } from "@/lib/velio/category-badge";
import { servicePriceType, servicePriceUnit, type ServicePriceType } from "@/lib/velio/price";
import { PriceModelToggle } from "@/components/velio/price-model-toggle";

const RadiusMap = dynamic(() => import("@/components/velio/radius-map").then((mod) => mod.RadiusMap), {
  ssr: false,
  loading: () => <div className="h-52 rounded-[1.3rem] bg-sand" />,
});
import { cn } from "@/lib/cn";
import { formatPublicName } from "@/lib/velio/person-name";
const ProviderPreview = dynamic(() => import("@/components/velio/flows").then((mod) => mod.ProviderSheet), { ssr: false });
import { ProfileVisibilityChoice, type ProfileVisibility } from "@/components/velio/profile-visibility";
import { FSkattToggle } from "@/components/velio/fskatt";
import { existingHelperProfile, helperSetupReady, leaveHelperEntry, prepareHelperSetup } from "@/lib/velio/helper-entry";

function presetPrice(min?: number, max?: number) {
  if (min == null || max == null) return 500;
  return Math.round((min + max) / 2);
}

const presets: Record<ServiceId, { name: string; hours: string; price: number }[]> = Object.fromEntries(
  services.map((service) => [
    service.id,
    service.subcategories.slice(0, 3).map((item) => ({
      name: item.name,
      hours: "Efter överenskommelse",
      price: presetPrice(item.priceEstimate?.min ?? service.priceEstimate?.min, item.priceEstimate?.max ?? service.priceEstimate?.max),
    })),
  ]),
) as Record<ServiceId, { name: string; hours: string; price: number }[]>;

type Offer = { name: string; hours: string; price: number; on: boolean; priceType?: ServicePriceType };
type Step = "welcome" | "identity" | "doc" | "org" | "person" | "company" | "trades" | "price" | "area" | "photo" | "work" | "preview";
type Seller = "company" | "private" | null;

function stepsFor(seller: Seller, idVerified: boolean): Step[] {
  const middle: Step[] = seller === "private" && !idVerified ? ["person"] : [];
  return ["identity", "org", ...middle, "trades", "price", "area", "photo", "work", "preview"];
}

function ChoiceCard({
  icon: Icon,
  title,
  subtitle,
  selected,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "relative flex aspect-square flex-col justify-between rounded-[1.3rem] border-2 bg-paper p-3 text-left",
        selected ? "border-brown ring-2 ring-brown ring-offset-2 ring-offset-cream" : "border-line",
      )}
    >
      {selected ? (
        <span className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-brown text-paper">
          <Check className="size-3.5" />
        </span>
      ) : null}
      <span className={cn("grid size-10 place-items-center rounded-2xl", selected ? "bg-brown text-paper" : "bg-sand text-brown")}>
        <Icon className="size-5" strokeWidth={1.7} />
      </span>
      <span>
        <span className="block text-[1rem] leading-tight font-semibold">{title}</span>
        <span className="mt-1 block text-[0.8125rem] leading-tight text-muted">{subtitle}</span>
      </span>
    </button>
  );
}

function readPhoto(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

/** Starts at step 1 with the person's published helper profile, saved draft or website prefill. */
function initialSetup() {
  const state = useVelio.getState();
  const existing = existingHelperProfile();
  const prefill = readHelperPrefill(state.accountId);
  const rawDraft = state.setupDraft;
  const draft =
    !existing && rawDraft && (!rawDraft.ownerId || rawDraft.ownerId === state.accountId) ? rawDraft : null;

  let seller: Seller = "private";
  let identityVia: "bankid" | "document" | null =
    state.idVerified && state.idMethod !== "demo" ? (state.idMethod === "stripe_identity" ? "document" : "bankid") : null;
  let companyForm: CompanyFormId | "" = "";
  let org = "";
  let company: CompanyRecord | null = null;
  let fTax: "yes" | "no" | "unsure" | null = null;
  let trades: ServiceId[] = [];
  let offers: Offer[] = [];
  let area: AddressHit | null = null;
  let km = 15;
  let photos: string[] = [];
  let visibility: ProfileVisibility = "public";
  let languages = ["Svenska"];

  const validTrades = (value: unknown[]): ServiceId[] =>
    value.filter((id): id is ServiceId => services.some((service) => service.id === id));

  if (existing) {
    seller = existing.sellerKind === "company" || (!existing.sellerKind && Boolean(existing.companyName)) ? "company" : "private";
    trades = validTrades(existing.serviceIds?.length ? existing.serviceIds : [existing.serviceId]);
    offers = (existing.offers ?? []).map((offer) => ({
      name: offer.name,
      hours: offer.hours ?? "",
      price: offer.price,
      on: true,
      priceType: servicePriceType(offer.priceType),
    }));
    if (!offers.length && existing.price > 0 && trades.length) {
      const first = presets[trades[0]]?.[0];
      offers = [{ name: first?.name ?? services.find((item) => item.id === trades[0])?.name ?? "Tjänst", hours: first?.hours ?? "", price: existing.price, on: true, priceType: "fixed" }];
    }
    if (seller === "company") {
      if (existing.companyForm && isCompanyFormId(existing.companyForm)) companyForm = existing.companyForm;
      org = orgDigits(existing.orgNumber ?? "");
    }
    fTax = existing.fTax ?? null;
    const place = (existing.place || existing.area || existing.areas?.[0] || "").split("·")[0].trim();
    if (place) area = { id: "existing", label: place, detail: place, lat: existing.lat, lng: existing.lng };
    if (typeof existing.radiusKm === "number") km = existing.radiusKm;
    photos = (existing.photos ?? []).filter((src) => src.startsWith("data:")).slice(0, 4);
    visibility = existing.profileVisibility === "private" ? "private" : "public";
    if (existing.languages?.length) languages = [...existing.languages];
  } else if (draft) {
    if (draft.identityVia === "bankid" || draft.identityVia === "document") identityVia = draft.identityVia;
    if (draft.seller === "company" || draft.seller === "private") seller = draft.seller;
    if (typeof draft.companyForm === "string" && isCompanyFormId(draft.companyForm)) companyForm = draft.companyForm;
    if (typeof draft.org === "string") org = draft.org;
    if (draft.company && typeof draft.company === "object") {
      const saved = draft.company as CompanyRecord;
      company = saved.source === "bolagsverket" && saved.name ? saved : null;
      if (saved.fTax) fTax = saved.fTax;
    }
    if (draft.fTax === "yes" || draft.fTax === "no" || draft.fTax === "unsure") fTax = draft.fTax;
    if (Array.isArray(draft.trades)) trades = validTrades(draft.trades);
    if (Array.isArray(draft.offers)) offers = draft.offers as Offer[];
    if (typeof draft.km === "number") km = draft.km;
    if (draft.profileVisibility === "private" || draft.profileVisibility === "public") visibility = draft.profileVisibility;
    if (Array.isArray(draft.languages)) languages = draft.languages.filter((item): item is string => typeof item === "string");
    if (typeof draft.place === "string" && draft.place) {
      area = {
        id: "draft",
        label: draft.place,
        detail: typeof draft.detail === "string" ? draft.detail : "",
        lat: typeof draft.lat === "number" ? draft.lat : undefined,
        lng: typeof draft.lng === "number" ? draft.lng : undefined,
      };
    }
  } else if (prefill && Array.isArray(prefill.trades)) {
    trades = validTrades(prefill.trades);
  }

  if (!area) {
    const saved = state.addresses.find((item) => item.id === state.activeAddressId);
    if (saved) area = { id: saved.id, label: saved.line, detail: saved.label, lat: saved.lat, lng: saved.lng };
    else if (prefill && !draft?.place) area = { id: "preregistration", label: prefill.place, detail: prefill.detail, lat: prefill.lat, lng: prefill.lng };
  }
  return { seller, identityVia, companyForm, org, company, fTax, trades, offers, area, km, photos, visibility, languages };
}

/** Loads the existing profile first when onboarding is restored directly after reopening the app. */
export function BusinessSetup() {
  const accountId = useVelio((state) => state.accountId);
  const [readyFor, setReadyFor] = useState<string | null>(() => (helperSetupReady(accountId) ? accountId : null));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    void prepareHelperSetup()
      .then(() => { if (!cancelled) setReadyFor(accountId); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [accountId, attempt]);

  if (failed || !accountId || readyFor !== accountId) {
    return (
      <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-white px-5 text-[#1F3D2B]">
        {failed ? (
          <>
            <p className="text-center text-[1rem] leading-normal">Kunde inte hämta dina uppgifter.</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-12 rounded-full bg-[#1F3D2B] px-6 py-3 leading-normal font-semibold text-white">Försök igen</button>
            <button type="button" onClick={leaveHelperEntry} className="min-h-12 rounded-full border border-[#1F3D2B] px-6 py-3 leading-normal font-semibold">Gå tillbaka</button>
          </>
        ) : (
          <div role="status" aria-label="Hämtar dina uppgifter" className="size-9 animate-spin rounded-full border-[3px] border-[#1F3D2B]/20 border-t-[#1F3D2B] motion-reduce:animate-none" />
        )}
      </div>
    );
  }
  return <BusinessSetupForm key={accountId} />;
}

function BusinessSetupForm() {
  const showToast = useVelio((state) => state.showToast);
  const publishDemoBusiness = useVelio((state) => state.publishDemoBusiness);
  const saveSetupDraft = useVelio((state) => state.saveSetupDraft);
  const profile = useVelio((state) => state.profile);
  const idVerified = useVelio((state) => state.idVerified);
  const idMethod = useVelio((state) => state.idMethod);
  const [initial] = useState(initialSetup);
  const [step, setStep] = useState<Step>("identity");
  const [identityVia, setIdentityVia] = useState<"bankid" | "document" | null>(initial.identityVia);
  const [seller, setSeller] = useState<Seller>(initial.seller);
  const [companyForm, setCompanyForm] = useState<CompanyFormId | "">(initial.companyForm);
  const [org, setOrg] = useState(initial.org);
  const [companyBusy, setCompanyBusy] = useState(false);
  const [company, setCompany] = useState<CompanyRecord | null>(initial.company);
  const [fTax, setFtax] = useState<"yes" | "no" | "unsure" | null>(initial.fTax);
  const [trades, setTrades] = useState<ServiceId[]>(initial.trades);
  const [offers, setOffers] = useState<Offer[]>(initial.offers);
  const [area, setArea] = useState<AddressHit | null>(initial.area);
  const [km, setKm] = useState(initial.km);
  const [photos, setPhotos] = useState<string[]>(initial.photos);
  const [visibility, setVisibility] = useState<ProfileVisibility>(initial.visibility);
  const [languages, setLanguages] = useState<string[]>(initial.languages);

  const accountId = useVelio((state) => state.accountId);
  const directory = useVelio((state) => state.directory);
  const myIdentity = useVelio((state) => state.myIdentity);
  const [hasFSkatt, setHasFSkatt] = useState(initial.fTax === "yes");
  const [fSkattOrgNr, setFSkattOrgNr] = useState(initial.org ? formatOrg(initial.org) : "");
  const fSkattTouched = useRef(false);
  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void import("@/lib/firebase/cloud")
      .then((m) => m.loadOwnFSkatt())
      .then((saved) => {
        if (cancelled) return;
        if (!fSkattTouched.current) {
          if (saved.fSkatt !== null) setHasFSkatt(saved.fSkatt);
          if (saved.orgNr) setFSkattOrgNr(saved.orgNr);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [accountId]);
  const flow = stepsFor(seller, idVerified);
  const [stepCheck, setStepCheck] = useState(0);
  useEffect(() => {
    if (!stepCheck) return;
    const timer = window.setTimeout(() => setStepCheck(0), 520);
    return () => window.clearTimeout(timer);
  }, [stepCheck]);

  const confirmNext = () => {
    setStepCheck((n) => n + 1);
    try {
      const cap = (window as Window & {
        Capacitor?: { Plugins?: { Haptics?: { impact?: (options: { style: string }) => Promise<void> } } };
      }).Capacitor;
      const haptics = cap?.Plugins?.Haptics;
      if (haptics?.impact) void haptics.impact({ style: "LIGHT" }).catch(() => undefined);
    } catch {
      /* Haptics are optional. */
    }
  };

  // A saved draft or a newly completed ID check must not leave the user on the removed step.
  useEffect(() => {
    if (step === "person" && idVerified) setStep("trades");
  }, [step, idVerified]);
  const index = flow.indexOf(step);

  const back = () => {
    if (step === "doc") setStep("identity");
    else if (index <= 0) {
      if (existingHelperProfile()) useVelio.setState({ sheet: "helper-status", sheetParked: false });
      else leaveHelperEntry();
    } else setStep(flow[index - 1]);
  };

  const openPrivate = () => {
    setSeller("private");
    setCompany(null);
    setStep(idVerified ? "trades" : "person");
  };

  useEffect(() => {
    if (!area || (area.lat != null && area.lng != null)) return;
    const controller = new AbortController();
    void searchAddresses(area.label, controller.signal)
      .then((hits) => {
        const hit = hits.find((item) => item.lat != null) ?? hits[0];
        if (hit && !controller.signal.aborted) setArea(hit);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [area]);

  useEffect(() => {
    if (step === "welcome") return;
    saveSetupDraft({
      ownerId: useVelio.getState().accountId,
      languages,
      step,
      identityVia,
      seller,
      companyForm,
      org,
      company,
      fTax,
      trades,
      offers,
      place: area?.label ?? "",
      detail: area?.detail ?? "",
      lat: area?.lat ?? null,
      lng: area?.lng ?? null,
      km,
      profileVisibility: visibility,
    });
  }, [step, identityVia, seller, companyForm, org, company, fTax, trades, offers, area, km, visibility, languages, saveSetupDraft]);

  const toggleTrade = (id: ServiceId) => {
    setTrades((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      return [...current, id];
    });
  };

  useEffect(() => {
    if (seller !== "company" || !validOrg(org)) {
      setCompanyBusy(false);
      if (!validOrg(org)) setCompany(null);
      return;
    }
    setCompany((current) => (orgDigits(current?.orgNumber || "") === org ? current : null));
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setCompanyBusy(true);
      void searchCompanies(org, controller.signal)
        .then((found) => {
          if (controller.signal.aborted) return;
          const hit = found.configured ? found.results[0] : undefined;
          setCompany(
            hit?.name
              ? { ...hit, fTax: null, source: "bolagsverket" }
              : null,
          );
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          if (!controller.signal.aborted) setCompany(null);
        })
        .finally(() => {
          if (!controller.signal.aborted) setCompanyBusy(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [org, seller]);

  const previousTrades = useRef<ServiceId[]>(initial.trades);
  const goPrice = () => {
    if (!trades.length) return showToast("Välj minst en tjänst");
    // Keep prices the person already saved. Only newly chosen services get preset prices.
    const next: Offer[] = trades.flatMap((id) => {
      const existing = presets[id].flatMap((item) => offers.filter((offer) => offer.name === item.name));
      if (existing.length) {
        return presets[id].map((item): Offer => {
          const saved = existing.find((offer) => offer.name === item.name);
          return saved ?? { ...item, on: false, priceType: "fixed" };
        });
      }
      if (offers.length && previousTrades.current.includes(id)) {
        return presets[id].map((item): Offer => ({ ...item, on: false, priceType: "fixed" }));
      }
      return presets[id].map((item): Offer => ({ ...item, on: true, priceType: "fixed" }));
    });
    const presetNames = new Set(Object.values(presets).flat().map((item) => item.name));
    for (const offer of offers) {
      if (!presetNames.has(offer.name) && !next.some((item) => item.name === offer.name)) next.push(offer);
    }
    previousTrades.current = trades;
    setOffers(next.filter((offer, i) => next.findIndex((item) => item.name === offer.name) === i));
    setStep("price");
  };

  const buildListing = (): Listing => {
    const active = offers.filter((offer) => offer.on);
    const names = trades.map((id) => services.find((item) => item.id === id)?.name).filter(Boolean);
    // Public listing text and serviceArea: district/city only, never the street or house number.
    const rawWhere = area ? publicAreaLabel(area.label, area.detail) : "";
    const where = rawWhere && !/din plats/i.test(rawWhere) ? rawWhere : publicAreaLabel(area?.detail || "", "") || "ditt område";
    const lookedUp = company?.source === "bolagsverket" && company.name ? company.name : "";
    const companyLabel = lookedUp || profile.name || "Företaget";
    const listing: Listing = {
      serviceId: trades[0],
      serviceIds: trades,
      title: seller === "private" ? "Privatperson" : companyLabel,
      desc:
        seller === "private"
          ? `Tar uppdrag som privatperson inom ${names.join(", ")} kring ${where}.`
          : lookedUp
            ? `${lookedUp} tar uppdrag inom ${names.join(", ")} kring ${where}.`
            : `Tar uppdrag inom ${names.join(", ")} kring ${where}.`,
      price: Math.min(...active.map((offer) => offer.price)),
      photos,
      offers: active.map(({ name, hours, price, priceType }) => ({
        name,
        hours,
        price,
        priceType: servicePriceType(priceType),
      })),
      areas: [`${where} · ${km} km`],
      radiusKm: km,
      ...(typeof area?.lat === "number" && typeof area?.lng === "number" ? { lat: area.lat, lng: area.lng } : {}),
      profileVisibility: visibility,
      hasFSkatt,
      fSkattOrgNr,
      languages,
      sellerKind: seller === "private" ? "private" : "company",
      demo: !idVerified,
      ...(seller === "private"
        ? {}
        : {
            companyName: companyLabel,
            orgNumber: formatOrg(orgDigits(company?.orgNumber || org)),
            ...(companyForm ? { companyForm } : {}),
            ...(fTax ? { fTax } : {}),
          }),
    };
    return listing;
  };

  const publish = () => {
    if (!offers.some((offer) => offer.on)) return showToast("Välj minst ett pris");
    if (!area) return showToast("Välj en adress i listan");
    const listing = buildListing();
    // The draft is cleared only after the profile is really saved (publishDemoBusiness resolves true).
    void publishDemoBusiness(listing).then((ok) => {
      if (ok) saveSetupDraft(null);
    });
  };

  const previewProvider = ((): Provider => {
    const listing = buildListing();
    const existing = directory.find((item) => item.id === accountId);
    const privateSeller = seller === "private";
    const name = myIdentity?.publicName || (privateSeller ? formatPublicName(profile.name) || profile.name : existing?.name || listing.companyName || profile.name) || "Privatperson";
    const location = publicServiceArea(listing.areas?.[0] || "Sverige", km);
    const where = location.split("·")[0].trim();
    return {
      ...(existing ?? {}),
      id: accountId || "preview",
      name,
      initials: initialsOf(name),
      serviceId: trades[0] ?? "annat",
      serviceIds: trades,
      title: privateSeller ? "Privatperson" : name,
      about: listing.desc,
      quote: "",
      reviewer: "",
      reviewAgo: "",
      slots: [],
      rating: existing?.rating ?? 0,
      reviews: existing?.reviews ?? 0,
      etaMin: 0,
      price: Number.isFinite(listing.price) ? listing.price : 0,
      offers: listing.offers,
      area: where,
      place: where,
      areas: [location],
      radiusKm: km,
      photo: profile.avatar || existing?.photo,
      photos: photos.filter((src) => src.startsWith("data:")),
      languages,
      sellerKind: privateSeller ? "private" : "company",
      hasFSkatt,
      companyName: privateSeller ? undefined : name,
      companyForm: privateSeller ? undefined : companyForm || undefined,
      hiringCompany: !privateSeller,
      demo: !hasLiveIdentity(idVerified, idMethod),
      lastActiveAt: existing?.lastActiveAt ?? Date.now(),
      profileVisibility: visibility === "private" ? "private" : "public",
    };
  })();

  if (step === "doc") {
    return (
      <div className="absolute inset-0 z-40 flex flex-col bg-cream px-5 pt-6">
        <button type="button" onClick={() => setStep("identity")} className="text-[1rem] font-semibold text-brown">
          Tillbaka
        </button>
        <h1 className="ios-title mt-4 text-[1.85rem]">ID-handling och selfie</h1>
        <p className="mt-3 text-[1rem] leading-relaxed text-muted">Pass, körkort eller ID-kort och en selfie.</p>
        <div className="mt-4">
          <StripeIdentityVerify onVerified={() => setIdentityVia("document")} />
        </div>
      </div>
    );
  }

  const advance = (next: Step) => {
    setStep(next);
    confirmNext();
  };

  const title =
    step === "identity"
      ? "ID-kontroll"
        : step === "org"
        ? "Hur vill du ta uppdrag?"
        : step === "person"
          ? "ID-kontroll"
          : step === "trades"
            ? "Vad erbjuder du?"
            : step === "price"
              ? "Vad kostar det från?"
              : step === "area"
                ? "Var jobbar du?"
                : step === "photo"
                  ? "En bild på dig"
                  : step === "work"
                    ? "Bilder från jobb"
                    : "Så här ser profilen ut";

  const subtitle =
    step === "identity"
      ? "Pass, körkort eller ID-kort och en selfie."
        : step === "org"
        ? "De flesta på VELIO hjälper som privatperson. Välj Företag om du har bolag."
        : step === "person"
          ? "Gör ID-kontrollen (legitimation och selfie)."
          : step === "trades"
            ? "Välj alla som passar."
            : step === "price"
              ? "Ändra priset om det behövs."
              : step === "area"
                ? "Kunder inom radien kan hitta dig."
                : step === "photo"
                  ? "Valfritt."
                  : step === "work"
                    ? "Valfritt. Högst fyra bilder."
                    : idVerified
                      ? idMethod === "stripe_identity"
                        ? "Profilen publiceras som verifierad med ID-handling."
                        : "Profilen publiceras som verifierad med BankID."
                      : "Identiteten är inte verifierad än.";

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-cream">
      <div className="px-5 pt-4">
        <div className="flex items-center justify-between text-[0.8125rem] font-semibold text-muted">
          <button type="button" onClick={back} className="text-[1rem] font-semibold text-brown">
            Tillbaka
          </button>
          <span className="flex items-center gap-2">
            <span className="grid size-5 place-items-center" aria-hidden="true">
              {stepCheck > 0 ? (
                <span key={stepCheck} className="velio-step-check grid size-5 place-items-center rounded-full bg-[#111111] text-white">
                  <svg viewBox="0 0 20 20" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4.5 10.3 8.2 14 15.5 6.3" pathLength="1" />
                  </svg>
                </span>
              ) : null}
            </span>
            Steg {Math.max(index, 0) + 1} av {flow.length}
          </span>
        </div>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-sand">
          <div className={cn("velio-onboarding-progress h-full rounded-full bg-brown")} data-check={stepCheck > 0 ? "1" : undefined} style={{ width: `${((Math.max(index, 0) + 1) / flow.length) * 100}%` }} />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-4">
        <h1 className="ios-title text-[1.85rem] leading-tight">{title}</h1>
        <p className="mt-2 text-[1rem] leading-relaxed text-muted">{subtitle}</p>
        <div className="mt-6">
          {step === "identity" ? (
            <IdentityChoice
              onStripeVerified={() => setIdentityVia("document")}
              onBankIdVerified={() => setIdentityVia("bankid")}
              stripeHint="Pass, körkort eller ID-kort och en selfie."
            />
          ) : null}

          {step === "org" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <ChoiceCard icon={UserRound} title="Privatperson" subtitle="Standard · inget företag" selected={seller === "private"} onClick={() => { setSeller("private"); setCompanyForm(""); }} />
                <ChoiceCard icon={Building2} title="Företag" subtitle="AB, enskild firma eller HB" selected={seller === "company"} onClick={() => setSeller("company")} />
              </div>
              {seller === "company" ? (
                <OrgNumberFields
                  digits={org}
                  busy={companyBusy}
                  company={company?.source === "bolagsverket" ? company : null}
                  companyForm={companyForm}
                  fTax={fTax}
                  onDigits={(value) => setOrg(orgDigits(value))}
                  onForm={setCompanyForm}
                  onTax={setFtax}
                />
              ) : null}
            </div>
          ) : null}

          {step === "person" && !idVerified ? (
            <IdentityChoice
              onStripeVerified={() => setIdentityVia("document")}
              onBankIdVerified={() => setIdentityVia("bankid")}
            />
          ) : null}

          {step === "trades" ? (
            <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              {services.map((service) => {
                const on = trades.includes(service.id);
                return (
                  <button
                    key={service.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleTrade(service.id)}
                    className={cn("min-h-16 rounded-2xl border px-3 py-3 text-left", on ? "border-brown bg-brown text-paper" : "border-line bg-paper")}
                  >
                    <span className="mb-1.5 grid size-9 place-items-center rounded-full text-lg ring-2 ring-white shadow-sm" style={{ background: badgeFor(service.id).bg }} aria-hidden>{badgeFor(service.id).emoji}</span>
                    <span className="block font-semibold">{service.name}</span>
                    <span className={cn("mt-0.5 block text-[0.8125rem]", on ? "text-paper/80" : "text-muted")}>{service.desc}</span>
                  </button>
                );
              })}
            </div>
            </div>
          ) : null}

          {step === "price" ? (
            <div className="space-y-2">
              {offers.map((offer, index) => {
                const priceType = servicePriceType(offer.priceType);
                return (
                  <div key={`${offer.name}-${index}`} className="rounded-2xl border border-line bg-paper px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={offer.on ? "Ta bort" : "Lägg till"}
                        onClick={() => setOffers(offers.map((item, itemIndex) => (itemIndex === index ? { ...item, on: !item.on } : item)))}
                        className={cn("grid size-7 shrink-0 place-items-center rounded-full", offer.on ? "bg-brown text-paper" : "border border-line")}
                      >
                        {offer.on ? <Check className="size-4" /> : null}
                      </button>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold leading-tight">{offer.name}</span>
                        <span className="block truncate text-[0.8125rem] text-muted">{offer.hours}</span>
                      </span>
                    </div>
                    <div className="mt-2 flex flex-nowrap items-center justify-between gap-2">
                      <PriceModelToggle
                        name={offer.name}
                        value={priceType}
                        onChange={(next) => setOffers(offers.map((item, itemIndex) => (itemIndex === index ? { ...item, priceType: next } : item)))}
                      />
                      <label className="flex shrink-0 items-center gap-1 text-[1rem] font-semibold">
                        <span className="text-muted">från</span>
                        <input
                          inputMode="numeric"
                          value={offer.price}
                          aria-label={`Pris ${offer.name}`}
                          onChange={(event) => {
                            const price = Number(event.target.value.replace(/\D/g, "").slice(0, 6)) || 0;
                            setOffers(offers.map((item, itemIndex) => (itemIndex === index ? { ...item, price } : item)));
                          }}
                          className="h-9 w-14 rounded-full border border-line bg-cream px-2 text-right tabular-nums outline-none"
                        />
                        <span className="w-11 text-left text-[0.8125rem] whitespace-nowrap">{servicePriceUnit(priceType)}</span>
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {step === "area" ? (
            <div className="relative z-10 space-y-3">
              <RadiusMap km={km} lat={area?.lat ?? 59.3293} lng={area?.lng ?? 18.0686} />
              <AddressSearch picked={area} onPick={setArea} onClear={() => setArea(null)} />
              <div>
                <div className="mb-1 flex justify-between text-[1rem] font-semibold">
                  <span>Radie</span>
                  <span>{km} km</span>
                </div>
                <input type="range" min={5} max={50} value={km} onChange={(event) => setKm(Number(event.target.value))} className="w-full accent-[#4A2C1D]" />
              </div>
            </div>
          ) : null}

          {step === "photo" ? (
            <div className="flex flex-col items-center py-6">
              <ProfilePhoto large prompt />
              <p className="mt-3 text-[1rem] text-muted">{profile.avatar ? "Tryck för att byta." : "Tryck för att lägga till. Du kan hoppa över."}</p>
            </div>
          ) : null}

          {step === "work" ? (
            <div>
              <div className="grid grid-cols-2 gap-2">
                {photos.map((src) => (
                  <img key={src.slice(0, 32)} src={src} alt="" className="h-28 w-full rounded-2xl object-cover" />
                ))}
                {photos.length < 4 ? (
                  <label className="grid h-28 cursor-pointer place-items-center rounded-2xl border border-dashed border-line text-[1rem] text-muted">
                    Lägg till
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        void readPhoto(file).then((src) => {
                          setPhotos((current) => [...current, src].slice(0, 4));
                          showToast("Bilden sparas när du publicerar");
                        });
                      }}
                    />
                  </label>
                ) : null}
              </div>
              <div className="mt-4 space-y-3">
                <ProfileExtrasFields
                  languages={languages}
                  onLanguages={setLanguages}
                />
                <CvUploadCard />
              </div>
            </div>
          ) : null}

          {step === "preview" && seller ? (
            <section aria-label="Så ser kunder din profil" className="space-y-5">
              <p className="text-[0.875rem] font-medium text-muted">Så ser kunder din profil</p>
              <ProviderPreview preview={previewProvider} />
              <FSkattToggle
                on={hasFSkatt}
                number={fSkattOrgNr}
                onToggle={(value) => {
                  fSkattTouched.current = true;
                  setHasFSkatt(value);
                }}
                onNumber={(value) => {
                  fSkattTouched.current = true;
                  setFSkattOrgNr(value);
                }}
              />
              <div className="space-y-3 rounded-2xl border border-line bg-paper p-4">
                <ProfileVisibilityChoice value={visibility} onChange={setVisibility} />
                <p className="flex items-start gap-2 border-t border-line pt-3 text-[0.9375rem] leading-snug text-muted">
                  <Shield className="mt-0.5 size-4 shrink-0" aria-hidden />
                  Du tar ut dina pengar under Saldo.
                </p>
              </div>
            </section>
          ) : null}
        </div>
      </div>
      <div className={cn("px-5 pt-2 pb-4", step === "preview" && "border-t border-line bg-cream pt-3")}>
        {(step === "org" && !seller) ? null : (
          <button
            type="button"
            onClick={() => {
              if (step === "identity") {
                if (idVerified) setIdentityVia(idMethod === "stripe_identity" ? "document" : "bankid");
                advance("org");
                return;
              }
              if (step === "org") {
                if (seller === "private") { openPrivate(); confirmNext(); }
                else {
                  if (!companyForm) return showToast("Välj bolagsform: aktiebolag, enskild firma eller annan form");
                  if (!validOrg(org)) {
                    return showToast(companyForm === "enskild_firma" ? "Enskild firma använder personnummer som 10 siffror." : "Kontrollera organisationsnumret");
                  }
                  if (!fTax) return showToast("Välj F-skatt: ja, nej eller vet inte");
                  advance("trades");
                }
                return;
              }
              else if (step === "person") advance("trades");
              else if (step === "trades") { goPrice(); if (trades.length) confirmNext(); }
              else if (step === "price") {
                if (!offers.some((offer) => offer.on)) return showToast("Behåll minst ett pris");
                advance("area");
              } else if (step === "area") {
                if (!area?.label) return showToast("Välj adressen du utgår från");
                advance("photo");
              }
              else if (step === "photo") advance("work");
              else if (step === "work") advance("preview");
              else if (step === "preview") runWithBankId(publish);
            }}
            className="h-14 w-full rounded-full bg-brown text-[1.0625rem] font-semibold text-paper disabled:opacity-50"
          >
            {step === "work" && photos.length === 0 ? "Hoppa över" : step === "preview" ? "Publicera profil" : "Nästa"}
          </button>
        )}
      </div>
    </div>
  );
}

function OrgNumberFields({
  digits,
  busy,
  company,
  companyForm,
  fTax,
  onDigits,
  onForm,
  onTax,
}: {
  digits: string;
  busy: boolean;
  company: CompanyRecord | null;
  companyForm: CompanyFormId | "";
  fTax: "yes" | "no" | "unsure" | null;
  onDigits: (value: string) => void;
  onForm: (value: CompanyFormId | "") => void;
  onTax: (value: "yes" | "no" | "unsure") => void;
}) {
  const invalid = digits.length === 10 && !validOrg(digits);
  const ready = validOrg(digits);
  const enskild = companyForm === "enskild_firma";
  const address = [company?.street, company?.postalCode, company?.city].filter(Boolean).join(", ");
  return (
    <div className="space-y-3">
      <label className="block">
        <span className="mb-2 block text-[1rem] font-medium text-muted">Bolagsform</span>
        <select
          value={companyForm}
          aria-label="Bolagsform"
          onChange={(event) => {
            const value = event.target.value;
            if (value === "" || isCompanyFormId(value)) onForm(value);
          }}
          className="h-14 w-full rounded-2xl border border-line bg-paper px-4 text-[1.0625rem] text-ink outline-none"
        >
          <option value="">Välj bolagsform</option>
          {COMPANY_FORMS.map((form) => (
            <option key={form.id} value={form.id}>{form.label}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-2 block text-[1rem] font-medium text-muted">{enskild ? "Personnummer (organisationsnummer)" : "Organisationsnummer"}</span>
        <input
          value={formatOrg(digits)}
          inputMode="numeric"
          autoComplete="off"
          placeholder={enskild ? "ÅÅMMDD-XXXX" : "556677-8899"}
          aria-label={enskild ? "Personnummer som organisationsnummer" : "Organisationsnummer"}
          aria-invalid={invalid}
          onChange={(event) => onDigits(event.target.value)}
          className="h-14 w-full rounded-2xl border border-line bg-paper px-4 text-lg tracking-wide text-ink outline-none"
        />
      </label>
      {invalid ? <p className="text-[1rem] text-red-800">Kontrollera numret (10 siffror).</p> : null}
      {busy ? <p className="text-[1rem] text-muted">Hämtar företagsuppgifter…</p> : null}
      {company?.name ? (
        <div className="rounded-2xl bg-sand px-3 py-3">
          <p className="font-semibold">{company.name}</p>
          {address ? <p className="mt-1 text-[1rem] text-muted">{address}</p> : null}
          {isPersonnummerShaped(company.orgNumber) ? null : <p className="mt-1 text-[1rem] text-muted">{company.orgNumber}</p>}
        </div>
      ) : ready && !busy ? (
        <p className="text-[1rem] text-muted">
          {enskild || isPersonnummerShaped(digits)
            ? "Enskild firma använder ditt personnummer. Du kan gå vidare utan träff."
            : "Inget bolag hittades. Du kan ändå gå vidare."}
        </p>
      ) : (
        <p className="text-[1rem] text-muted">
          {enskild
            ? "Skriv personnumret med 10 siffror."
            : "Vi hämtar uppgifterna automatiskt."}
        </p>
      )}
      <div>
        <p className="text-[1rem] font-medium">F-skatt</p>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {(
            [
              ["yes", "Ja"],
              ["no", "Nej"],
              ["unsure", "Vet inte"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={fTax === value}
              onClick={() => onTax(value)}
              className={cn("h-12 rounded-full text-[1rem] font-semibold", fTax === value ? "bg-brown text-paper" : "border border-line bg-paper")}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[0.8125rem] leading-snug text-muted">Visas inte på profilen.</p>
      </div>
    </div>
  );
}
