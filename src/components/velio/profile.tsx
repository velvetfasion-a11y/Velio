import { InviteNeighbours } from "@/components/velio/invite-neighbours";
import { openBecomeHelper, openHelperFirstStep } from "@/lib/velio/helper-entry";
import { JobPhotos } from "@/components/velio/job-photos";
import { notificationJobAccess } from "@/lib/velio/notification-access";
import { openNotification, useNotificationNav } from "@/lib/velio/notification-nav";
import { Sparkles } from "lucide-react";
import { GoldBadge } from "@/components/velio/ui";
import { FSkattBadge } from "@/components/velio/fskatt";
import { RefreshMission } from "@/components/velio/refresh-mission";
import { createPortal } from "react-dom";
import { GoldUpgradeSheet } from "@/components/velio/gold-upgrade-sheet";
import { isGoldActive } from "@/lib/velio/activity";
import { useHelperNotificationCount, useHelperNotificationCounts } from "@/components/velio/helper-notification-count";
import { useProfileContacts } from "@/components/velio/profile-contacts-hook";
import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { openJobAlertSettings } from "@/lib/velio/job-alert-prefs";
import { HelperAvatar } from "@/components/velio/helper-avatar";
import {
  Calendar,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Crown,
  Heart,
  Headphones,
  HelpCircle,
  Layers,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  Navigation,
  Phone,
  Shield,
  ShieldCheck,
  ShieldAlert,
  TrendingUp,
  User,
  Wallet,
} from "lucide-react";
import { shownName } from "@/lib/velio/person-name";
import { contactEmail, isDiscoverable, isSignInEmail, providerTradeNames, publicDisplayName, serviceById } from "@/lib/velio/data";
import { isOwnProvider } from "@/lib/velio/helper-avatar-privacy";
import { HistoryCard } from "@/components/velio/history";
import { GivenNameChoice } from "@/components/velio/given-name-choice";
import { VerifyIdScreen } from "@/components/velio/verify-id";
import { GetPaidCard } from "@/components/velio/get-paid";
import { openSupportChat, openSupportSheet, SupportBadge, SupportEntryRow } from "@/components/velio/support-sheet";
import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { ProblemContact } from "@/components/velio/problem-contact";
import { LegalDoc } from "@/components/velio/legal-sheet";
import { ownBusiness, useVelio, type Booking, type SavedAddress } from "@/lib/velio/store";
import { formatListingFromPrice, jobPriceDetail, overBudget, priceOrQuote } from "@/lib/velio/price";
import { cn } from "@/lib/cn";
import { badgeFor } from "@/lib/velio/category-badge";
import { liveIdentityLabel } from "@/lib/velio/identity-label";
import { Btn, ProfilePhoto, RatingOrNew, ScreenHeader, SecurePayNote, SellerBadge } from "@/components/velio/ui";
import { RateJobButton } from "@/components/velio/rating-prompt";
import { asset } from "@/lib/velio/asset";
import { locationErrorSv, locationFailure, resolveCurrentLocation, type AddressHit, type LocationFailure } from "@/lib/velio/geo";
import { LocationProblem } from "@/components/velio/location-status";
import { AddressSearch } from "@/components/velio/address-search";
import { RecentAddressList } from "@/components/velio/recent-addresses";
import { JobEditSheet } from "@/components/velio/job-edit-sheet";
import { ProfileVisibilityChoice } from "@/components/velio/profile-visibility";
import { SUPPORT_EMAIL } from "@/lib/velio/legal-entity";
import { useOfferPayoutReadiness } from "@/lib/velio/payout-ready";
import { PayoutSetupNotice } from "@/components/velio/payout-setup-notice";
import {
  SWEDISH_MOBILE_ERROR,
  firstMissing,
  isSwedishMobile,
  peekProfileIntent,
  setProfileIntent,
  takeProfileIntent,
  type ProfileCheck,
  type ProfileItemKey,
} from "@/lib/velio/profile-complete";

const faqs: { q: string; a: string; settings?: boolean }[] = [
  {
    q: "Hur raderar jag mitt konto?",
    a: "Inställningar → Radera konto. Skriv RADERA och bekräfta.",
    settings: true,
  },
  {
    q: "Hur tar jag bort VELIO Business?",
    a: "Inställningar → Radera VELIO Business. Ditt kundkonto finns kvar.",
    settings: true,
  },
    {
      q: "Hur ändrar jag namn eller e-post?",
      a: "Inställningar. Ändra och tryck Spara.",
      settings: true,
    },
    {
      q: "Var finns favoriter och adresser?",
      a: "Profil → Favoriter eller Adresser. Tryck på hjärtat för att spara en hjälpare.",
    },
    {
      q: "Hur sätter jag på notifikationer?",
      a: "Inställningar → Notifikationer → Sätt på.",
      settings: true,
    },
    {
      q: "Hur delar jag min plats?",
    a: "Tryck Dela plats högst upp, eller slå på Plats i Inställningar.",
  },
  {
    q: "Hur hittar jag uppdrag?",
    a: "Publicera din hjälparprofil och öppna arbetsläget.",
  },
  {
    q: "Kan jag avboka?",
    a: "Öppna uppdraget och välj Avbryt. Gör det i god tid.",
  },
  {
    q: "Hur betalar jag?",
    a: "Apple Pay, kort (sparat kort) och Klarna — alltid säkert i VELIO, när ni är överens om priset.",
  },
  {
    q: "Så funkar betalningen",
    a: "Beloppet syns i ditt saldo när kunden betalar. Av säkerhetsskäl kan det tas ut efter 30 minuter.",
  },
  {
    q: "Hur fungerar RUT-avdrag?",
    a: "Ofta, för hushållsnära tjänster. Fråga hjälparen.",
  },
];

function LiveProfileContacts(props: Omit<Parameters<typeof ProfileCompleteness>[0], "phone" | "email" | "loading" | "failed" | "onRetry">) {
  const contacts = useProfileContacts();
  return <ProfileCompleteness {...props} phone={contacts.phone} email={contacts.email} loading={contacts.loading} failed={contacts.failed} onRetry={contacts.retry} />;
}

function ProfileCompleteness({
  name,
  avatar,
  phone,
  email,
  verified,
  pending,
  loading = false,
  failed = false,
  onRetry,
  onVerify,
  onPick,
}: {
  name: string;
  avatar: boolean;
  phone: boolean;
  email: boolean;
  verified: boolean;
  pending: boolean;
  loading?: boolean;
  failed?: boolean;
  onRetry?: () => void;
  onVerify: () => void;
  onPick: (key: ProfileItemKey) => void;
}) {
  if (loading || failed) {
    return (
      <section aria-busy={loading} className="mt-3 rounded-2xl border border-[#ECEEF1] bg-white px-4 py-3">
        <p className="font-semibold">{loading ? "Hämtar dina uppgifter…" : "Kunde inte hämta dina uppgifter"}</p>
        {failed ? (
          <button type="button" onClick={onRetry} className="mt-2 min-h-11 text-[0.875rem] font-semibold text-[#111111] underline underline-offset-2">
            Försök igen
          </button>
        ) : (
          <div className="mt-3 h-1.5 rounded-full bg-line" aria-hidden="true" />
        )}
      </section>
    );
  }
  const checks: ProfileCheck[] = [
    { key: "name", label: "Namn", ok: Boolean(name) },
    { key: "avatar", label: "Profilbild", ok: avatar },
    { key: "phone", label: "Telefon", ok: phone },
    { key: "email", label: "E-post", ok: email },
    { key: "identity", label: "Identitet", ok: verified, note: pending && !verified ? "Granskas" : undefined },
  ];
  const done = checks.filter((item) => item.ok).length;
  const pct = Math.round((done / checks.length) * 100);
  const complete = done === checks.length;
  const next = firstMissing(checks);
  const openNext = () => {
    if (next) onPick(next);
  };
  return (
    <section
      style={{ ["--stagger" as string]: 2 }}
      onClick={complete ? undefined : openNext}
      className={cn("velio-card-in mt-3 rounded-2xl border border-[#ECEEF1] bg-white px-4 py-3", complete ? "" : "cursor-pointer")}
    >
      <div className="flex items-center justify-between gap-3">
        {complete ? (
          <p className="font-semibold">Profilen är klar</p>
        ) : (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              openNext();
            }}
            className="flex min-w-0 items-center gap-1 text-left font-semibold"
            aria-label={`Profilen är ${pct}% klar. Fyll i det som saknas.`}
          >
            Profilen är {pct}% klar
            <ChevronRight className="size-4 shrink-0 text-[#111111]" aria-hidden="true" />
          </button>
        )}
        <span className={verified ? "rounded-full bg-ok-soft px-2 py-0.5 text-[0.8125rem] font-semibold text-ok" : "rounded-full bg-soft px-2 py-0.5 text-[0.8125rem] font-semibold text-[#4B5563]"}>
          {verified ? "Verifierad" : pending ? "Granskas" : "Inte verifierad"}
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <div className="velio-progress h-full rounded-full bg-[#111111]" style={{ width: `${pct}%` }} />
      </div>
      {complete ? (
        <p className="mt-2 text-[0.8125rem] text-ok">Alla uppgifter är ifyllda.</p>
      ) : (
        <ul className="mt-1.5 text-[0.8125rem]">
          {checks.map((item) =>
            item.ok ? (
              <li key={item.key} className="flex min-h-8 items-center justify-between">
                <span>{item.label}</span>
                <span className="text-ok">Klar</span>
              </li>
            ) : (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onPick(item.key);
                  }}
                  aria-label={`${item.label}: ${item.note ?? "saknas"}. ${item.key === "identity" ? "Öppna ID-kontrollen" : "Lägg till"}`}
                  className="velio-tap -mx-2 flex min-h-9 w-[calc(100%+1rem)] items-center justify-between rounded-lg px-2 text-left active:bg-[#F3F4F6]"
                >
                  <span>{item.label}</span>
                  <span className="flex items-center gap-0.5 font-semibold text-[#111111]">
                    {item.note ?? "Lägg till"}
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </span>
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {verified ? null : (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onVerify();
          }}
          className="mt-3 h-11 w-full rounded-full bg-[#111111] text-[1rem] font-bold text-white"
        >
          {pending ? "Visa ID-kontrollen" : "Gör ID-kontrollen"}
        </button>
      )}
    </section>
  );
}

export function BookingRows({ items, onOpen }: { items: Booking[]; onOpen: (id: string) => void }) {
  const rebook = useVelio((state) => state.rebook);
  if (!items.length) return <p className="text-[1rem] text-muted">Inga bokningar ännu.</p>;
  return (
    <div className="space-y-3">
      {items.map((booking) => (
        <HistoryCard key={booking.id} booking={booking} onOpen={() => onOpen(booking.id)} onRebook={() => rebook(booking.id)} />
      ))}
    </div>
  );
}

function AddressScreen({
  addresses,
  activeId,
  onAdd,
  onUpdate,
  onRemove,
  onPrimary,
  onSelect,
}: {
  addresses: SavedAddress[];
  activeId: string | null;
  onAdd: (input: { label: string; line: string; lat?: number; lng?: number }) => boolean;
  onUpdate: (id: string, input: { label: string; line: string; lat?: number; lng?: number }) => boolean;
  onRemove: (id: string) => void;
  onPrimary: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  const [label, setLabel] = useState("Hem");
  const [picked, setPicked] = useState<AddressHit | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState("");
  const [locateFailure, setLocateFailure] = useState<LocationFailure | null>(null);
  const showToast = useVelio((state) => state.showToast);
  const locationOn = useVelio((state) => state.locationOn);
  const userLocation = useVelio((state) => state.userLocation);
  const names = ["Hem", "Jobb", "Annan"];
  const useCurrentLocation = () => {
    setLocating(true);
    setLocateError("");
    setLocateFailure(null);
    void resolveCurrentLocation()
      .then((place) => setPicked({ id: "gps", label: place.label, detail: "Din plats just nu", lat: place.lat, lng: place.lng }))
      .catch((error: unknown) => {
        setLocateError(locationErrorSv(error));
        setLocateFailure(locationFailure(error));
      })
      .finally(() => setLocating(false));
  };
  const save = () => {
    if (!picked) {
      showToast("Välj en adress i listan, eller använd din plats");
      return;
    }
    const input = { label, line: picked.label, lat: picked.lat, lng: picked.lng };
    const ok = editing ? onUpdate(editing, input) : onAdd(input);
    if (!ok) return;
    setPicked(null);
    setEditing(null);
    setLabel("Hem");
  };
  return (
    <div className="px-4 pt-4 pb-6">
      <ScreenHeader title="Adresser" />
      <div className="rounded-[1.3rem] border border-line bg-paper/80 p-4 backdrop-blur-xl">
        <button
          type="button"
          disabled={locating}
          onClick={useCurrentLocation}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-line bg-paper text-[1rem] font-semibold disabled:opacity-60"
        >
          {locating ? <Loader2 className="size-4 animate-spin" /> : <Navigation className="size-4" />}
          {locating ? "Hämtar din plats…" : "Använd min nuvarande plats"}
        </button>
        {locateError ? <LocationProblem failure={locateFailure} message={locateError} busy={locating} onRetry={useCurrentLocation} /> : null}
        <div className="mt-3">
          <AddressSearch hideLocate placeholder="Ange en annan adress" picked={picked} onPick={setPicked} onClear={() => setPicked(null)} />
        </div>
        {picked || editing ? (
          <>
            <div className="mt-3 flex gap-2" role="group" aria-label="Namn på adressen">
              {names.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={label === name}
                  onClick={() => setLabel(name)}
                  className={cn("h-9 rounded-full px-3 text-[1rem] font-semibold", label === name ? "bg-brown text-paper" : "border border-line")}
                >
                  {name}
                </button>
              ))}
            </div>
            <button type="button" onClick={save} className="mt-3 h-11 w-full rounded-full bg-brown px-5 text-[1rem] font-semibold text-white">
              {editing ? "Spara ändring" : "Spara adress"}
            </button>
          </>
        ) : null}
      </div>
      {addresses.length ? (
        <div className="mt-4 space-y-3">
          {addresses.map((item) => (
            <article key={item.id} className="rounded-[1.3rem] border border-line bg-paper/80 p-4 backdrop-blur-xl">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{item.label}</p>
                  <p className="mt-1 text-[1rem] text-muted">{item.line}</p>
                </div>
                <span className="flex shrink-0 gap-1">
                  {item.id === activeId ? <span className="rounded-full bg-brown px-2 py-0.5 text-[0.8125rem] text-paper">Aktiv</span> : null}
                  {item.primary ? <span className="rounded-full bg-ok-soft px-2 py-0.5 text-[0.8125rem] text-ok">Standard</span> : null}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {item.id === activeId ? null : (
                  <button type="button" onClick={() => onSelect(item.id)} className="h-9 rounded-full bg-brown px-3 text-[1rem] font-semibold text-paper">
                    Använd
                  </button>
                )}
                {item.primary ? null : (
                  <button type="button" onClick={() => onPrimary(item.id)} className="h-9 rounded-full border border-line px-3 text-[1rem] font-semibold">
                    Gör till standard
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditing(item.id);
                    setLabel(item.label);
                    setPicked({ id: item.id, label: item.line, detail: item.label, lat: item.lat, lng: item.lng });
                  }}
                  className="h-9 rounded-full border border-line px-3 text-[1rem] font-semibold"
                >
                  Redigera
                </button>
                <button type="button" onClick={() => onRemove(item.id)} className="h-9 rounded-full border border-line px-3 text-[1rem] font-semibold">
                  Ta bort
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p className="mt-4 text-[1rem] text-muted">Ingen adress sparad ännu.</p>
      )}
      <RecentAddressList activeLine={activeId ? null : locationOn ? userLocation?.label : null} />
    </div>
  );
}

function HelperNotificationBadge() {
  const helperNotifCount = useHelperNotificationCount();
  if (helperNotifCount <= 0) return null;
  return (
    <span
      aria-label={`${helperNotifCount} ${helperNotifCount === 1 ? "ny notis" : "nya notiser"}`}
      className="pointer-events-none absolute -top-1.5 -right-1.5 z-20 grid h-5 min-w-5 place-items-center rounded-full bg-[#0052FF] px-1 text-[0.75rem] leading-none font-bold text-white tabular-nums"
    >
      {helperNotifCount > 9 ? "9+" : helperNotifCount}
    </span>
  );
}

export function ProfileScreens() {
  const screen = useVelio((state) => state.screen);
  const go = useVelio((state) => state.go);
  const loggedIn = useVelio((state) => state.loggedIn);
  const logout = useVelio((state) => state.logout);
  const profile = useVelio((state) => state.profile);
  const saveProfile = useVelio((state) => state.saveProfile);
  const bookings = useVelio((state) => state.bookings);
  const posted = useVelio((state) => state.posted);
  const jobOffers = useVelio((state) => state.jobOffers);
  const openCheckout = useVelio((state) => state.openCheckout);
  const markJobDone = useVelio((state) => state.markJobDone);
  const declineOffer = useVelio((state) => state.declineOffer);
  const removePosted = useVelio((state) => state.removePosted);
  const setProfileVisibility = useVelio((state) => state.setProfileVisibility);
  const [openJobId, setOpenJobId] = useState<string | null>(null);
  const notificationTarget = useNotificationNav((state) => state.target);
  const helperCounts = useHelperNotificationCounts();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [reportJobId, setReportJobId] = useState<string | null>(null);
  const [editJobId, setEditJobId] = useState<string | null>(null);
  const [visibilityBusy, setVisibilityBusy] = useState(false);
  const accountId = useVelio((state) => state.accountId);
  // Customer side: offers whose helper cannot receive payouts yet get a calm note and a disabled pay button.
  const payableOfferIds = jobOffers.filter((offer) => offer.status === "pending" && offer.jobOwnerId === accountId).map((offer) => offer.id);
  const payoutReadiness = useOfferPayoutReadiness(payableOfferIds);
  const directory = useVelio((state) => state.directory);
  const favorites = useVelio((state) => state.favorites);
  const addresses = useVelio((state) => state.addresses);
  const openProvider = useVelio((state) => state.openProvider);
  const toggleFavorite = useVelio((state) => state.toggleFavorite);
  const addAddress = useVelio((state) => state.addAddress);
  const updateAddress = useVelio((state) => state.updateAddress);
  const selectAddress = useVelio((state) => state.selectAddress);
  const activeAddressId = useVelio((state) => state.activeAddressId);
  const removeAddress = useVelio((state) => state.removeAddress);
  const makePrimaryAddress = useVelio((state) => state.makePrimaryAddress);
  const openReceipt = useVelio((state) => state.openReceipt);
  const listing = useVelio((state) => state.listing);
  const accountMode = useVelio((state) => state.accountMode);
  const idVerified = useVelio((state) => state.idVerified);
  const idStatus = useVelio((state) => state.idStatus);
  const kycPending = useVelio((state) => state.kycPending);
  const idMethod = useVelio((state) => state.idMethod);
  const setAccountMode = useVelio((state) => state.setAccountMode);
  const notifications = useVelio((state) => state.notifications);
  const setNotifications = useVelio((state) => state.setNotifications);
  const enableNotifications = useVelio((state) => state.enableNotifications);
  const locationOn = useVelio((state) => state.locationOn);
  const userLocation = useVelio((state) => state.userLocation);
  const clearLocation = useVelio((state) => state.clearLocation);
  const removeBusiness = useVelio((state) => state.removeBusiness);
  const deleteAccount = useVelio((state) => state.deleteAccount);
  const showToast = useVelio((state) => state.showToast);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [issue, setIssue] = useState("");
  const [legal, setLegal] = useState<"privacy" | "terms" | null>(null);
  const blockedIds = useVelio((state) => state.blockedIds);
  const identities = useVelio((state) => state.identities);
  const peerNames = useVelio((state) => state.peers);
  const [confirm, setConfirm] = useState<"business" | "account" | null>(null);
  const [deleteWord, setDeleteWord] = useState("");
  const [isAdminUser, setIsAdminUser] = useState(false);
  const targetSeq = notificationTarget?.seq;
  const targetStage = notificationTarget?.stage;
  const targetJobId = notificationTarget?.jobId;
  useEffect(() => {
    if (!targetSeq) return;
    setOpenJobId(targetStage === "owner" && targetJobId ? targetJobId : null);
    setConfirmDeleteId(null);
    setEditJobId(null);
  }, [targetSeq, targetStage, targetJobId]);
  useEffect(() => {
    if (screen !== "settings") return;
    let alive = true;
    const base = paymentsApiBase();
    const user = firebaseAuth().currentUser;
    if (!base || !user) { setIsAdminUser(false); return; }
    void user.getIdToken().then((token) => fetch(base + "/api/admin/alerts?status=open", { headers: { Authorization: "Bearer " + token } }))
      .then((res) => { if (alive) setIsAdminUser(res.ok); })
      .catch(() => { if (alive) setIsAdminUser(false); });
    return () => { alive = false; };
  }, [screen]);
  const [noticeAsk, setNoticeAsk] = useState(false);
  const [noticeFailed, setNoticeFailed] = useState(false);
  const [noticeBusy, setNoticeBusy] = useState(false);
  // Field to focus when Inställningar was opened from the profile completeness card.
  const [settingsFocus, setSettingsFocus] = useState<"name" | "phone" | "email" | null>(null);
  const settingsReturn = useRef(false);
  useEffect(() => {
    if (screen === "settings") {
      const fromCard = peekProfileIntent();
      setSettingsFocus(fromCard.field);
      settingsReturn.current = fromCard.returnToProfile;
    } else {
      setSettingsFocus(null);
      settingsReturn.current = false;
      takeProfileIntent();
    }
  }, [screen]);
  useEffect(() => {
    if (screen !== "settings") {
      setConfirm(null);
      setDeleteWord("");
    }
  }, [screen]);

  if (screen === "payments") {
    return (
      <div className="px-5 pt-4">
        <ScreenHeader title="Betalningsmetoder" />
        <div className="mb-4">
          <SecurePayNote />
        </div>
        <p className="mb-3 text-[1rem] leading-snug text-ink">
          Apple Pay, kort (sparat kort) och Klarna — alltid säkert i VELIO.
        </p>
        <div className="mb-4 space-y-2">
          {[
            ["Apple Pay", "Om du har det i telefonen"],
            ["Kort (sparat kort)", "VELIO sparar aldrig kortnumret"],
            ["Klarna", "Om det visas när du betalar"],
          ].map(([label, detail]) => (
            <div key={label} className="rounded-2xl border border-line p-4">
              <div className="text-[1rem] font-semibold">{label}</div>
              <div className="text-[1rem] text-[#4A4038]">{detail}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (screen === "bookings") {
    return (
      <div className="px-5 pt-4">
        <ScreenHeader title="Bokningshistorik" />
        <BookingRows items={bookings} onOpen={openReceipt} />
      </div>
    );
  }

  if (screen === "favorites") {
    const people = favorites
      .map((id) => directory.find((person) => person.id === id))
      .filter((person): person is NonNullable<typeof person> => Boolean(person))
      .filter((person) => isDiscoverable(person))
      .filter((person) => !isOwnProvider(person, { accountId, loggedIn: true }));
    return (
      <div className="px-4 pt-4">
        <ScreenHeader title="Favoriter" />
        {people.length ? (
          <div className="space-y-3">
            {people.map((person) => (
              <article key={person.id} className={cn("flex items-center gap-3 rounded-[1.3rem] border border-line bg-paper/80 backdrop-blur-xl p-3", isGoldActive(person) && "velio-guldram")}>
                <button type="button" onClick={() => openProvider(person.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <HelperAvatar
                    provider={person}
                    photo={person.photo}
                    className="size-14 shrink-0 rounded-2xl"
                    imgClassName="size-14 shrink-0 rounded-2xl object-cover"
                    fallback={<span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-sand font-serif text-xl">{person.initials}</span>}
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{providerTradeNames(person).join(" · ") || serviceById(person.serviceId)?.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[1rem] text-muted">
                      <span className="truncate">{person.name}</span>
                      {isGoldActive(person) ? <GoldBadge compact /> : null}
                      <FSkattBadge show={person.hasFSkatt} compact />
                    </span>
                    <span className="mt-0.5 block text-[1rem]">{formatListingFromPrice(person.price, person.offers)}</span>
                  </span>
                </button>
                <button type="button" aria-label={`Ta bort ${person.name}`} onClick={() => toggleFavorite(person.id)} className="grid size-10 shrink-0 place-items-center">
                  <Heart className="size-5 fill-ink" />
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="rounded-[1.3rem] border border-line bg-paper/80 backdrop-blur-xl px-4 py-8 text-center">
            <p className="font-semibold">Inga favoriter ännu</p>
            <p className="mt-1 text-[1rem] text-muted">Tryck på hjärtat hos en hjälpare.</p>
            <button type="button" onClick={() => go("home")} className="mt-4 h-11 rounded-full bg-brown px-5 text-[1rem] font-semibold text-white">
              Hitta hjälpare
            </button>
          </div>
        )}
      </div>
    );
  }

  if (screen === "addresses") {
    return (
      <AddressScreen
        addresses={addresses}
        activeId={activeAddressId}
        onAdd={addAddress}
        onUpdate={updateAddress}
        onRemove={removeAddress}
        onPrimary={makePrimaryAddress}
        onSelect={selectAddress}
      />
    );
  }

  if (screen === "posted") {
    const target = notificationTarget && notificationTarget.uid === accountId && notificationTarget.kind === "mission" ? notificationTarget : null;
    const targetJob = target ? posted.find((job) => job.id === target.jobId) : undefined;
    const targetAccess = target && targetJob && accountId ? notificationJobAccess(targetJob, accountId, target.view, blockedIds) : null;
    if (target) {
      if (targetAccess === "assigned" && targetJob) {
        return (
          <div className="px-4 pt-4">
            <ScreenHeader title="Uppdraget" />
            <article data-mission-id={targetJob.id} className="rounded-[1.3rem] border border-line bg-paper p-4">
              <h3 className="font-semibold">{targetJob.title || serviceById(targetJob.serviceId)?.name || "Uppdrag"}</h3>
              <p className="mt-2 whitespace-pre-wrap">{targetJob.text}</p>
              {targetJob.when ? <p className="mt-2 text-muted">{targetJob.when}</p> : null}
              {targetJob.address ? <p className="mt-1 text-muted">{targetJob.address}</p> : null}
              {targetJob.ownerId ? (
                <Btn className="mt-4 w-full" onClick={() => useVelio.getState().openThread(targetJob.ownerId!)}>Meddelanden</Btn>
              ) : null}
            </article>
          </div>
        );
      }
      if (targetAccess !== "owner") {
        const unavailable = target.stage === "unavailable" || targetAccess !== null && targetAccess !== "helper";
        return (
          <div className="px-4 pt-4">
            <ScreenHeader title="Uppdraget" />
            <p className="text-muted" role="status">{unavailable ? "Uppdraget är inte längre tillgängligt." : "Laddar…"}</p>
          </div>
        );
      }
    }
    const mine = posted.filter((job) => (!accountId || job.ownerId === accountId) && (!target || job.id === target.jobId));
    return (
      <div className="px-4 pt-4">
        <ScreenHeader title={target ? "Uppdraget" : "Mina uppdrag"} />
        {mine.length ? (
          <div className="space-y-3">
            {mine.map((job) => {
              const service = serviceById(job.serviceId);
              const open = openJobId === job.id;
              return (
                <article key={job.id} data-mission-id={job.id} className="rounded-[1.3rem] border border-line bg-paper/80 backdrop-blur-xl p-3">
                  <button type="button" onClick={() => { setOpenJobId(open ? null : job.id); setConfirmDeleteId(null); }} className="flex w-full gap-3 text-left">
                  <img src={job.photos?.[0] || service?.imageThumb || asset("/velio/categories/stad-thumb.webp")} alt="" className="size-16 shrink-0 rounded-xl object-cover" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold">{job.title || service?.name}</p>
                      <span className={cn("max-w-[60%] shrink-0 rounded-full px-2 py-0.5 text-right text-[0.8125rem]", job.status === "archived" ? "bg-sand text-muted" : "bg-ok-soft text-ok")}>
                        {job.status === "pending_review" ? "Granskas – publiceras snart" : job.status === "rejected" ? "Avvisat" : job.status === "assigned" ? "Tilldelat" : job.status === "completed" || job.status === "worker_completed" ? "Klart" : job.status === "cancelled" ? "Avbrutet" : job.status === "archived" ? "Arkiverat" : "Publicerad"}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[1rem] text-muted">{job.text}</p>
                    <p className="mt-1 text-[0.8125rem] text-muted">{job.when}</p>
                    <p className="text-[0.8125rem] text-muted">{job.address}</p>
                    <p className="mt-1 text-[1rem] font-semibold">{jobPriceDetail(job)}</p>
                    {job.status && job.status !== "open" ? (
                      <p className="mt-1 text-[0.8125rem] font-semibold text-brown">{job.status === "pending_review" ? "Granskas – publiceras snart. Bara du ser uppdraget under tiden." : job.status === "rejected" ? "Uppdraget har inte publicerats. Vi accepterar inte sexuellt explicit eller olagligt innehåll." : job.status === "assigned" ? "Tilldelat" : job.status === "worker_completed" || job.status === "completed" ? "Klart" : job.status === "cancelled" ? "Avbrutet" : ""}</p>
                    ) : null}
                  </div>
                  </button>
                  {open ? <JobPhotos photos={job.photos} /> : null}
                  <div className="mt-2 pl-[4.75rem]">
                    <RefreshMission job={job} />
                    {open ? (
                      confirmDeleteId === job.id ? (
                        <div className="rounded-2xl bg-sand px-3 py-3">
                          <p className="text-[1rem] leading-snug">Ta bort uppdraget?</p>
                          <div className="mt-3 flex gap-2">
                            <button type="button" onClick={() => setConfirmDeleteId(null)} className="h-9 flex-1 rounded-full border border-line text-[1rem] font-semibold">
                              Avbryt
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void removePosted(job.id).then((ok) => {
                                  if (!ok) return;
                                  setOpenJobId(null);
                                  setConfirmDeleteId(null);
                                });
                              }}
                              className="h-9 flex-1 rounded-full bg-[#111111] text-[1rem] font-semibold text-white"
                            >
                              Ta bort
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          {!job.status || job.status === "open" || job.status === "assigned" ? (
                            <button type="button" onClick={() => setEditJobId(job.id)} className="h-10 flex-1 rounded-full bg-[#111111] px-4 text-[1rem] font-semibold text-white">
                              Redigera
                            </button>
                          ) : null}
                          {job.status === "pending_review" ? (
                            <button type="button" onClick={async () => {
                              const { publishCloudJob, jobPublicationMessage } = await import("@/lib/velio/moderation");
                              const { useVelio } = await import("@/lib/velio/store");
                              useVelio.getState().showToast(jobPublicationMessage(await publishCloudJob(job.id)));
                            }} className="h-10 flex-1 rounded-full border border-line bg-paper px-4 text-[1rem] font-semibold text-ink">
                              Försök publicera igen
                            </button>
                          ) : null}
                          <button type="button" onClick={() => setConfirmDeleteId(job.id)} className="h-10 flex-1 rounded-full border border-line bg-paper px-4 text-[1rem] font-semibold text-ink">
                            Ta bort
                          </button>
                        </div>
                      )
                    ) : null}
                    {/* Paying is the approval: a paid (price-locked) job has no mark-done step. */}
                    {job.status === "assigned" && !job.priceLocked ? (
                      <button type="button" onClick={() => markJobDone(job.id)} className="mt-2 h-9 rounded-full border border-line px-3 text-[1rem] font-semibold">
                        Markera som klart
                      </button>
                    ) : null}
                    {job.status === "completed" || job.status === "worker_completed" ? <RateJobButton jobId={job.id} /> : null}
                    {/* Contact-only: reporting a problem never pauses the worker payout. */}
                    {job.priceLocked && (job.status === "assigned" || job.status === "worker_completed" || job.status === "completed") ? (
                      reportJobId === job.id ? (
                        <div className="mt-2 rounded-2xl bg-sand px-3 py-3">
                          <div className="mb-2 flex items-center justify-between">
                            <p className="text-[0.875rem] font-semibold">Rapportera problem</p>
                            <button type="button" onClick={() => setReportJobId(null)} className="text-[0.8125rem] font-semibold text-muted">
                              Stäng
                            </button>
                          </div>
                          <ProblemContact jobId={job.id} fallbackTargetUid={job.workerId} />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setReportJobId(job.id)}
                          className="mt-2 h-9 rounded-full border border-line px-3 text-[0.9375rem] font-semibold"
                        >
                          Rapportera problem
                        </button>
                      )
                    ) : null}
                    <div className="mt-2 space-y-2">
                      {jobOffers
                        .filter((offer) => offer.jobId === job.id)
                        .map((offer) => (
                          <div key={offer.id} className="rounded-2xl bg-sand px-3 py-2">
                            {(() => {
                              const worker = directory.find((person) => person.id === offer.ownerId);
                              return worker && worker.reviews > 0 && worker.rating > 0 ? (
                                <p className="mb-0.5 flex items-center gap-1.5 text-[1rem] font-semibold">
                                  {shownName(worker)} <RatingOrNew rating={worker.rating} reviews={worker.reviews} />
                                </p>
                              ) : null;
                            })()}
                            <p className="text-[1rem] font-semibold">
                              Offert {priceOrQuote(offer.amount)}
                              <span className="ml-2 font-medium text-muted">
                                {offer.status === "pending" ? "Väntar på svar" : offer.status === "accepted" ? "Godkänd" : offer.status === "declined" ? "Avböjd" : "Tillbakadragen"}
                              </span>
                            </p>
                            {offer.message ? <p className="mt-1 text-[1rem] text-muted">{offer.message}</p> : null}
                            {overBudget(offer.amount, job) ? <p className="mt-1 text-[0.8125rem] text-brown">Över kundens budget</p> : null}
                            {offer.status === "pending" && job.status !== "archived" && offer.jobOwnerId === accountId && offer.ownerId !== accountId ? (
                              <div className="mt-2 flex gap-2">
                                <button type="button" disabled={payoutReadiness[offer.id] === false} onClick={() => openCheckout(offer.id)} className="h-11 rounded-full bg-brown px-4 text-[1rem] font-semibold text-paper disabled:opacity-50">
                                  Godkänn och betala
                                </button>
                                <button type="button" onClick={() => declineOffer(offer.id)} className="h-9 rounded-full border border-line px-3 text-[1rem] font-semibold">
                                  Avböj
                                </button>
                              </div>
                            ) : null}
                            {offer.status === "pending" && offer.jobOwnerId === accountId && payoutReadiness[offer.id] === false ? (
                              <PayoutSetupNotice compact workerId={offer.ownerId} helperName={directory.find((person) => person.id === offer.ownerId)?.name} />
                            ) : null}
                          </div>
                        ))}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="rounded-[1.3rem] border border-line bg-paper/80 backdrop-blur-xl px-4 py-8 text-center">
            <p className="font-semibold">Inga publicerade uppdrag ännu</p>
            <p className="mt-1 text-[1rem] text-muted">När du lägger upp ett uppdrag syns det här.</p>
          </div>
        )}
        {editJobId && mine.some((job) => job.id === editJobId) ? (
          <JobEditSheet job={mine.find((job) => job.id === editJobId)!} onClose={() => setEditJobId(null)} />
        ) : null}
      </div>
    );
  }

  if (screen === "verify-id") {
    return <VerifyIdScreen />;
  }

  if (screen === "business") {
    const own = ownBusiness({ accountId, directory, loggedIn: true });
    const activeListing = listing ?? (own ? { serviceId: own.serviceId, desc: own.about, price: own.price } : null);
    const listed = activeListing ? serviceById(activeListing.serviceId) : null;
    const unverified = !idVerified || Boolean(own?.demo || idMethod === "demo");
    const verifyLabel = unverified ? "Ej verifierad" : liveIdentityLabel(idMethod);
    const points = [
      { icon: ShieldCheck, title: verifyLabel, text: unverified ? "Gör ID-kontrollen innan du publicerar." : "Kunder ser att du är på riktigt.", emoji: "🛡️", bg: "#E3F1E6" },
      { icon: Layers, title: "Få uppdrag direkt", text: "Nya jobb i ditt område landar i appen.", emoji: "⚡", bg: "#FEF9C3" },
      { icon: TrendingUp, title: "Privatperson eller företag", text: "Börja enkelt som privatperson — eller lägg till företag när du vill.", emoji: "📈", bg: "var(--color-ok-soft)" },
    ];
    return (
      <div className={cn("px-4 pt-4 pb-6", loggedIn && isGoldActive(own) && "velio-guldram")}>
        <ScreenHeader title="Hjälparprofil" />
        <section className="velio-card-in relative overflow-hidden rounded-[1.5rem] bg-[#111111] px-5 pt-6 pb-5 text-white">
          <span aria-hidden className="absolute top-4 right-4 flex gap-1.5">
            {["stad", "trad", "flytt", "el"].map((id, index) => (
              <span key={id} style={{ background: badgeFor(id).bg, ["--stagger" as string]: index }} className="velio-float grid size-9 place-items-center rounded-full text-[1.0625rem] ring-2 ring-[#111111]">
                {badgeFor(id).emoji}
              </span>
            ))}
          </span>
          <p className="mt-10 text-[0.8125rem] font-bold tracking-[0.18em] text-white/55">FÖR HJÄLPARE</p>
          <h3 className="mt-1.5 text-[1.85rem] leading-[1.05] font-extrabold tracking-[-0.03em]">Jobba när du vill. Få betalt säkert.</h3>
          <p className="mt-2 max-w-[18rem] text-[1rem] leading-snug text-white/70">Ta uppdrag nära dig.</p>
          <button
            type="button"
            onClick={() => void (activeListing ? openHelperFirstStep({ edit: true }) : openBecomeHelper())}
            className="velio-tap velio-nudge-parent mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white text-[1rem] font-bold text-[#111111]"
          >
            {activeListing ? "Uppdatera profil" : "Kom igång"} <span aria-hidden className="velio-nudge inline-block">→</span>
          </button>
        </section>
        <div className="mt-4 space-y-2.5">
          {points.map((item, index) => (
            <div key={item.title} style={{ ["--stagger" as string]: index + 1 }} className="velio-card-in velio-lift flex items-center gap-3.5 rounded-[1.2rem] border border-[#ECEEF1] bg-white px-4 py-3.5">
              <span className="grid size-11 shrink-0 place-items-center rounded-full text-xl" style={{ background: item.bg }} aria-hidden>
                {item.emoji}
              </span>
              <span className="min-w-0">
                <span className="block text-[1rem] font-bold">{item.title}</span>
                <span className="block text-[0.8125rem] leading-snug text-[#6B7280]">{item.text}</span>
              </span>
            </div>
          ))}
        </div>
        {!own ? (
          <p className="velio-card-in mt-3 flex gap-2 rounded-[1.1rem] bg-[#F3F4F6] px-4 py-3 text-[0.8125rem] leading-relaxed text-[#5B6168]" style={{ ["--stagger" as string]: 4 }}>
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#0052FF]" />
            ID-kontrollen ingår i stegen.
          </p>
        ) : null}
        {activeListing && listed ? (
          <div className="velio-card-in mt-4 rounded-[1.3rem] border border-[#ECEEF1] bg-white p-4" style={{ ["--stagger" as string]: 4 }}>
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.8125rem] font-bold", own?.profileVisibility === "private" ? "bg-[#F3F4F6] text-[#374151]" : "bg-ok-soft text-ok")}>
                <span className={cn("velio-live size-1.5", own?.profileVisibility === "private" ? "text-[#6B7280]" : "text-ok")} />
                {own?.profileVisibility === "private" ? "PRIVAT" : "PUBLICERAD"}
              </span>
              {own ? <SellerBadge sellerKind={own.sellerKind} /> : null}
            </div>
            <p className="mt-2 text-[1.0625rem] font-bold">{own?.name || listed.name}</p>
            <p className="mt-0.5 text-[1rem] text-muted">
              {Number(activeListing.price) > 0 || (own?.offers ?? listing?.offers ?? []).length ? formatListingFromPrice(activeListing.price, own?.offers ?? listing?.offers) : "Pris enligt offert"} · {own?.profileVisibility === "private" ? "dold från sök och kartan" : "syns på hemsidan"}
            </p>
            {own ? (
              <div className="mt-4">
                <ProfileVisibilityChoice
                  value={own.profileVisibility === "private" ? "private" : "public"}
                  disabled={visibilityBusy}
                  onChange={(next) => {
                    if (next === (own.profileVisibility === "private" ? "private" : "public")) return;
                    setVisibilityBusy(true);
                    void setProfileVisibility(next).finally(() => setVisibilityBusy(false));
                  }}
                />
              </div>
            ) : null}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  if (own) useVelio.getState().openProvider(own.id);
                }}
                className="velio-tap h-11 rounded-full border border-[#E5E7EB] bg-white text-[1rem] font-bold"
              >
                Min profil
              </button>
              <button
                type="button"
                onClick={() => {
                  setAccountMode("business");
                  go("home");
                }}
                className="velio-tap h-11 rounded-full bg-[#111111] text-[1rem] font-bold text-white"
              >
                Arbetsläget
              </button>
            </div>
          </div>
        ) : null}
        <GetPaidCard />
      </div>
    );
  }

  if (screen === "settings") {

    const own = ownBusiness({ accountId, directory, loggedIn });
    const knownName =
      publicDisplayName(profile.name) || publicDisplayName(own?.name) || publicDisplayName(listing?.title) || publicDisplayName(own?.title);
    const knownEmail = contactEmail(profile.email);
    const saveContact = async (patch: Partial<typeof profile>, toast: string) => {
      const latest = useVelio.getState().profile;
      const next = { ...latest, ...patch, name: publicDisplayName(patch.name ?? latest.name) || knownName };
      const changed = "phone" in patch ? "phone" : "email" in patch ? "email" : "name";
      const ok = await saveProfile(next, changed);
      if (!ok) return;
      showToast(toast);
      // Opened from the profile completeness card: go back to the profile, where the percentage updates.
      if (settingsReturn.current) {
        settingsReturn.current = false;
        setSettingsFocus(null);
        go("profile");
      }
    };
    return (
      <div className="px-5 pt-2 pb-8">
        <ScreenHeader title="Inställningar" />
        {own ? (
          <section className="mb-5 rounded-[1.4rem] border border-line bg-white px-4 py-4">
            <ProfileVisibilityChoice
              value={own.profileVisibility === "private" ? "private" : "public"}
              disabled={visibilityBusy}
              onChange={(next) => {
                if (next === (own.profileVisibility === "private" ? "private" : "public")) return;
                setVisibilityBusy(true);
                void setProfileVisibility(next).finally(() => setVisibilityBusy(false));
              }}
            />
          </section>
        ) : null}
        {legal ? (
          <div className="rounded-[1.4rem] border border-line bg-white px-4 py-4">
            <button type="button" onClick={() => setLegal(null)} className="text-[1rem] font-semibold text-muted">
              Tillbaka
            </button>
            <div className="mt-3">
              <LegalDoc kind={legal} />
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <section>
              <h2 className="mb-2 px-1 text-[0.8125rem] font-semibold tracking-wide text-muted">KONTAKT</h2>
              <div className="divide-y divide-[#f0ebe6] overflow-hidden rounded-[1.4rem] border border-line bg-white">
                <ContactRow
                  label="Namn"
                  autoFocus={settingsFocus === "name"}
                  autoComplete="name"
                  value={knownName}
                  placeholder="För- och efternamn"
                  onSave={(name) => {
                    if (name.length < 2) {
                      showToast("Skriv ditt namn");
                      return;
                    }
                    return saveContact({ name }, "Namn sparat");
                  }}
                />
                <GivenNameChoice />
                <ContactRow
                  label="Telefon"
                  autoFocus={settingsFocus === "phone"}
                  autoComplete="tel"
                  inputMode="tel"
                  value={profile.phone}
                  type="tel"
                  placeholder="07X XXX XX XX"
                  onSave={(phone) => {
                    if (phone && !isSwedishMobile(phone)) {
                      showToast(SWEDISH_MOBILE_ERROR);
                      return;
                    }
                    return saveContact({ phone }, "Telefon sparad");
                  }}
                />
                <ContactRow
                  label="E-post"
                  autoFocus={settingsFocus === "email"}
                  autoComplete="email"
                  inputMode="email"
                  value={knownEmail}
                  type="email"
                  placeholder="namn@.com"
                  onSave={(email) => {
                    const chosen = isSignInEmail(email);
                    if (!chosen) {
                      showToast("Skriv en e-postadress, till exempel namn@.com");
                      return;
                    }
                    return saveContact({ email: chosen }, "E-post sparad");
                  }}
                />
              </div>
            </section>

            <section>
              <h2 className="mb-2 px-1 text-[0.8125rem] font-semibold tracking-wide text-muted">ENHETEN</h2>
              <div className="divide-y divide-[#f0ebe6] overflow-hidden rounded-[1.4rem] border border-line bg-white">
                <div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={notifications}
                    onClick={() => {
                      if (notifications) {
                        setNotifications(false);
                        setNoticeAsk(false);
                        setNoticeFailed(false);
                        return;
                      }
                      setNoticeFailed(false);
                      setNoticeAsk(true);
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1rem]">Notifikationer</span>
                      <span className="mt-0.5 block text-[0.8125rem] text-muted">{notifications ? "På" : "Av"}</span>
                    </span>
                    <SettingSwitch on={notifications} />
                  </button>
                  {noticeAsk ? (
                    <div className="border-t border-line px-4 py-3.5">
                      <p className="text-[1rem] font-semibold">Sätt på notifikationer</p>
                      <p className="mt-1 text-[1rem] leading-relaxed text-muted">Notiser om uppdrag och meddelanden.</p>
                      <div className="mt-3 flex gap-2">
                        <button type="button" onClick={() => setNoticeAsk(false)} className="h-10 flex-1 rounded-full border border-line text-[1rem] font-semibold">
                          Inte nu
                        </button>
                        <button
                          type="button"
                          disabled={noticeBusy}
                          onClick={() => {
                            setNoticeBusy(true);
                            void enableNotifications()
                              .then((result) => {
                                setNoticeAsk(false);
                                if (result === "granted") {
                                  setNoticeFailed(false);
                                  showToast("Notifikationer är på");
                                  return;
                                }
                                setNoticeFailed(true);
                              })
                              .finally(() => setNoticeBusy(false));
                          }}
                          className="h-10 flex-1 rounded-full bg-brown text-[1rem] font-semibold text-white disabled:opacity-50"
                        >
                          Sätt på
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {noticeFailed && !notifications ? (
                    <div className="border-t border-line px-4 py-3.5">
                      <p className="text-[1rem] leading-relaxed text-red-800">Det gick inte att slå på notifikationer.</p>
                      <button type="button" onClick={() => go("help")} className="mt-2 text-[1rem] font-semibold text-brown">
                        Kontakta support
                      </button>
                    </div>
                  ) : null}
                </div>
                {own ? (
                  <button
                    type="button"
                    onClick={() => openJobAlertSettings()}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
                  >
                    <Bell className="size-5 shrink-0" strokeWidth={1.6} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1rem]">Notisinställningar</span>
                      <span className="mt-0.5 block text-[0.8125rem] text-muted">Välj vilka uppdragsnotiser du får.</span>
                    </span>
                    <ChevronRight className="size-4 text-muted" />
                  </button>
                ) : null}
                <button
                  type="button"
                  role="switch"
                  aria-checked={locationOn}
                  onClick={() => (locationOn ? clearLocation() : useVelio.getState().openAddressSheet())}
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[1rem]">Plats</span>
                    <span className={cn("mt-0.5 block truncate text-[0.8125rem]", locationOn ? "text-ok" : "text-muted")}>
                      {locationOn ? userLocation?.label || "Plats delad" : "Inte delad"}
                    </span>
                  </span>
                  <SettingSwitch on={locationOn} />
                </button>
              </div>
            </section>

            {blockedIds.length ? (
              <section>
                <h2 className="mb-2 px-1 text-[0.8125rem] font-semibold tracking-wide text-muted">BLOCKERADE</h2>
                <div className="divide-y divide-[#f0ebe6] overflow-hidden rounded-[1.4rem] border border-line bg-white">
                  {blockedIds.map((id) => (
                    <div key={id} className="flex items-center gap-3 px-4 py-3">
                      <span className="min-w-0 flex-1 truncate text-[1rem]">{identities[id]?.publicName || peerNames[id]?.name || "Användare"}</span>
                      <button
                        type="button"
                        onClick={() => {
                          void import("@/lib/firebase/cloud")
                            .then((m) => m.unblockUser(id))
                            .then(() => showToast("Avblockerad"))
                            .catch(() => showToast("Det gick inte att spara. Försök igen."));
                        }}
                        className="min-h-11 px-2 text-[1rem] font-semibold text-brown"
                      >
                        Avblockera
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            <section>
              <h2 className="mb-2 px-1 text-[0.8125rem] font-semibold tracking-wide text-muted">OM VELIO</h2>
              <div className="overflow-hidden rounded-[1.4rem] border border-line bg-white">
                <button type="button" onClick={() => openSupportChat({ entry: "settings" })} className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#111111] text-[1rem]">🎧</span>
                  <span className="min-w-0 flex-1 text-[1rem] font-semibold">Chatta med VELIO</span>
                  <SupportBadge />
                  <ChevronRight className="size-4 text-muted" />
                </button>
                <button type="button" onClick={() => go("help")} className="flex w-full items-center gap-3 border-t border-line px-4 py-3.5 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[1rem]">Hjälp och support</span>
                    <span className="mt-0.5 block text-[0.8125rem] text-muted">Vanliga frågor, till exempel hur du raderar kontot</span>
                  </span>
                  <ChevronRight className="size-4 text-muted" />
                </button>
                <button type="button" onClick={() => setLegal("privacy")} className="flex w-full items-center gap-3 border-t border-line px-4 py-3.5 text-left">
                  <span className="min-w-0 flex-1 text-[1rem]">Integritetspolicy</span>
                  <ChevronRight className="size-4 text-muted" />
                </button>
                <button type="button" onClick={() => setLegal("terms")} className="flex w-full items-center gap-3 border-t border-line px-4 py-3.5 text-left">
                  <span className="min-w-0 flex-1 text-[1rem]">Användarvillkor</span>
                  <ChevronRight className="size-4 text-muted" />
                </button>
              </div>
            </section>

            <section>
              <h2 className="mb-2 px-1 text-[0.8125rem] font-semibold tracking-wide text-muted">KONTO</h2>
              {confirm ? (
                <div className="rounded-[1.4rem] border border-line bg-white px-4 py-4">
                  <h3 className="font-serif text-[1.45rem] leading-none">{confirm === "business" ? "Ta bort VELIO Business?" : "Radera konto"}</h3>
                  <p className="mt-2 text-[1rem] leading-relaxed text-muted">
                    {confirm === "business"
                      ? "Företagsprofilen tas bort. Ditt kundkonto finns kvar."
                      : "Kontot, uppdrag, offerter och adresser raderas. Chattar kan finnas kvar. Skriv RADERA för att bekräfta."}
                  </p>
                  {confirm === "account" ? (
                    <label className="mt-3 block">
                      <span className="mb-1.5 block text-[0.8125rem] font-medium text-muted">Skriv RADERA</span>
                      <input
                        value={deleteWord}
                        onChange={(event) => setDeleteWord(event.target.value)}
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="RADERA"
                        className="h-11 w-full rounded-full border border-line px-4 text-[1rem] tracking-wide outline-none"
                      />
                    </label>
                  ) : null}
                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirm(null);
                        setDeleteWord("");
                      }}
                      className="h-11 flex-1 rounded-full border border-line text-[1rem] font-semibold"
                    >
                      Avbryt
                    </button>
                    <button
                      type="button"
                      disabled={confirm === "account" && deleteWord !== "RADERA"}
                      onClick={() => {
                        if (confirm === "business") removeBusiness();
                        else if (deleteWord === "RADERA") deleteAccount();
                        setConfirm(null);
                        setDeleteWord("");
                      }}
                      className="h-11 flex-1 rounded-full bg-red-800 text-[1rem] font-semibold text-white disabled:bg-sand disabled:text-muted"
                    >
                      {confirm === "business" ? "Ta bort" : "Radera konto"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="overflow-hidden rounded-[1.4rem] border border-line bg-white">
                  <button type="button" onClick={logout} className="flex w-full items-center px-4 py-3.5 text-left text-[1rem]">
                    Logga ut
                  </button>
                  {accountMode === "business" || own ? (
                    <button type="button" onClick={() => setConfirm("business")} className="flex w-full items-center border-t border-line px-4 py-3.5 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[1rem] text-red-800">Radera VELIO Business</span>
                        <span className="mt-0.5 block text-[0.8125rem] text-muted">Företagskontot tas bort. Kundkontot är kvar.</span>
                      </span>
                    </button>
                  ) : null}
                  {isAdminUser ? (
                    <button
                      type="button"
                      onClick={() => { window.location.href = "/admin"; }}
                      className="flex w-full items-center border-t border-line px-4 py-3.5 text-left"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-[1rem] font-medium text-ink">Admin</span>
                        <span className="mt-0.5 block text-[0.8125rem] text-muted">Öppna VELIO Admin</span>
                      </span>
                      <ChevronRight className="size-4 text-muted" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteWord("");
                      setConfirm("account");
                    }}
                    className="flex w-full items-center border-t border-line px-4 py-3.5 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1rem] text-red-800">Radera konto</span>
                      <span className="mt-0.5 block text-[0.8125rem] text-muted">Allt på den här enheten tas bort och du loggas ut.</span>
                    </span>
                  </button>
                </div>
              )}
              <p className="mt-4 text-center text-[0.8125rem] text-muted">VELIO 1.0.0</p>
            </section>
          </div>
        )}
      </div>
    );
  }

  if (screen === "help") {
    return (
      <div className="px-5 pt-2 pb-8">
        <ScreenHeader title="Hjälp och support" />
        <SupportEntryRow entry="help" className="mb-3" />
        <a href={`mailto:${SUPPORT_EMAIL}?subject=VELIO%20support`} className="mb-5 flex min-h-14 items-center gap-3 rounded-[1.4rem] bg-ink px-4 py-3 text-white">
          <Mail className="size-5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-[1.0625rem] font-semibold">Behöver du hjälp?</span>
            <span className="block text-[1rem]">Mejla oss på {SUPPORT_EMAIL}</span>
          </span>
        </a>
        <h2 className="mb-2 px-1 text-[1rem] font-semibold tracking-wide text-muted">VANLIGA FRÅGOR</h2>
        <div className="overflow-hidden rounded-[1.4rem] border border-line bg-white">
          {faqs.map((faq, index) => {
            const open = openFaq === index;
            return (
              <div key={faq.q} className={index === 0 ? "" : "border-t border-line"}>
                <button type="button" aria-expanded={open} onClick={() => setOpenFaq(open ? null : index)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
                  <span className="min-w-0 flex-1 text-[1rem]">{faq.q}</span>
                  <ChevronRight className={cn("size-4 shrink-0 text-muted transition", open && "rotate-90")} />
                </button>
                {open ? (
                  <div className="px-4 pb-4">
                    <p className="text-[1rem] leading-relaxed text-muted">{faq.a}</p>
                    {faq.settings ? (
                      <button type="button" onClick={() => go("settings")} className="mt-3 text-[1rem] font-semibold text-brown">
                        Öppna inställningar
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        <h2 className="mt-5 mb-2 px-1 text-[1rem] font-semibold tracking-wide text-muted">MEJLA OSS</h2>
        <a href={`mailto:${SUPPORT_EMAIL}?subject=VELIO%20support`} className="flex min-h-14 items-center justify-between rounded-[1.4rem] border-2 border-ink bg-white px-4 py-3 text-[1.0625rem] font-semibold">
          {SUPPORT_EMAIL}
          <ChevronRight className="size-5" />
        </a>
        <p className="mt-2 px-1 text-[1rem] leading-snug text-ink">Vi svarar oftast samma vardag.</p>
        <h2 className="mt-5 mb-2 px-1 text-[0.8125rem] font-semibold tracking-wide text-muted">KONTAKTA OSS</h2>
        <div className="rounded-[1.4rem] border border-line bg-white px-4 py-4">
          <label className="block">
            <span className="text-[1rem]">Kontakta support</span>
            <textarea
              value={issue}
              onChange={(event) => setIssue(event.target.value)}
              className="mt-2 h-24 w-full resize-none rounded-2xl border border-line bg-soft px-3 py-3 text-[1rem] outline-none"
              placeholder="Beskriv vad som hände"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              if (issue.trim().length < 4) {
                showToast("Beskriv problemet kort");
                return;
              }
              openSupportSheet(issue.trim());
              setIssue("");
            }}
            className="mt-3 h-12 w-full rounded-full bg-brown px-4 text-[1rem] font-semibold text-white"
          >
            Skicka till supporten
          </button>
        </div>
      </div>
    );
  }

  if (!loggedIn) {
    return (
      <div className="flex flex-col items-center px-6 pt-16 text-center">
        <div className="font-display text-4xl font-bold tracking-tight">VELIO</div>
        <h2 className="mt-3 font-display text-2xl font-semibold">Välkommen</h2>
        <p className="mt-2 mb-6 max-w-xs text-[1rem] leading-relaxed text-muted">
          Logga in med Google eller e-post.
        </p>
        <Btn variant="bank" onClick={() => useVelio.getState().startBankId()}>
          <Shield className="size-4" /> Gör ID-kontrollen
        </Btn>
      </div>
    );
  }

  const own = ownBusiness({ accountId, directory, loggedIn });
  const managesBusiness = accountMode === "business" || Boolean(own || listing);
  const email = profile.email;
  const verifyLabel = idVerified ? "Verifierad" : idStatus === "pending" ? "Granskas" : idStatus === "canceled" || idStatus === "requires_input" ? "Försök igen" : "Inte verifierad";
  const roleLabel = accountMode === "business" ? "Hjälpare" : "Kund";
  const quick = [
    { icon: Calendar, label: "Bokningar", badge: bookings.length, onClick: () => go("bookings") },
    { icon: ClipboardList, label: "Mina uppdrag", badge: posted.filter((job) => !accountId || job.ownerId === accountId).length, onClick: () => go("posted") },
    { icon: Heart, label: "Favoriter", badge: favorites.length, onClick: () => go("favorites") },
    { icon: MapPin, label: "Adresser", badge: addresses.length, onClick: () => go("addresses") },
  ];
  // One row per place: no duplicates of the tiles above, and money rows only for the role that has them.
  const rows = [
    { icon: User, label: "Namn, telefon och e-post", note: "Ändra dina uppgifter, notiser och konto.", onClick: () => go("settings") },
    ...(own || listing ? [{ icon: Wallet, label: "Utbetalningar", note: "Pengar du har tjänat som hjälpare.", onClick: () => go("wallet") }] : []),
    { icon: CreditCard, label: "Så betalar du", onClick: () => go("payments") },
    { icon: Headphones, label: "Chatta med VELIO", onClick: () => openSupportChat({ entry: "profile" }) },
    { icon: HelpCircle, label: "Hjälp och support", note: `Vanliga frågor, eller mejla ${SUPPORT_EMAIL}`, onClick: () => go("help") },
    { icon: LogOut, label: "Logga ut", onClick: logout },
  ];

  return (
    <div className={cn("bg-cream px-4 pt-5 pb-8 sm:px-6", loggedIn && isGoldActive(own) && "velio-guldram")}>
      {own || listing || accountMode === "business" ? (
        <div className="sticky top-0 z-20 -mx-4 -mt-5 mb-2 bg-cream px-4 pt-5 pb-2 sm:-mx-6 sm:px-6">
          <div className="relative grid grid-cols-2 rounded-full bg-[#F3F4F6] p-1" role="group" aria-label="Byt mellan kund och hjälpare">
            <span
              aria-hidden
              className={cn(
                "absolute top-1 bottom-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-[#111111] shadow-sm transition-transform duration-300 [transition-timing-function:var(--ease-spring)]",
                accountMode === "business" ? "translate-x-full" : "translate-x-0",
              )}
            />
            <button
              type="button"
              aria-pressed={accountMode === "customer"}
              onClick={() => {
                setAccountMode("customer");
                go("home");
              }}
              className={cn("velio-tap relative z-10 h-11 rounded-full text-[1rem] font-semibold transition-colors duration-300", accountMode === "customer" ? "font-bold text-white" : "text-[#0B0B0C]")}
            >
              Kund
            </button>
            <button
              type="button"
              aria-pressed={accountMode === "business"}
              onClick={() => {
                if (!own) {
                  void openBecomeHelper();
                  return;
                }
                if (helperCounts.missions > 0 && accountId) {
                  openNotification(accountId, { route: "helper-home" });
                  return;
                }
                setAccountMode("business");
                go(helperCounts.chats > 0 ? "inbox" : "home");
              }}
              className={cn("velio-tap relative z-10 h-11 rounded-full text-[1rem] font-semibold transition-colors duration-300", accountMode === "business" ? "font-bold text-white" : "text-[#0B0B0C]")}
            >
              Hjälpare
              <HelperNotificationBadge />
            </button>
          </div>
        </div>
      ) : null}
      {listing || own ? (
        <ModeSwitch
          name={profile.name}
          idVerified={idVerified}
          idMethod={idMethod}
        />
      ) : (
      <section style={{ ["--stagger" as string]: 1 }} className="velio-card-in relative overflow-hidden rounded-[1.4rem] border border-[#ECEEF1] bg-white p-5">
        <div className="relative flex items-center gap-4">
          <ProfilePhoto large />
          <div>
            <h2 className="font-sans text-[1.5rem] leading-tight font-bold tracking-[-0.02em]">{publicDisplayName(profile.name) || "Din profil"}</h2>
            {idVerified ? (
              <p className={cn("mt-2 flex items-center gap-1 text-[1rem] font-semibold text-[#0052FF]", isGoldActive(own) && "w-fit rounded-full px-2 py-0.5 velio-guldram-verified")}>
                <ShieldCheck className="size-4" />
                {verifyLabel}
              </p>
            ) : (
              <p className="mt-2 flex items-center gap-1 text-[1rem] font-medium text-[#5B6168]">
                <ShieldAlert className="size-4 text-[#B45309]" />
                {verifyLabel}
              </p>
            )}
            <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-3 py-1 text-[0.8125rem] font-semibold">
              <Crown className="size-3.5" />
              {roleLabel}
            </span>
          </div>
        </div>
        <div className="relative mt-5 grid gap-3 border-t border-line pt-4">
          <div className="flex gap-2">
            <Phone className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="text-[0.8125rem] text-muted">Telefon</p>
              <p className="text-[1rem] leading-snug">{profile.phone || "Ingen telefon"}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Mail className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0">
              <p className="text-[0.8125rem] text-muted">E-post</p>
              <p className="break-all text-[1rem] leading-snug">{email || "Ingen e-post"}</p>
            </div>
          </div>
        </div>
      </section>
      )}

      <LiveProfileContacts
        name={publicDisplayName(profile.name)}
        avatar={Boolean(profile.avatar)}
        verified={idVerified}
        pending={Boolean(kycPending) && !idVerified}
        onVerify={() => go("verify-id")}
        onPick={(key) => {
          if (key === "identity") {
            go("verify-id");
            return;
          }
          if (key === "avatar") {
            // The profile photo button on this screen owns the hidden file input.
            const input = document.querySelector<HTMLInputElement>('input[data-profile-photo-input]');
            if (input) {
              input.click();
              return;
            }
            return;
          }
          setProfileIntent({ field: key, returnToProfile: true });
          go("settings");
        }}
      />

      <h3 className="ios-section mt-7 text-[1.3rem]">Snabbval</h3>
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        {quick.map((item, index) => {
          const Icon = item.icon;
          return (
            <button key={item.label} type="button" onClick={item.onClick} style={{ ["--stagger" as string]: index + 3 }} className="velio-card-in velio-tap velio-lift rounded-2xl border border-line bg-white px-0.5 py-3 active:bg-[#F3F4F6]">
              <span className="relative mx-auto grid size-8 place-items-center">
                <Icon className="size-5" strokeWidth={1.6} />
                {item.badge ? (
                  <span className="velio-pop-in absolute -top-1 -right-3 grid h-5 min-w-5 place-items-center rounded-full bg-[#0052FF] px-1 text-[0.8125rem] font-bold text-white">{item.badge}</span>
                ) : null}
              </span>
              <span className="mt-1 block text-[1rem] leading-tight font-medium">{item.label}</span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => void (managesBusiness ? openHelperFirstStep({ edit: true }) : openBecomeHelper())}
        style={{ ["--stagger" as string]: 7 }}
        className="velio-card-in velio-tap velio-nudge-parent relative mt-6 block w-full overflow-hidden rounded-[1.4rem] bg-[#111111] px-5 py-5 text-left text-white"
      >
        <p className="relative text-[1.35rem] leading-tight font-extrabold tracking-[-0.02em]">VELIO Business</p>
        <p className="relative mt-1 max-w-[17rem] text-[1rem] leading-snug text-white/75">
          {managesBusiness ? "Hantera dina tjänster, priser och din profil." : "Erbjud dina tjänster."}
        </p>
        <span className="relative mt-4 inline-flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-[1rem] font-bold text-[#111111]">
          {managesBusiness ? "Redigera din information" : "Börja jobba med VELIO"} <span aria-hidden className="velio-nudge inline-block">→</span>
        </span>
      </button>

      <h3 className="ios-section mt-6 text-[1.45rem]">Konto och inställningar</h3>
      <div className="mt-3 overflow-hidden rounded-[1.4rem] border border-line bg-white backdrop-blur-xl">
        <InviteNeighbours />
        {rows.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="flex w-full items-center gap-3 border-t border-line px-4 py-3.5 text-left transition-colors duration-150 active:bg-[#F3F4F6]"
            >
              <Icon className="size-5 shrink-0" strokeWidth={1.6} />
              <span className="min-w-0 flex-1">
                <span className="block text-[1rem]">{item.label}</span>
                {"note" in item && item.note ? <span className="block text-[1rem] leading-snug text-muted">{item.note}</span> : null}
              </span>
              {item.label === "Chatta med VELIO" ? <SupportBadge /> : null}
              <ChevronRight className="size-4 text-muted" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ModeSwitch({
  name,
  idVerified,
  idMethod,
}: {
  name: string;
  idVerified: boolean;
  idMethod: string | null;
}) {
  const [goldOpen, setGoldOpen] = useState(false);
  const accountId = useVelio((state) => state.accountId);
  const directory = useVelio((state) => state.directory);
  const avatar = useVelio((state) => state.profile.avatar);
  const own = ownBusiness({ accountId, directory, loggedIn: true });
  const activeGold = isGoldActive(own);
  const badge = idVerified ? liveIdentityLabel(idMethod) : "Konto aktivt";
  return (
    <div>
      <h2 className="font-serif text-[2.35rem] leading-none font-medium">Min profil</h2>
      <div className="mt-5 flex items-center gap-4">
        <ProfilePhoto large />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-serif text-[1.85rem] leading-tight">{name}</h3>
            {activeGold ? <GoldBadge /> : null}
          </div>
          <p className="mt-1 text-[1rem]">Medlem sedan nov 2026</p>
          <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-ok-soft px-3 py-1 text-[1rem] text-ok">
            <span className="grid size-4 place-items-center rounded-full bg-ok text-[0.8125rem] text-white">✓</span>
            {badge}
          </span>
        </div>
      </div>
      {activeGold ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="velio-guldram-text text-[0.8125rem] font-medium">
            Guldram aktiv till {new Date(own!.goldUntil!).toLocaleDateString("sv-SE", { day: "numeric", month: "short", year: "numeric" })}
          </p>
          <button
            type="button"
            onClick={() => setGoldOpen(true)}
            className="text-[0.8125rem] font-medium text-[#6B7280] underline underline-offset-2 active:opacity-70"
          >
            Hantera prenumeration
          </button>
        </div>
      ) : (
      <div className="velio-gold-upsell">
        <div className="velio-gold-upsell-left" aria-hidden="true">
          <div className="velio-gold-preview-back" />
          <div className="velio-gold-preview">
            <div className="velio-gold-preview-person">
              <span className="velio-gold-preview-avatar font-serif">
                {avatar ? <img src={avatar} alt="" className="size-full object-cover" /> : (publicDisplayName(name) || name || "V").slice(0, 1)}
              </span>
              <span className="velio-gold-preview-name font-serif">{publicDisplayName(name) || name}</span>
            </div>
            <GoldBadge compact />
          </div>
        </div>
        <svg className="velio-gold-upsell-divider" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <polygon points="52.5,0 53.5,0 42.5,100 41.5,100" fill="#FFFDF6" />
          <line x1="52.5" y1="0" x2="41.5" y2="100" stroke="#C6A354" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <line x1="53.5" y1="0" x2="42.5" y2="100" stroke="#E6D3A6" strokeWidth="0.75" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="velio-gold-upsell-right">
          <div>
            <h3 className="velio-gold-upsell-title font-serif">
              {activeGold ? "Din Guldram är aktiv" : <>Stå ut med <span>Guldram</span></>}
            </h3>
            <p className="velio-gold-upsell-subtitle">Syns först med en guldig ram</p>
          </div>
          {!activeGold ? (
            <button
              type="button"
              onClick={() => setGoldOpen(true)}
              className="velio-tap velio-gold-upsell-button"
            >
              <Sparkles className="size-4 shrink-0 text-[#E8C86A]" aria-hidden />
              <span>Köp Guldram</span>
            </button>
          ) : null}
        </div>
      </div>
      )}
      {goldOpen ? createPortal(<GoldUpgradeSheet open={goldOpen} onClose={() => setGoldOpen(false)} />, document.body) : null}
    </div>
  );
}

function ContactRow({
  label,
  value,
  type = "text",
  placeholder,
  onSave,
  autoFocus = false,
  inputMode,
  autoComplete,
}: {
  label: string;
  value: string;
  type?: string;
  placeholder?: string;
  onSave: (value: string) => Promise<void> | void;
  autoFocus?: boolean;
  inputMode?: "tel" | "email" | "text";
  autoComplete?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (!autoFocus) return;
    const input = inputRef.current;
    if (!input) return;
    const timer = window.setTimeout(() => {
      input.scrollIntoView({ block: "center", behavior: "smooth" });
      input.focus({ preventScroll: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [autoFocus]);
  const dirty = draft.trim() !== value.trim();
  return (
    <div className="flex items-center gap-2 px-4 py-3">
      <label className="min-w-0 flex-1">
        <span className="block text-[0.8125rem] font-medium text-muted">{label}</span>
        <input
          ref={inputRef}
          type={type}
          inputMode={inputMode}
          autoComplete={autoComplete}
          value={draft}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          className="mt-0.5 w-full bg-transparent text-[1rem] text-ink outline-none placeholder:text-muted"
        />
      </label>
      <button
        type="button"
        disabled={!dirty || busy}
        onClick={() => {
          setBusy(true);
          void Promise.resolve(onSave(draft.trim())).finally(() => setBusy(false));
        }}
        className="shrink-0 rounded-full bg-brown px-3 py-1.5 text-[0.8125rem] font-semibold text-white disabled:bg-sand disabled:text-muted"
      >
        Spara
      </button>
    </div>
  );
}

function SettingSwitch({ on }: { on: boolean }) {
  return (
    <span className={cn("relative h-7 w-12 shrink-0 rounded-full transition", on ? "bg-ok" : "bg-[#e7e0d8]")} aria-hidden>
      <span className={cn("absolute top-0.5 size-6 rounded-full bg-white shadow-sm transition", on ? "left-5" : "left-0.5")} />
    </span>
  );
}

export { OnboardSheet } from "@/components/velio/onboard";
