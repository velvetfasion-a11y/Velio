import { useEffect, useRef, useState } from "react";
import {
  Briefcase,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Image as ImageIcon,
  Info,
  Landmark,
  Layers,
  MapPin,
  MessageSquare,
  Pencil,
  Plus,
  Shield,
  Star,
  Type,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { areaLayout, kr, services, type ServiceId } from "@/lib/velio/data";
import { formatServiceOfferPrice, servicePriceType, servicePriceUnit, type ServicePriceType } from "@/lib/velio/price";
import { PriceModelToggle } from "@/components/velio/price-model-toggle";
import { COMPANY_FORMS, isCompanyFormId, orgDigits as toOrgDigits, validOrg, type CompanyFormId } from "@/lib/velio/company";
import { saveWeekTemplate } from "@/lib/velio/schedule";
import { useVelio, type BusinessForm } from "@/lib/velio/store";
import { AppHeader } from "@/components/velio/header";
import { ProfilePhoto } from "@/components/velio/ui";
import { cn } from "@/lib/cn";
import { asset } from "@/lib/velio/asset";

const levels = ["Nybörjare", "1–3 år", "3–5 år", "5–10 år", "10+ år"];
const hours = Array.from({ length: 16 }, (_, index) => `${String(index + 6).padStart(2, "0")}:00`);
const dayNames = ["Mån", "Tis", "Ons", "Tor", "Fre", "Lör", "Sön"];

const blurbs = [
  "Namn, yrke och bild visas för kunder. Vi frågar så att rätt person kan anlita dig.",
  "Tjänster och kvalifikationer syns på profilen. Inget publiceras förrän du själv trycker publicera.",
  "Plats och tider styr vilka uppdrag du ser. Platsen delas bara när du slår på den.",
  "Pris, företagsuppgifter och identitet. Aktiebolag, enskild firma och andra bolagsformer sparas som dina uppgifter — VELIO kontrollerar dem inte automatiskt.",
];

type Offer = { id: string; name: string; hours: string; price: number; on: boolean; priceType?: ServicePriceType };

export function OnboardSheet() {
  const closeSheet = useVelio((state) => state.closeSheet);
  const hasProfilePhoto = useVelio((state) => Boolean(state.profile.avatar));
  const finishOnboard = useVelio((state) => state.finishOnboard);
  const saveBusinessForm = useVelio((state) => state.saveBusinessForm);
  const showToast = useVelio((state) => state.showToast);
  const saved = useRef(useVelio.getState().businessForm).current;
  const listing = useRef(useVelio.getState().listing).current;
  const profileName = useRef(useVelio.getState().profile.name.trim()).current;
  const savedTitle = saved?.title || listing?.title || profileName;
  const savedDesc = saved?.desc || (listing?.desc ?? "");
  const tradesOf = (source: { serviceIds?: ServiceId[]; serviceId?: ServiceId | "" } | null | undefined) => {
    if (!source) return null;
    if (source.serviceIds) return source.serviceIds;
    if (source.serviceId) return [source.serviceId];
    return null;
  };
  const initialServices = tradesOf(saved) ?? tradesOf(listing) ?? [];
  const savedOther = saved?.otherTrade || listing?.otherTrade || "";
  const startedAtPlace = useRef(useVelio.getState().onboardFocus === "place").current;
  const [step, setStep] = useState(startedAtPlace ? 3 : 1);
  useEffect(() => {
    if (useVelio.getState().onboardFocus) useVelio.setState({ onboardFocus: null });
  }, []);
  const [serviceIds, setServiceIds] = useState<ServiceId[]>(() => {
    const ids = [...initialServices];
    if (savedOther && !ids.includes("annat") && ids.length < 3) ids.push("annat");
    return ids;
  });
  const [otherTrade, setOtherTrade] = useState(savedOther);
  const otherOn = serviceIds.includes("annat");
  const [title, setTitle] = useState(savedTitle);
  const [desc, setDesc] = useState(savedDesc.startsWith("\n") ? savedDesc.trim() : savedDesc);
  const [level, setLevel] = useState(saved?.level || listing?.experience || "");
  const [certs, setCerts] = useState<string[]>(saved?.certs ?? listing?.qualifications ?? []);
  const [certDraft, setCertDraft] = useState("");
  const [minSum, setMinSum] = useState(saved?.minSum ? String(saved.minSum) : listing?.price ? String(listing.price) : "");
  const [photos, setPhotos] = useState<string[]>((saved?.photos ?? listing?.photos ?? []).filter((src) => src.startsWith("data:")));
  const [offers, setOffers] = useState<Offer[]>(
    saved?.offers?.length
      ? saved.offers
      : (listing?.offers ?? []).map((offer) => ({ ...offer, id: crypto.randomUUID(), on: true })),
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draftOffer, setDraftOffer] = useState({ name: "", hours: "", price: "" });
  const includes = useRef(saved?.includes ?? listing?.includes ?? []).current
  const [extras, setExtras] = useState<{ name: string; price: number }[]>(saved?.extras ?? listing?.extras ?? []);
  const [extraOpen, setExtraOpen] = useState(false);
  const [extraName, setExtraName] = useState("");
  const [extraPrice, setExtraPrice] = useState("");
  const previousPlace = (saved?.areas ?? listing?.areas ?? []).find((area) => area !== "Överallt" && !(area in areaLayout));
  const located = useRef(useVelio.getState()).current;
  const [areaMode, setAreaMode] = useState<"radius" | "areas" | "city">("radius");
  const [areas, setAreas] = useState<string[]>(previousPlace ? [previousPlace.replace(/ · \d+ km$/, "")] : located.locationOn && located.userLocation?.label ? [located.userLocation.label] : []);
  const [followGps, setFollowGps] = useState(!previousPlace && Boolean(located.locationOn && located.userLocation?.label));
  const locationOn = useVelio((state) => state.locationOn);
  const userLocation = useVelio((state) => state.userLocation);
  const allowLocation = useVelio((state) => state.allowLocation);
  const locationBusy = useVelio((state) => state.locationBusy);
  const [km, setKm] = useState(saved?.km ?? 20);
  const [days, setDays] = useState(saved?.days ?? [0, 1, 2, 3, 4]);
  const [from, setFrom] = useState(saved?.from ?? "08:00");
  const [to, setTo] = useState(saved?.to ?? "17:00");
  const [offs, setOffs] = useState<string[]>(saved?.offs ?? []);
  const [offOpen, setOffOpen] = useState(false);
  const [offDate, setOffDate] = useState("");
  const [notice, setNotice] = useState(saved?.notice ?? "Snarast");
  const [payout, setPayout] = useState(saved?.payout ?? true);
  const [terms, setTerms] = useState(saved?.terms ?? true);
  const [companyName, setCompanyName] = useState(saved?.companyName ?? "");
  const [companyForm, setCompanyForm] = useState<CompanyFormId | "">(saved?.companyForm ?? "");
  const [orgNumber, setOrgNumber] = useState(saved?.orgNumber ?? "");
  const [fTax, setFTax] = useState<"yes" | "no" | "unsure">(saved?.fTax ?? "unsure");

  const toggleService = (id: ServiceId) => {
    setServiceIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= 3) {
        showToast("Du kan välja högst tre yrken");
        return current;
      }
      return [...current, id];
    });
  };

  useEffect(() => {
    if (followGps && userLocation?.label) setAreas([userLocation.label]);
  }, [followGps, userLocation]);

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = 6 - photos.length;
    if (room <= 0) return showToast("Du kan lägga till högst sex bilder");
    const next: string[] = [];
    for (const file of [...files].slice(0, room)) {
      next.push(await readWorkPhoto(file));
    }
    setPhotos([...photos, ...next]);
  };

  useEffect(() => {
    const form: BusinessForm = {
      serviceId: serviceIds[0] ?? "",
      serviceIds,
      otherTrade: otherOn ? otherTrade.trim() : "",
      title,
      desc,
      level,
      certs,
      minSum: Number(minSum) || 0,
      photos,
      offers,
      includes,
      extras,
      areaMode,
      areas,
      km,
      days,
      from,
      to,
      offs,
      notice,
      payout,
      terms,
      companyName,
      orgNumber,
      companyForm: companyForm || undefined,
      fTax,
    };
    saveBusinessForm(form);
  }, [serviceIds, otherOn, otherTrade, title, desc, level, certs, minSum, photos, offers, includes, extras, areaMode, areas, km, days, from, to, offs, notice, payout, terms, companyName, orgNumber, companyForm, fTax, saveBusinessForm]);

  const next = () => {
    if (step === 1) {
      if (!serviceIds.length && !(otherOn && otherTrade.trim().length > 1)) return showToast("Välj minst ett yrke");
      if (title.trim().length < 3) return showToast("Skriv en titel");
      if (!level) return showToast("Välj hur många års erfarenhet du har");
      if (desc.trim().length < 12) return showToast("Beskriv dig lite mer");
    }
    if (step === 2 && !offers.some((offer) => offer.on)) return showToast("Lägg till minst en tjänst");
    if (step === 3 && (areas[0]?.trim().length ?? 0) < 2) return showToast("Ange en önskad plats");
    if (step === 3 && days.length === 0) return showToast("Välj minst en arbetsdag");
    setStep(step + 1);
  };

  const publish = () => {
    const active = offers.filter((offer) => offer.on);
    const minimum = Number(minSum);
    if (!serviceIds.length && !(otherOn && otherTrade.trim())) return showToast("Välj minst ett yrke");
    if (!terms) return showToast("Godkänn villkoren för att publicera");
    if (!/^\d+$/.test(minSum) || minimum < 1) return showToast("Skriv minsta summa i hela kronor");
    const rawOrg = orgNumber.replace(/\D/g, "");
    const orgDigits = toOrgDigits(orgNumber);
    if (rawOrg && (rawOrg.length < 10 || (rawOrg.length !== 10 && rawOrg.length < 12) || !validOrg(orgDigits))) {
      return showToast(companyForm === "enskild_firma"
        ? "Enskild firma använder personnummer som 10 siffror (ÅÅMMDD-XXXX)."
        : "Kontrollera organisationsnumret. Det ska vara 10 siffror och behöver inte börja med 55.");
    }
    const primary = serviceIds[0] ?? "rep";
    saveWeekTemplate(days, from, to);
    finishOnboard({
      serviceId: primary,
      serviceIds,
      otherTrade: otherOn ? otherTrade.trim() : "",
      title: title.trim(),
      desc: desc.trim(),
      price: minimum,
      experience: level,
      photos,
      offers: active.slice(0, 10).map(({ name, hours, price, priceType }) => ({
        name,
        hours,
        price,
        priceType: servicePriceType(priceType),
      })),
      includes,
      qualifications: certs,
      extras,
      areas: areas[0]?.trim() ? [`${areas[0].trim()} · ${km} km`] : [],
      companyName: companyName.trim() || undefined,
      orgNumber: orgDigits ? `${orgDigits.slice(0, 6)}-${orgDigits.slice(6)}` : undefined,
      companyForm: companyForm || undefined,
      fTax,
    });
  };

  return (
    <div className="sheet-in absolute inset-0 z-40 flex flex-col bg-sand">
      <AppHeader onBack={() => (step === 1 || (startedAtPlace && step === 3) ? closeSheet() : setStep(step - 1))} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-4">
        <h2 className="mb-3 text-xl font-semibold">Velio Business</h2>
        <div className="relative overflow-hidden rounded-[1.2rem]">
          <img src={asset("/velio/business.jpg")} alt="" className="h-36 w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-b from-brown/75 to-brown/25" />
          <div className="absolute inset-x-0 top-0 px-4 pt-3.5 text-white">
            <h3 className="font-serif text-[1.45rem] leading-none">Uppdatera ditt jobb</h3>
            <p className="mt-1.5 max-w-[16rem] text-[1rem] leading-snug">{blurbs[step - 1]}</p>
          </div>
        </div>
        <div className="-mt-10 flex flex-col items-center">
          <ProfilePhoto large prompt />
          <p className="mt-2 text-[1rem] font-semibold">Profilbild</p>
          <p className="text-[0.8125rem] text-muted">{hasProfilePhoto ? "Tryck för att byta bild." : "Tryck för att lägga upp din bild."}</p>
        </div>
        <Stepper step={step} />
        <div className="mt-4 rounded-[1.3rem] border border-line bg-paper/80 backdrop-blur-xl p-4">
          {step === 1 ? (
            <StepInfo
              serviceIds={serviceIds}
              otherOn={otherOn}
              otherTrade={otherTrade}
              title={title}
              desc={desc}
              level={level}
              photos={photos}
              onToggleService={toggleService}
              onOtherTrade={setOtherTrade}
              onTitle={setTitle}
              onDesc={setDesc}
              onLevel={setLevel}
              onAddPhotos={(files) => void addPhotos(files)}
              onRemovePhoto={(src) => setPhotos(photos.filter((item) => item !== src))}
            />
          ) : null}
          {step === 2 ? (
            <StepServices
              offers={offers}
              editing={editing}
              adding={adding}
              draft={draftOffer}
              certs={certs}
              certDraft={certDraft}
              extras={extras}
              extraOpen={extraOpen}
              extraName={extraName}
              extraPrice={extraPrice}
              onToggle={(id) => setOffers(offers.map((offer) => (offer.id === id ? { ...offer, on: !offer.on } : offer)))}
              onEdit={setEditing}
              onPrice={(id, price) => setOffers(offers.map((offer) => (offer.id === id ? { ...offer, price } : offer)))}
              onPriceType={(id, priceType) => setOffers(offers.map((offer) => (offer.id === id ? { ...offer, priceType } : offer)))}
              onRemove={(id) => setOffers(offers.filter((offer) => offer.id !== id))}
              onAdding={setAdding}
              onDraft={setDraftOffer}
              onCreate={() => {
                if (offers.length >= 10) return showToast("Du kan lägga till högst tio tjänster");
                const price = Number(draftOffer.price);
                if (draftOffer.name.trim().length < 2 || !Number.isFinite(price) || price <= 0) return showToast("Fyll i namn och pris");
                setOffers([...offers, { id: crypto.randomUUID(), name: draftOffer.name.trim(), hours: draftOffer.hours.trim() || "Efter överenskommelse", price, on: true, priceType: "fixed" }]);
                setDraftOffer({ name: "", hours: "", price: "" });
                setAdding(false);
              }}
              onCertDraft={setCertDraft}
              onAddCert={() => {
                const text = certDraft.trim();
                if (text.length < 2) return showToast("Skriv en kvalifikation");
                setCerts([...certs, text]);
                setCertDraft("");
              }}
              onRemoveCert={(name) => setCerts(certs.filter((item) => item !== name))}
              onExtraOpen={setExtraOpen}
              onExtraName={setExtraName}
              onExtraPrice={setExtraPrice}
              onAddExtra={() => {
                const price = Number(extraPrice);
                if (extraName.trim().length < 2 || !Number.isFinite(price)) return showToast("Fyll i tillval och pris");
                setExtras([...extras, { name: extraName.trim(), price }]);
                setExtraName("");
                setExtraPrice("");
                setExtraOpen(false);
              }}
              onRemoveExtra={(name) => setExtras(extras.filter((item) => item.name !== name))}
            />
          ) : null}
          {step === 3 ? (
            <StepArea
              place={areas[0] ?? ""}
              km={km}
              gpsOn={locationOn}
              gpsLabel={userLocation?.label ?? ""}
              gpsBusy={locationBusy}
              days={days}
              from={from}
              to={to}
              offs={offs}
              offOpen={offOpen}
              offDate={offDate}
              notice={notice}
              onUseGps={() => {
                setFollowGps(true);
                setAreaMode("radius");
                void allowLocation();
              }}
              onPlace={(value) => {
                setFollowGps(false);
                setAreaMode("radius");
                setAreas(value.trim() ? [value.trim()] : []);
              }}
              onKm={setKm}
              onDay={(index) => setDays(days.includes(index) ? days.filter((day) => day !== index) : [...days, index])}
              onFrom={setFrom}
              onTo={setTo}
              onOffOpen={setOffOpen}
              onOffDate={setOffDate}
              onAddOff={() => {
                if (!offDate) return;
                setOffs([...offs, offDate]);
                setOffDate("");
                setOffOpen(false);
              }}
              onNotice={setNotice}
            />
          ) : null}
          {step === 4 ? (
            <StepPay
              minSum={minSum}
              onMinSum={setMinSum}
              payout={payout}
              terms={terms}
              companyName={companyName}
              companyForm={companyForm}
              orgNumber={orgNumber}
              fTax={fTax}
              onCompanyName={setCompanyName}
              onCompanyForm={setCompanyForm}
              onOrgNumber={setOrgNumber}
              onFTax={setFTax}
              onPayout={setPayout}
              onTerms={setTerms}
              onBank={() => showToast("Inget utbetalningskonto är kopplat ännu")}
              onVerify={() => {
                closeSheet();
                useVelio.getState().go("verify-id");
              }}
            />
          ) : null}
        </div>
      </div>
      <div className="flex gap-2 px-4 pt-2 pb-4">
        {step > 1 ? (
          <button type="button" onClick={() => setStep(step - 1)} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full border border-line bg-white font-semibold">
            <ChevronRight className="size-4 rotate-180" /> Tillbaka
          </button>
        ) : null}
        {step < 4 ? (
          <button type="button" onClick={next} className="h-12 flex-[1.4] rounded-full bg-bronze font-semibold text-white">
            {step === 1 ? "Nästa: Tjänster" : step === 2 ? "Nästa: Område & tid" : "Nästa: Pris & betalning"} →
          </button>
        ) : (
          <button type="button" onClick={publish} className="flex h-12 flex-[1.4] items-center justify-center gap-2 rounded-full bg-bronze font-semibold text-white">
            Publicera jobb <Check className="size-4" />
          </button>
        )}
      </div>
    </div>
  );
}

function Stepper({ step }: { step: number }) {
  const items = [
    { icon: Briefcase, label: "1. Jobb & info" },
    { icon: Layers, label: "2. Tjänster" },
    { icon: MapPin, label: "3. Område & tid" },
    { icon: Wallet, label: "4. Pris & betalning" },
  ];
  return (
    <div className="relative mt-4 grid grid-cols-4">
      <div className="absolute top-[1.05rem] right-[12%] left-[12%] h-px bg-[#e4ddd4]" />
      <div className="absolute top-[1.05rem] left-[12%] h-px bg-bronze" style={{ width: `${((step - 1) / 3) * 76}%` }} />
      {items.map((item, index) => {
        const Icon = item.icon;
        const current = index + 1 === step;
        const done = index + 1 < step;
        return (
          <div key={item.label} className="relative z-10 text-center">
            <span className={cn("mx-auto grid size-9 place-items-center rounded-full border bg-sand", current ? "border-bronze bg-bronze text-white" : "border-line text-bronze")}>
              {done ? <Check className="size-4" /> : <Icon className="size-4" />}
            </span>
            <span className={cn("mt-1 block text-[0.8125rem] leading-tight", current && "font-semibold")}>{item.label}</span>
          </div>
        );
      })}
    </div>
  );
}

function Label({ icon: Icon, children }: { icon: typeof Briefcase; children: string }) {
  return (
    <div className="mb-2 flex items-center gap-2 font-semibold">
      <Icon className="size-4 text-bronze" />
      {children}
    </div>
  );
}

function readWorkPhoto(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 720;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = () => reject(new Error("bild"));
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function StepInfo(props: {
  serviceIds: ServiceId[];
  otherOn: boolean;
  otherTrade: string;
  title: string;
  desc: string;
  level: string;
  photos: string[];
  onToggleService: (id: ServiceId) => void;
  onOtherTrade: (value: string) => void;
  onTitle: (value: string) => void;
  onDesc: (value: string) => void;
  onLevel: (value: string) => void;
  onAddPhotos: (files: FileList | null) => void;
  onRemovePhoto: (src: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [titleOpen, setTitleOpen] = useState(false);
  return (
    <div className="space-y-4">
      <div>
        <Label icon={Briefcase}>Dina yrken *</Label>
        <p className="mb-2 text-[1rem] text-muted">Välj upp till tre. Tryck en gång till för att ta bort.</p>
        <div className="flex flex-wrap gap-1.5">
          {services.map((service) => {
            const active = props.serviceIds.includes(service.id);
            return (
              <button
                key={service.id}
                type="button"
                aria-pressed={active}
                onClick={() => props.onToggleService(service.id)}
                className={cn("rounded-full px-3 py-1.5 text-[1rem]", active ? "bg-bronze text-white" : "border border-line bg-white")}
              >
                {service.name}
              </button>
            );
          })}
        </div>
        {props.otherOn ? (
          <input
            value={props.otherTrade}
            onChange={(event) => props.onOtherTrade(event.target.value)}
            placeholder="Beskriv vilka Annat-uppdrag du kan ta"
            className="mt-2 w-full rounded-2xl border border-line bg-white px-4 py-3 text-[1rem] outline-none"
          />
        ) : null}
      </div>
      <div className="rounded-2xl border border-line bg-white p-3">
        <Label icon={Type}>Titel på din profil *</Label>
        {titleOpen ? (
          <input
            autoFocus
            value={props.title}
            onChange={(event) => props.onTitle(event.target.value)}
            onBlur={() => setTitleOpen(false)}
            className="w-full rounded-2xl border border-line bg-white px-4 py-3 text-[1rem] outline-none"
          />
        ) : (
          <button type="button" onClick={() => setTitleOpen(true)} className="flex w-full items-center justify-between rounded-2xl border border-line bg-white px-4 py-3 text-left text-[1rem]">
            <span className="font-semibold">{props.title}</span>
            <Pencil className="size-4 text-muted" />
          </button>
        )}
        <p className="mt-3 text-[0.8125rem] font-semibold tracking-wide text-bronze">ERFARENHET</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {levels.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={props.level === item}
              onClick={() => props.onLevel(item)}
              className={cn("rounded-full px-3 py-1 text-[0.8125rem]", props.level === item ? "bg-bronze text-white" : "border border-line")}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      <div>
        <Label icon={MessageSquare}>Beskrivning *</Label>
        <textarea value={props.desc} maxLength={500} onChange={(event) => props.onDesc(event.target.value)} placeholder="Berätta kort om dig, ditt företag och vad du erbjuder." className="h-24 w-full rounded-2xl border border-line bg-white px-4 py-3 text-[1rem] outline-none" />
        <p className="text-right text-[0.8125rem] text-muted">{props.desc.length}/500</p>
      </div>
      <div>
        <Label icon={ImageIcon}>Bilder</Label>
        <p className="mb-2 text-[1rem] text-muted">Visa öppet arbete och jobb du utför.</p>
        <div className="flex gap-2 overflow-x-auto">
          <button type="button" onClick={() => fileRef.current?.click()} className="grid size-20 shrink-0 place-items-center rounded-2xl border border-line bg-sand text-[0.8125rem] text-muted">
            <Plus className="size-5" />
            Lägg till bild
          </button>
          {props.photos.map((src) => (
            <span key={src.slice(0, 48)} className="relative size-20 shrink-0">
              <img src={src} alt="" className="size-20 rounded-2xl object-cover" />
              <button type="button" aria-label="Ta bort bild" onClick={() => props.onRemovePhoto(src)} className="absolute -top-1 -right-1 grid size-5 place-items-center rounded-full bg-white shadow">
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => props.onAddPhotos(event.target.files)} />
      </div>
    </div>
  );
}

function StepServices(props: {
  offers: Offer[];
  editing: string | null;
  adding: boolean;
  draft: { name: string; hours: string; price: string };
  certs: string[];
  certDraft: string;
  extras: { name: string; price: number }[];
  extraOpen: boolean;
  extraName: string;
  extraPrice: string;
  onToggle: (id: string) => void;
  onEdit: (id: string | null) => void;
  onPrice: (id: string, price: number) => void;
  onPriceType: (id: string, priceType: ServicePriceType) => void;
  onRemove: (id: string) => void;
  onAdding: (open: boolean) => void;
  onDraft: (draft: { name: string; hours: string; price: string }) => void;
  onCreate: () => void;
  onCertDraft: (value: string) => void;
  onAddCert: () => void;
  onRemoveCert: (name: string) => void;
  onExtraOpen: (open: boolean) => void;
  onExtraName: (value: string) => void;
  onExtraPrice: (value: string) => void;
  onAddExtra: () => void;
  onRemoveExtra: (name: string) => void;
}) {
  return (
    <div className="space-y-4">
      <div>
        <Label icon={Layers}>Dina tjänster *</Label>
        <p className="mb-2 text-[1rem] text-muted">Skriv de tjänster du erbjuder. Högst tio.</p>
        <div className="space-y-2">
          {props.offers.map((offer) => (
            <div key={offer.id} className="rounded-2xl border border-line bg-soft px-3 py-2">
              <div className="flex items-center gap-2">
                <button type="button" aria-label={offer.on ? "Avmarkera" : "Markera"} onClick={() => props.onToggle(offer.id)} className={cn("grid size-6 shrink-0 place-items-center rounded-md", offer.on ? "bg-bronze text-white" : "border border-line")}>
                  {offer.on ? <Check className="size-3.5" /> : null}
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{offer.name}</p>
                  <p className="truncate text-[0.8125rem] text-muted">{offer.hours}</p>
                </div>
                {props.editing === offer.id ? (
                  <label className="flex shrink-0 items-center gap-1">
                    <input
                      autoFocus
                      inputMode="numeric"
                      defaultValue={offer.price}
                      aria-label={`Pris ${offer.name}`}
                      onBlur={(event) => {
                        const price = Number(event.target.value);
                        if (price > 0) props.onPrice(offer.id, price);
                        props.onEdit(null);
                      }}
                      className="w-16 rounded-full border px-2 py-1 text-right text-[1rem]"
                    />
                    <span className="text-[0.8125rem] font-semibold whitespace-nowrap">{servicePriceUnit(offer.priceType)}</span>
                  </label>
                ) : (
                  <span className="flex shrink-0 items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-[1rem] whitespace-nowrap">
                    {formatServiceOfferPrice(offer.price, offer.priceType)}
                    <button type="button" aria-label="Ändra pris" onClick={() => props.onEdit(offer.id)}><Pencil className="size-3.5" /></button>
                  </span>
                )}
                <button type="button" aria-label="Ta bort tjänst" onClick={() => props.onRemove(offer.id)} className="shrink-0 text-muted">···</button>
              </div>
              <div className="mt-2 pl-8">
                <PriceModelToggle name={offer.name} value={offer.priceType} onChange={(priceType) => props.onPriceType(offer.id, priceType)} />
              </div>
            </div>
          ))}
        </div>
        {props.adding ? (
          <div className="mt-2 space-y-2">
            <input value={props.draft.name} onChange={(event) => props.onDraft({ ...props.draft, name: event.target.value })} placeholder="Tjänstens namn" className="w-full rounded-2xl border border-line px-3 py-2 text-[1rem] outline-none" />
            <input value={props.draft.hours} onChange={(event) => props.onDraft({ ...props.draft, hours: event.target.value })} placeholder="T.ex. 2 – 4 timmar" className="w-full rounded-2xl border border-line px-3 py-2 text-[1rem] outline-none" />
            <input value={props.draft.price} inputMode="numeric" onChange={(event) => props.onDraft({ ...props.draft, price: event.target.value })} placeholder="Pris i kr" className="w-full rounded-2xl border border-line px-3 py-2 text-[1rem] outline-none" />
            <button type="button" onClick={props.onCreate} className="rounded-full bg-brown px-4 py-2 text-[1rem] text-white">Spara tjänst</button>
          </div>
        ) : props.offers.length >= 10 ? (
          <p className="mt-3 text-[1rem] text-muted">Du har lagt till tio tjänster.</p>
        ) : (
          <button type="button" onClick={() => props.onAdding(true)} className="mt-3 w-full rounded-full border border-line py-3 text-[1rem] font-semibold">+ Lägg till tjänst</button>
        )}
      </div>
      <div>
        <Label icon={Shield}>Dina kvalifikationer</Label>
        <p className="mb-2 text-[1rem] text-muted">Skriv en kvalifikation och tryck på spara.</p>
        <div className="flex flex-wrap gap-2">
          {props.certs.map((cert) => (
            <button key={cert} type="button" onClick={() => props.onRemoveCert(cert)} className="rounded-full border border-line bg-white px-3 py-1.5 text-[1rem]">
              {cert} ×
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <input value={props.certDraft} onChange={(event) => props.onCertDraft(event.target.value)} placeholder="Kvalifikation" className="min-w-0 flex-1 rounded-full border border-line px-3 py-2 text-[1rem] outline-none" />
          <button type="button" onClick={props.onAddCert} className="rounded-full bg-brown px-3 text-[1rem] text-white">Spara</button>
        </div>
      </div>
      <div>
        <Label icon={Star}>Extra tillval (valfritt)</Label>
        <p className="mb-2 text-[1rem] text-muted">Erbjud tilläggstjänster som kunden kan boka.</p>
        <div className="flex flex-wrap gap-2">
          {props.extras.map((extra) => (
            <button key={extra.name} type="button" onClick={() => props.onRemoveExtra(extra.name)} className="rounded-full border border-line bg-white px-3 py-1.5 text-[1rem]">
              {extra.name} + {kr(extra.price)} ×
            </button>
          ))}
          {props.extraOpen ? (
            <div className="flex w-full gap-2">
              <input value={props.extraName} onChange={(event) => props.onExtraName(event.target.value)} placeholder="Tillval" className="min-w-0 flex-1 rounded-full border px-3 py-2 text-[1rem] outline-none" />
              <input value={props.extraPrice} inputMode="numeric" onChange={(event) => props.onExtraPrice(event.target.value)} placeholder="kr" className="w-20 rounded-full border px-3 py-2 text-[1rem] outline-none" />
              <button type="button" onClick={props.onAddExtra} className="rounded-full bg-brown px-3 text-[1rem] text-white">OK</button>
            </div>
          ) : (
            <button type="button" onClick={() => props.onExtraOpen(true)} className="rounded-full border border-line px-3 py-1.5 text-[1rem]">+ Lägg till tillval</button>
          )}
        </div>
      </div>
    </div>
  );
}

function StepArea(props: {
  place: string;
  km: number;
  gpsOn: boolean;
  gpsLabel: string;
  gpsBusy: boolean;
  days: number[];
  from: string;
  to: string;
  offs: string[];
  offOpen: boolean;
  offDate: string;
  notice: string;
  onUseGps: () => void;
  onPlace: (value: string) => void;
  onKm: (km: number) => void;
  onDay: (index: number) => void;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
  onOffOpen: (open: boolean) => void;
  onOffDate: (value: string) => void;
  onAddOff: () => void;
  onNotice: (value: string) => void;
}) {
  const showToast = useVelio((state) => state.showToast);
  const [pinOpen, setPinOpen] = useState(false);
  const [pinDraft, setPinDraft] = useState("");
  return (
    <div className="space-y-5">
      <div>
        <Label icon={MapPin}>Önskad plats *</Label>
        <p className="mb-2 text-[1rem] text-muted">Utgår från var du är. Använd platstjänster för fler jobbalternativ, eller sätt en pin på önskad plats.</p>
        {props.place ? <p className="mb-2 rounded-2xl bg-sand px-3 py-2 text-[1rem] font-semibold">{props.place}</p> : null}
        <button type="button" onClick={props.onUseGps} className="w-full rounded-full border border-line bg-white py-2.5 text-[1rem] font-semibold">
          {props.gpsBusy ? "Hämtar plats…" : props.gpsOn && props.gpsLabel ? "Uppdatera min plats" : "Använd platstjänster för fler jobbalternativ"}
        </button>
        {pinOpen ? (
          <div className="mt-2 flex gap-2">
            <input value={pinDraft} onChange={(event) => setPinDraft(event.target.value)} placeholder="Önskad plats" className="min-w-0 flex-1 rounded-full border border-line px-3 py-2 text-[1rem] outline-none" />
            <button
              type="button"
              onClick={() => {
                if (pinDraft.trim().length < 2) return showToast("Skriv en önskad plats");
                props.onPlace(pinDraft);
                setPinDraft("");
                setPinOpen(false);
              }}
              className="rounded-full bg-brown px-3 text-[1rem] text-white"
            >
              Spara
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setPinOpen(true)} className="mt-2 rounded-full border border-line px-3 py-1.5 text-[1rem]">
            Sätt en pin på önskad plats
          </button>
        )}
        <div className="mt-4">
          <div className="mb-1 flex items-center justify-between text-[1rem] font-semibold">
            <span>Radie</span>
            <span className="rounded-full border border-line px-3 py-1 font-medium">{props.km} km</span>
          </div>
          <input type="range" min={1} max={50} value={props.km} onChange={(event) => props.onKm(Number(event.target.value))} className="w-full accent-[#8a6a3d]" />
          <p className="mt-1 text-[0.8125rem] text-muted">Uppdrag inom {props.km} km från önskad plats.</p>
        </div>
      </div>
      <div>
        <Label icon={Calendar}>Tillgänglighet *</Label>
        <p className="mb-2 text-[1rem] text-muted">När kan kunder boka dig?</p>
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[1rem]">Välj arbetsdagar</span>
          {dayNames.map((name, index) => (
            <button key={name} type="button" onClick={() => props.onDay(index)} className={cn("rounded-full px-2.5 py-1 text-[0.8125rem]", props.days.includes(index) ? "bg-bronze text-white" : "border border-line bg-white")}>
              {name}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-[1rem]">
          <Clock className="size-4" />
          <span className="mr-auto">Arbetstider</span>
          <Hour value={props.from} onChange={props.onFrom} />
          <span>–</span>
          <Hour value={props.to} onChange={props.onTo} />
        </div>
      </div>
      <div>
        <Label icon={Calendar}>Undantag</Label>
        <p className="mb-2 text-[1rem] text-muted">Lägg till datum då du inte är tillgänglig (t.ex. semester).</p>
        <div className="mb-2 flex flex-wrap gap-2">
          {props.offs.map((day) => (
            <span key={day} className="rounded-full bg-sand px-3 py-1 text-[1rem]">{day}</span>
          ))}
        </div>
        {props.offOpen ? (
          <div className="flex gap-2">
            <input type="date" value={props.offDate} onChange={(event) => props.onOffDate(event.target.value)} className="flex-1 rounded-full border px-3 py-2 text-[1rem]" />
            <button type="button" onClick={props.onAddOff} className="rounded-full bg-brown px-4 text-[1rem] text-white">Lägg till</button>
          </div>
        ) : (
          <button type="button" onClick={() => props.onOffOpen(true)} className="w-full rounded-full border border-line py-3 text-[1rem]">+ Lägg till otillgängligt datum</button>
        )}
      </div>
      <div>
        <Label icon={Zap}>Bokningsregler</Label>
        <p className="mb-2 text-[1rem] text-muted">Anpassa hur och när du kan bokas.</p>
        <Rule label="Bokningsfrist" value={props.notice} options={["Snarast", "Minst 2 timmar i förväg", "Minst 12 timmar i förväg", "Minst 24 timmar i förväg", "Minst 48 timmar i förväg"]} onChange={props.onNotice} />
      </div>
    </div>
  );
}

function Hour({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <span className="relative">
      <select value={value} onChange={(event) => onChange(event.target.value)} className="appearance-none rounded-full border border-line bg-white py-1.5 pr-7 pl-3 text-[1rem]">
        {hours.map((hour) => (
          <option key={hour}>{hour}</option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute top-2 right-2 size-3.5 text-muted" />
    </span>
  );
}

function Rule({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <div className="mt-2 flex items-center justify-between gap-2 rounded-full border border-line bg-white px-3 py-2 text-[1rem]">
      <span>{label}</span>
      <span className="relative">
        <select value={value} onChange={(event) => onChange(event.target.value)} className="max-w-[11rem] appearance-none bg-transparent pr-5 text-right">
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute top-1 right-0 size-3.5 text-muted" />
      </span>
    </div>
  );
}

function StepPay(props: {
  minSum: string;
  onMinSum: (value: string) => void;
  payout: boolean;
  terms: boolean;
  companyName: string;
  companyForm: CompanyFormId | "";
  orgNumber: string;
  fTax: "yes" | "no" | "unsure";
  onCompanyName: (value: string) => void;
  onCompanyForm: (value: CompanyFormId | "") => void;
  onOrgNumber: (value: string) => void;
  onFTax: (value: "yes" | "no" | "unsure") => void;
  onPayout: (on: boolean) => void;
  onTerms: (on: boolean) => void;
  onBank: () => void;
  onVerify: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-white p-3">
        <Label icon={Wallet}>Minsta summa *</Label>
        <p className="mb-2 text-[1rem] text-muted">Skriv det lägsta beloppet du tar betalt för ett uppdrag, i hela kronor. Till exempel 500.</p>
        <label className="flex items-center gap-2 rounded-2xl border border-line px-4">
          <input
            inputMode="numeric"
            value={props.minSum}
            onChange={(event) => props.onMinSum(event.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="500"
            aria-label="Minsta summa i kronor"
            className="h-12 min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none"
          />
          <span className="text-[1rem] font-semibold text-muted">kr</span>
        </label>
      </div>
      <p className="flex gap-2 rounded-2xl bg-sand px-3 py-3 text-[1rem]">
        <Info className="mt-0.5 size-4 shrink-0" />
        Det slutliga priset bestäms i samråd med kunden innan arbetet bekräftas. Kunden betalar när jobbet är klart.
      </p>
      <div className="rounded-2xl border border-line bg-paper p-3">
        <Label icon={Landmark}>Företag</Label>
        <p className="mb-2 text-[1rem] text-muted">Aktiebolag, enskild firma eller annan bolagsform. Enskild firma använder personnummer som organisationsnummer. Bolagsverket behöver inte ha en träff.</p>
        <label className="mb-2 block">
          <span className="mb-1 block text-[1rem] font-medium">Bolagsform</span>
          <select
            value={props.companyForm}
            aria-label="Bolagsform"
            onChange={(event) => {
              const value = event.target.value;
              if (value === "" || isCompanyFormId(value)) props.onCompanyForm(value);
            }}
            className="h-11 w-full rounded-full border border-line bg-paper px-4 text-[1rem] outline-none"
          >
            <option value="">Välj bolagsform</option>
            {COMPANY_FORMS.map((form) => (
              <option key={form.id} value={form.id}>{form.label}</option>
            ))}
          </select>
        </label>
        <input value={props.companyName} onChange={(event) => props.onCompanyName(event.target.value)} placeholder={props.companyForm === "enskild_firma" ? "Ditt namn eller firmanamn" : "Företagsnamn"} className="h-11 w-full rounded-full border border-line px-4 text-[1rem] outline-none" />
        <input value={props.orgNumber} onChange={(event) => props.onOrgNumber(event.target.value)} placeholder={props.companyForm === "enskild_firma" ? "Personnummer ÅÅMMDD-XXXX" : "Organisationsnummer"} inputMode="numeric" aria-label={props.companyForm === "enskild_firma" ? "Personnummer som organisationsnummer" : "Organisationsnummer"} className="mt-2 h-11 w-full rounded-full border border-line px-4 text-[1rem] outline-none" />
        <p className="mt-3 text-[1rem] font-medium">F-skatt</p>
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
              onClick={() => props.onFTax(value)}
              className={cn("h-10 rounded-full text-[1rem] font-semibold", props.fTax === value ? "bg-brown text-paper" : "border border-line bg-paper")}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[0.8125rem] leading-snug text-muted">F-skatt behövs för att fakturera som företag i Sverige. VELIO sparar ditt svar men kontrollerar det inte mot Skatteverket.</p>
        <button type="button" onClick={props.onVerify} className="mt-3 h-11 w-full rounded-full border border-line text-[1rem] font-semibold">
          Gör ID-kontrollen
        </button>
        <p className="mt-2 text-[0.8125rem] leading-snug text-muted">Profilen publiceras som verifierad först när ID-handling med selfie har slutförts. Utan det förblir statusen inte verifierad.</p>
      </div>
      <div>
        <Label icon={Landmark}>Utbetalning</Label>
        <p className="mb-2 text-[1rem] text-muted">Välj hur du vill få dina pengar från ditt Velio-konto.</p>
        <button type="button" onClick={() => props.onPayout(!props.payout)} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-soft px-3 py-3 text-left">
          <Wallet className="size-5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Automatisk utbetalning</span>
            <span className="block text-[0.8125rem] text-muted">Du tar själv ut pengarna under Saldo när du vill.</span>
          </span>
          <span className={cn("relative h-6 w-11 shrink-0 rounded-full", props.payout ? "bg-bronze" : "bg-line")}>
            <span className={cn("absolute top-0.5 size-5 rounded-full bg-white", props.payout ? "right-0.5" : "left-0.5")} />
          </span>
        </button>
        <button type="button" onClick={props.onBank} className="mt-2 flex w-full items-center gap-3 rounded-2xl border border-line bg-white px-3 py-3 text-left">
          <Landmark className="size-5" />
          <span className="flex-1">
            <span className="block font-semibold">Bankkonto för utbetalning</span>
            <span className="text-[1rem] text-muted">Inget konto kopplat</span>
          </span>
          <ChevronRight className="size-4 text-muted" />
        </button>
      </div>
      <div>
        <Label icon={Shield}>Avtal & villkor</Label>
        <button type="button" onClick={() => props.onTerms(!props.terms)} className="flex items-start gap-2 text-left text-[1rem]">
          <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-md", props.terms ? "bg-bronze text-white" : "border border-line")}>
            {props.terms ? <Check className="size-3.5" /> : null}
          </span>
          Jag godkänner Velios villkor för utförare och intygar att informationen är korrekt.
        </button>
      </div>
    </div>
  );
}
