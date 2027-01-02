import { ADULT_ONLY_MESSAGE, type AgeBand } from "@/lib/velio/adult-only";
import { routeToast } from "@/lib/velio/error-dialog";
import { bootAccountMode, readBootContext, shouldResumePlace } from "@/lib/velio/startup-nav";
import { create } from "zustand";
import { resolveJobWizardContext, type JobWizardContext } from "@/lib/velio/job-wizard";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  areaCoords,
  fuzzCoords,
  initialsOf,
  providerById,
  providers,
  contactEmail,
  publicAreaLabel,
  publicDisplayName,
  serviceById,
  setProviders,
  type Provider,
  type ServiceId,
  type Slot,
  type SortKey,
} from "@/lib/velio/data";
import { locateAddress, locationErrorSv, locationFailure, resolveCurrentLocation, type LocationFailure, type UserLocation } from "@/lib/velio/geo";
import {
  createAccountRemote,
  fetchMe,
  fetchMessages,
  loginWithAccount,
  openConversation,
  updateProfileRemote,
  type AccountDto,
  type AuthProvider,
  type ConversationDto,
  type JobDto,
  type MeResponse,
} from "@/lib/velio/auth-api";
import { chatDtoToMsg, previewMessageText, resolveTakeRequestStatuses } from "@/lib/velio/chat-codec";
import { isStaticHost, localSetAccountMode } from "@/lib/velio/local-auth";
import { bookingMessage } from "@/lib/velio/booking-message";
import { lastSection } from "@/lib/velio/threads";
import { isCloudActive, setPreferCustomer } from "@/lib/firebase/session";
import { emptyWallet, type WalletState } from "@/lib/velio/wallet";
import type { HelperEarning } from "@/lib/velio/tax-notice";
import { isPersonnummerShaped, type CompanyFormId } from "@/lib/velio/company";
import { hasLiveIdentity, liveIdentityPublishToast } from "@/lib/velio/identity-label";
import { useRatings } from "@/lib/velio/ratings";
import { firstNameOf, type BookingParties, type PublicIdentity } from "@/lib/velio/identity";
import { formatPublicName, shownName } from "@/lib/velio/person-name";
import {
  dismissRecentAddress,
  mergeRecentAddresses,
  normalizeAddressLine,
  parseDismissed,
  parseRecentAddresses,
  rememberRecentAddress,
  type RecentAddress,
} from "@/lib/velio/recent-addresses";
import type { ServiceOffer, ServicePriceType } from "@/lib/velio/price";

function mapSyncedMessages(
  messages: { id: string; from: "me" | "them"; text: string; time?: string }[],
): ChatMsg[] {
  return resolveTakeRequestStatuses(messages.map(chatDtoToMsg));
}

/** Profile this browser published. Pages keeps the directory locally, so a single listing belongs to the signed-in owner even if the account id drifted. */
export function ownBusiness(state: {
  accountId: string | null;
  directory: Provider[];
  loggedIn: boolean;
}): Provider | undefined {
  if (!state.accountId) return undefined;
  return state.directory.find((item) => item.id === state.accountId || item.id === `biz-${state.accountId}`);
}

export type Screen =
  | "home"
  | "search"
  | "inbox"
  | "notifications"
  | "service"
  | "history"
  | "profile"
  | "edit"
  | "payments"
  | "bookings"
  | "posted"
  | "business"
  | "verify-id"
  | "settings"
  | "help"
  | "favorites"
  | "addresses"
  | "wallet"
  | "checkout";

export type AppNotification = {
  id: string;
  kind: "booking_accepted" | "booking_declined" | "booking_requested" | "booking_done" | "message" | "info";
  title: string;
  body: string;
  bookingId?: string;
  jobId?: string;
  route?: string;
  createdAt: string;
  read: boolean;
};

export type Sheet =
  | "provider"
  | "chat"
  | "receipt"
  | "book"
  | "cart"
  | "location"
  | "bankid"
  | "sort"
  | "onboard"
  | "helper-status"
  | "track"
  | "menu"
  | "job"
  | "notes"
  | "filters"
  | "request"
  | "pay"
  | "rate"
  | null;

export type ChatCard =
  | {
      kind: "request";
      service: string;
      when: string;
      place: string;
      price: number;
      intent?: "book" | "take";
      status?: "pending" | "accepted" | "declined";
      about?: string;
    }
  | { kind: "confirmed"; date: string; time: string; place: string }
  | { kind: "enroute"; eta: string }
  | { kind: "done"; service: string; desc: string; price: number }
  | { kind: "slot"; when: string; place: string; service: string }
  | { kind: "quote"; amount: number; service: string; hours: string; when: string; place: string }
  | {
      kind: "time_confirmation";
      date: string;
      time: string;
      place: string;
      service: string;
      status: "waiting" | "confirmed";
      /** Plain-text legacy note shown as a card. It is not a structured chat card document, so it cannot be approved. */
      legacy?: boolean;
    }
  | {
      kind: "final_price";
      service: string;
      amount: number;
      when: string;
      place: string;
      status: "waiting" | "paid";
      hours?: number;
      rate?: number;
    }
  | {
      kind: "on_the_way";
      place: string;
      etaMin: number;
      etaMax?: number;
      distanceM?: number;
      approximate: boolean;
      status: "enroute" | "arrived";
      lat?: number;
      lng?: number;
      jobLat?: number;
      jobLng?: number;
    }
  | { kind: "paid"; amount: number }
  | { kind: "reschedule"; when: string; place: string; service: string }
  | {
      kind: "booking_change";
      date: string;
      time: string;
      place: string;
      description?: string;
      service: string;
      status: "pending" | "accepted" | "declined";
    }
  | { kind: "cancelled" }
  | { kind: "rebook"; service: string; when: string; place: string; about: string; price: number; status: "pending" | "accepted" | "declined" };

export type ChatMsg = {
  id: string;
  from: "me" | "them" | "system";
  text?: string;
  time?: string;
  day?: string;
  card?: ChatCard;
  /** Which job (or direct booking, "bk-…") this message belongs to. Missing on older messages. */
  job?: string;
  /** Server send time in ms (createdAt). Used for the edit/unsend time limits. */
  sentAt?: number;
  /** Set after the sender edited the text. */
  edited?: boolean;
  editCount?: number;
  /** Earlier versions, oldest first (shown when tapping "Redigerat"). */
  history?: string[];
  /** The sender unsent the message; the text is gone from Firestore. */
  unsent?: boolean;
  /** Deleted for me only (stored on this device). */
  deleted?: boolean;
};

export type CartItem = { id: string; serviceId: ServiceId; providerId: string };

export type PayCard = { id: string; label: string; detail: string };

export type VelioInvoice = {
  id: string;
  number: string;
  status: "draft" | "issued";
  totalSek: number;
  title: string;
  buyerId: string;
  workerId: string;
};

export type Booking = {
  id: string;
  serviceId: ServiceId;
  providerId: string;
  whenLabel: string;
  cost: number;
  tip: number | null;
  location: string;
  rating: number | null;
  status: "done" | "enroute" | "scheduled" | "requested" | "accepted" | "declined";
  holdKr?: number;
  /** What the customer wrote when booking. */
  note?: string;
  /** Linked Firestore job id created for this direct booking so the worker's price can be paid in-app. */
  jobId?: string;
};

export type Listing = {
  serviceId: ServiceId;
  serviceIds?: ServiceId[];
  otherTrade?: string;
  title?: string;
  desc: string;
  price: number;
  experience?: string;
  photos?: string[];
  offers?: ServiceOffer[];
  includes?: string[];
  qualifications?: string[];
  extras?: { name: string; price: number }[];
  areas?: string[];
  companyName?: string;
  orgNumber?: string;
  companyForm?: CompanyFormId;
  fTax?: "yes" | "no" | "unsure";
  /** "Jag har F-skatt" toggle: public badge on businesses/{uid}.fSkatt. */
  hasFSkatt?: boolean;
  /** Private org/person number for F-skatt (users/{uid}.fSkattOrgNr). */
  fSkattOrgNr?: string;
  sellerKind?: "company" | "private";
  /** Published without a real identity check. */
  demo?: boolean;
  /** Centre of the service area and how far the helper travels. */
  lat?: number;
  lng?: number;
  radiusKm?: number;
  /** Missing means public. Private hides the worker from customer search and the map. */
  profileVisibility?: "public" | "private";
  languages?: string[];
  selfEmployed?: boolean;
  hiringCompany?: boolean;
};

export type BusinessForm = {
  serviceId: ServiceId | "";
  serviceIds: ServiceId[];
  otherTrade: string;
  title: string;
  desc: string;
  level: string;
  certs: string[];
  minSum: number;
  photos: string[];
  offers: (ServiceOffer & { id: string; on: boolean })[];
  includes: string[];
  extras: { name: string; price: number }[];
  areaMode: "radius" | "areas" | "city";
  areas: string[];
  km: number;
  days: number[];
  from: string;
  to: string;
  languages?: string[];
  selfEmployed?: boolean;
  offs: string[];
  notice: string;
  payout: boolean;
  terms: boolean;
  companyName?: string;
  orgNumber?: string;
  companyForm?: CompanyFormId;
  fTax?: "yes" | "no" | "unsure";
};

export type Profile = { name: string; phone: string; email: string; avatar?: string };

export type SavedAddress = {
  id: string;
  label: string;
  line: string;
  primary?: boolean;
  lat?: number;
  lng?: number;
};

export type PostedJob = {
  id: string;
  serviceId: ServiceId;
  subcategoryId?: string;
  title?: string;
  text: string;
  /** Optional compressed photos of the work, stored on jobs/{id}. */
  photos?: string[];
  when: string;
  address: string;
  rate: "hour" | "fixed";
  price: number;
  priceType?: "quote" | "budget" | "fixed" | "hourly";
  estHours?: number;
  ownerId?: string;
  ownerName?: string;
  status?: string;
  /** Paid (or past open/assigned): price fields are locked; growth goes through Tilläggsbelopp. */
  priceLocked?: boolean;
  /** Approximate job position (~500 m grid). */
  lat?: number;
  lng?: number;
  /** Direct booking target worker uid (hidden from unrelated workers on the open job board). */
  directWorkerId?: string;
  /** Customer reported a problem on this job (information only; never pauses the payout). */
  problemReported?: boolean;
  problemReportStatus?: string;
  payoutStatus?: string;
  /** The worker who took the job (jobs.workerId), when one has. Used by the "Utförda uppdrag" diagram. */
  workerId?: string;
  assignedWorkerId?: string;
  paymentStatus?: string;
  /** ms since epoch when the customer's payment came in (server-written). */
  paidAt?: number;
  /** ms since epoch when the 30-minute hold ends and the helper's money can be withdrawn. */
  releaseAt?: number;
  /** ms since epoch when the worker marked the job done. */
  workerCompletedAt?: number;
  /** ms since epoch when the job was completed. */
  completedAt?: number;
  /** ms since epoch of the last change. */
  updatedAt?: number;
  lastActiveAt?: number;
};

export type PostedJobEdit = {
  subcategoryId?: string;
  title: string;
  text: string;
  when: string;
  address: string;
  addressChanged: boolean;
  lat?: number;
  lng?: number;
  priceType: "quote" | "budget" | "fixed" | "hourly";
  price: number;
  estHours?: number;
  /** Set when the job is paid: price fields are left untouched. */
  priceLocked?: boolean;
};

export type CheckoutDraft = {
  offerId: string;
  jobId: string;
  jobTitle: string;
  workerName: string;
  workerId: string;
  whenLabel?: string;
  priceSek: number;
  /** Set when paying an approved Tilläggsbelopp instead of the offer. */
  extraChargeId?: string;
  /** Set when paying a tip (dricks) after an approved job. */
  tipRequestId?: string;
};

export type JobOffer = {
  id: string;
  ownerId: string;
  jobId: string;
  jobOwnerId: string;
  amount: number;
  message: string;
  status: "pending" | "accepted" | "declined" | "withdrawn";
};

export type PeerInfo = {
  id: string;
  name: string;
  providerId: string | null;
};

const seedBookings: Booking[] = [];
const seedNotifications: AppNotification[] = [];
const seedCart: CartItem[] = [];

function areaSummary(areas: string[] | undefined) {
  const list = (areas ?? []).map((area) => area.trim()).filter(Boolean);
  if (list.includes("Överallt")) {
    const extra = list.filter((area) => area !== "Överallt");
    return { area: "Stockholm", place: extra.length ? `Överallt, ${extra.join(", ")}` : "Överallt" };
  }
  const known = list.find((area) => areaCoords[area]);
  if (list.length) return { area: known || "Stockholm", place: list.join(", ") };
  return { area: "Stockholm", place: "Stockholm" };
}

function listingToProvider(input: {
  id: string;
  name: string;
  serviceId: ServiceId;
  serviceIds?: ServiceId[];
  otherTrade?: string;
  title?: string;
  desc: string;
  price: number;
  area?: string;
  place?: string;
  experience?: string;
  photo?: string;
  photos?: string[];
  offers?: Listing["offers"];
  includes?: string[];
  qualifications?: string[];
  extras?: Listing["extras"];
  areas?: string[];
  companyName?: string;
  orgNumber?: string;
  companyForm?: CompanyFormId;
  fTax?: "yes" | "no" | "unsure";
  sellerKind?: "company" | "private";
  demo?: boolean;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  profileVisibility?: "public" | "private";
  online?: boolean;
}): Provider {
  return {
    id: input.id,
    name: input.name,
    initials: initialsOf(input.name) || "V",
    serviceId: input.serviceId,
    serviceIds: input.serviceIds,
    otherTrade: input.otherTrade || undefined,
    title: input.title || undefined,
    rating: 5,
    reviews: 0,
    etaMin: 20,
    price: input.price,
    area: input.area || "Stockholm",
    place: input.place,
    about: input.desc,
    quote: "",
    reviewer: "",
    reviewAgo: "",
    slots: ["morning", "afternoon", "evening"],
    experience: input.experience || undefined,
    photo: input.photo,
    photos: input.photos,
    offers: input.offers,
    includes: input.includes,
    qualifications: input.qualifications,
    extras: input.extras,
    areas: input.areas,
    companyName: input.companyName,
    orgNumber: input.orgNumber && !isPersonnummerShaped(input.orgNumber) ? input.orgNumber : undefined,
    companyForm: input.companyForm,
    fTax: input.fTax,
    sellerKind: input.sellerKind,
    demo: input.demo,
    ...(typeof input.lat === "number" && typeof input.lng === "number" ? { lat: input.lat, lng: input.lng } : {}),
    ...(typeof input.radiusKm === "number" ? { radiusKm: input.radiusKm } : {}),
    profileVisibility: input.profileVisibility === "private" ? "private" : "public",
    online: input.online === true,
  };
}

function syncDirectory(directory: Provider[]) {
  setProviders(directory);
}

const screens: Screen[] = [
  "home",
  "search",
  "inbox",
  "notifications",
  "service",
  "history",
  "profile",
  "edit",
  "payments",
  "bookings",
  "posted",
  "business",
  "verify-id",
  "settings",
  "help",
  "favorites",
  "addresses",
  "wallet",
  "checkout",
];

const sheets: Exclude<Sheet, null>[] = [
  "provider",
  "chat",
  "receipt",
  "book",
  "cart",
  "location",
  "bankid",
  "sort",
  "onboard",
  "helper-status",
  "track",
  "menu",
  "job",
  "notes",
  "filters",
  "request",
  "pay",
  "rate",
];

function isSavedAddress(value: unknown): value is SavedAddress {
  if (!value || typeof value !== "object") return false;
  const item = value as SavedAddress;
  return typeof item.id === "string" && typeof item.label === "string" && typeof item.line === "string";
}

function isScreen(value: unknown): value is Screen {
  return typeof value === "string" && screens.includes(value as Screen);
}

function isSheet(value: unknown): value is Sheet {
  return value === null || (typeof value === "string" && sheets.includes(value as Exclude<Sheet, null>));
}

type VelioState = {
  screen: Screen;
  navStack: Screen[];
  sheet: Sheet;
  /** A sheet is open but hidden behind the addresses screen it navigated to; Tillbaka shows it again. Not persisted. */
  sheetParked: boolean;
  loggedIn: boolean;
  loginIntro: boolean;
  /** Guests browse freely. Set to a start step to show the sign-in screen on top. Never persisted. */
  loginOpen: null | "methods" | "email" | "signup";
  openLogin: (start?: "methods" | "email" | "signup") => void;
  /** Starts BankID verification: opens it now when signed in, otherwise after sign-in. */
  startBankId: () => void;
  closeLogin: () => void;
  authReady: boolean;
  authError: string | null;
  accountId: string | null;
  authProvider: string | null;
  conversationByProvider: Record<string, string>;
  peers: Record<string, PeerInfo>;
  /** The job a chat was created for, by peer id (older messages without a job tag belong to it). Not persisted. */
  chatJobs: Record<string, string>;
  locationOn: boolean;
  userLocation: UserLocation | null;
  locationBusy: boolean;
  locationError: string | null;
  /** Why the last "Använd min nuvarande plats" failed (denied / timeout / ...). Not persisted. */
  locationFailure: LocationFailure | null;
  /**
   * "free" when the current place is the GPS position, a typed address or a Senaste address (activeAddressId null on purpose).
   * "saved" when a saved Hem/Jobb/Annan address is selected. Keeps the Firestore address sync from re-selecting Hem.
   */
  placeChoice: "free" | "gps" | "saved" | null;
  onboardFocus: "place" | null;
  notifications: boolean;
  appNotifications: AppNotification[];
  search: string;
  serviceId: ServiceId | null;
  providerId: string | null;
  bookOffer: { name: string; price: number; priceType?: ServicePriceType } | null;
  setBookOffer: (offer: { name: string; price: number; priceType?: ServicePriceType } | null) => void;
  receiptId: string | null;
  mapMode: boolean;
  sort: SortKey;
  time: Slot | "anytime";
  area: string | null;
  listing: Listing | null;
  directory: Provider[];
  businessForm: BusinessForm | null;
  accountMode: "customer" | "business";
  idVerified: boolean;
  idMethod: string | null;
  idStatus: string | null;
  verifiedName: string | null;
  /** The first name the person gave at sign-up (users/{uid}.firstName). Null = not asked yet. */
  firstName: string | null;
  /** Own public card, other people's cards and the full names of paid bookings. Read from Firestore, never persisted. */
  myIdentity: PublicIdentity | null;
  identities: Record<string, PublicIdentity>;
  bookingParties: Record<string, BookingParties>;
  /** Server-derived from the ID check. Never set by the client. */
  ageBand: AgeBand;
  /** A newly created account must confirm that the person is at least 18. */
  needsAdultConfirmation: boolean;
  /** Open BankID right after the person signs in. Never persisted. */
  bankIdAfterLogin: boolean;
  /** BankID sheet shown over a pending booking or post (see runWithBankId). Never persisted. */
  bankIdGate: boolean;
  /** Local placeholder only. Never contains image data. */
  kycPending: { document: "passport" | "national-id" | "driving-licence"; submittedAt: string; reference: string } | null;
  markKycPending: (input: { document: "passport" | "national-id" | "driving-licence"; reference: string }) => void;
  wallet: WalletState;
  /** Money credited to this helper (payouts/ transfers, kr + ms). Used by the tax notice. Never persisted. */
  helperEarnings: HelperEarning[];
  /** Resolves true once the worker profile is saved in the cloud. */
  publishDemoBusiness: (listing: Listing) => Promise<boolean>;
  /** In memory only. A completed BankID collect can set this. Never persisted. */
  bankIdPersonalNumber: string | null;
  rememberBankIdNumber: (value: string | null) => void;
  profile: Profile;
  favorites: string[];
  addresses: SavedAddress[];
  /** "Senaste": addresses used before that are not saved as Hem/Jobb/Annan. Newest first, max 10. */
  recentAddresses: RecentAddress[];
  /** Normalized lines the user removed from Senaste, so backfill does not bring them back. */
  dismissedRecentAddresses: string[];
  /** Account the local Senaste list belongs to (null = used while signed out). */
  recentAddressesOwner: string | null;
  cards: PayCard[];
  cart: CartItem[];
  chats: Record<string, ChatMsg[]>;
  /** People the signed-in user has blocked (blocks/{me}_{them}). Their chats, offers and jobs are hidden. */
  blockedIds: string[];
  bookings: Booking[];
  invoices: VelioInvoice[];
  posted: PostedJob[];
  jobOffers: JobOffer[];
  acceptOffer: (id: string) => void;
  declineOffer: (id: string) => void;
  checkout: CheckoutDraft | null;
  checkoutOpen: boolean;
  /** Runs after an in-app payment succeeds. Not persisted. */
  checkoutAfter: (() => void) | null;
  openCheckout: (offerId: string) => void;
  closeCheckout: () => void;
  markJobDone: (jobId: string) => void;
  activeBookingId: string | null;
  toast: string | null;
  go: (screen: Screen, opts?: { replace?: boolean }) => void;
  goBack: () => void;
  openService: (serviceId: ServiceId) => void;
  openProvider: (providerId: string) => void;
  openThread: (peerKey: string, opts?: { accountId?: string }) => void;
  closeSheet: () => void;
  setSheet: (sheet: Sheet, context?: JobWizardContext) => void;
  /** Entry context for the current create-job wizard. Never persisted. */
  jobWizardContext: JobWizardContext | null;
  setSearch: (search: string) => void;
  setMapMode: (mapMode: boolean) => void;
  setSort: (sort: SortKey) => void;
  setTime: (time: Slot | "anytime") => void;
  setArea: (area: string | null) => void;
  showToast: (toast: string) => void;
  bootstrapAuth: () => Promise<void>;
  applyMe: (me: Extract<MeResponse, { authenticated: true }>, opts?: { keepPlace?: boolean }) => void;
  setAuthError: (error: string | null) => void;
  applyAccountFlags: (account: AccountDto) => void;
  loginWithProvider: (provider: AuthProvider) => Promise<void>;
  loginWithAccountId: (provider: AuthProvider, accountId: string) => Promise<void>;
  createAccount: (input: {
    provider: AuthProvider;
    name: string;
    email: string;
    phone: string;
    accountMode?: "customer" | "business";
  }) => Promise<boolean>;
  saveProfile: (profile?: Profile, changed?: "name" | "phone" | "email") => Promise<boolean>;
  refreshSync: () => Promise<void>;
  login: () => void;
  logout: () => void;
  removeBusiness: () => void;
  deleteAccount: () => void;
  allowLocation: () => Promise<void>;
  clearLocation: () => void;
  setNotifications: (notifications: boolean) => void;
  enableNotifications: () => Promise<"granted" | "denied" | "unsupported">;
  reconcileNotifications: () => void;
  pushNotification: (input: Omit<AppNotification, "id" | "createdAt" | "read"> & { id?: string; createdAt?: string; read?: boolean }) => void;
  markNotificationRead: (id: string) => void;
  openBookingFromNotification: (bookingId: string) => void;
  setProfile: (profile: Profile) => void;
  setAvatar: (avatar: string) => void;
  toggleFavorite: (providerId: string) => void;
  activeAddressId: string | null;
  addressOpen: boolean;
  openAddressSheet: () => void;
  closeAddressSheet: () => void;
  setupDraft: Record<string, unknown> | null;
  jobDraft: Record<string, unknown> | null;
  saveSetupDraft: (draft: Record<string, unknown> | null) => void;
  saveJobDraft: (draft: Record<string, unknown> | null) => void;
  addAddress: (input: { label: string; line: string; lat?: number; lng?: number }) => boolean;
  updateAddress: (id: string, input: { label: string; line: string; lat?: number; lng?: number }) => boolean;
  selectAddress: (id: string) => void;
  removeAddress: (id: string) => void;
  makePrimaryAddress: (id: string) => void;
  /** Remembers an address the user just used as a "Senaste" entry (skipped if it is a saved address). */
  rememberAddress: (input: { line: string; lat?: number; lng?: number }) => void;
  /** Uses a Senaste address as the current place (like a typed address). */
  useRecentAddress: (id: string) => void;
  /** Removes a Senaste address. */
  removeRecentAddress: (id: string) => void;
  /** Saves a Senaste address as Hem / Jobb / Annan. */
  saveRecentAddressAs: (id: string, label: string) => boolean;
  addCard: (card: PayCard) => void;
  addToCart: () => void;
  removeFromCart: (id: string) => void;
  checkoutCart: () => void;
  openChat: () => void;
  sendChat: (text: string) => void;
  appendChat: (providerId: string, message: ChatMsg) => void;
  answerRebook: (providerId: string, messageId: string, status: "accepted" | "declined") => void;
  confirmBook: (whenLabel: string, location?: string, note?: string) => void;
  openReceipt: (id: string) => void;
  rebook: (bookingId: string) => void;
  cancelActive: () => void;
  cancelBooking: (id: string) => void;
  completeActive: (rating: number, tip: number) => void;
  finishOnboard: (listing: Listing) => void;
  saveBusinessForm: (form: BusinessForm) => void;
  setAccountMode: (mode: "customer" | "business") => void;
  addPosted: (job: Omit<PostedJob, "id"> & { initialStatus?: "open" | "pending_review" }) => Promise<string | false>;
  removePosted: (jobId: string) => Promise<boolean>;
  updatePosted: (jobId: string, edit: PostedJobEdit) => Promise<boolean>;
  setProfileVisibility: (visibility: "public" | "private") => Promise<void>;
  setWorkerOnline: (online: boolean) => Promise<void>;
  /** Moves the worker's job area (centre + radius) and refreshes the job list. */
  setWorkArea: (input: { place: string; lat: number; lng: number; radiusKm: number }) => Promise<boolean>;
  /** Sends the worker's offer (a price is required) and opens the chat. Resolves true when the offer was sent. */
  takePostedJob: (job: PostedJob, amount?: number) => Promise<boolean>;
  answerTakeRequest: (peerKey: string, messageId: string, status: "accepted" | "declined") => void;
  submitReview: (rating: number, tip: number) => void;
};

const memoryStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

let toastTimer: ReturnType<typeof setTimeout> | undefined;

function clock() {
  return new Date().toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
}

function errorCodeOf(error: unknown) {
  return error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
}

function uid() {
  return crypto.randomUUID();
}

function jobsToPosted(jobs: JobDto[]): PostedJob[] {
  return jobs.map((job) => ({
    id: job.id,
    serviceId: job.serviceId as ServiceId,
    text: job.text,
    when: job.when,
    address: job.address,
    rate: job.rate,
    price: job.price,
    priceType: job.priceType,
    estHours: job.estHours,
    ownerId: job.ownerId,
    ownerName: job.ownerName,
  }));
}

/** Local demo thread when the sync API is unavailable (e.g. GitHub Pages). */
function localThreadSeed(providerId: string, booking?: Booking | null): ChatMsg[] {
  const provider = providerById(providerId);
  const service = provider ? serviceById(provider.serviceId) : null;
  const when = booking?.whenLabel ?? "Så snart som möjligt";
  const place = booking?.location ?? provider?.area ?? "Stockholm";
  const price = booking?.cost ?? provider?.price ?? 0;
  return [
    {
      id: uid(),
      from: "system",
      day: "Idag",
      time: clock(),
      text: "Bokning skapad",
      card: {
        kind: "request",
        service: service?.name ?? "Tjänst",
        when,
        place,
        price,
        status: booking?.status === "declined" ? "declined" : "accepted",
      },
    },
    {
      id: uid(),
      from: "system",
      time: clock(),
      text: "Skriv till varandra här. Endast ni två ser konversationen.",
    },
  ];
}

function applyConversations(
  conversations: ConversationDto[],
  chats: Record<string, ChatMsg[]>,
  peers: Record<string, PeerInfo>,
): {
  conversationByProvider: Record<string, string>;
  chats: Record<string, ChatMsg[]>;
  peers: Record<string, PeerInfo>;
} {
  const conversationByProvider: Record<string, string> = {};
  const nextChats = { ...chats };
  const nextPeers = { ...peers };
  for (const item of conversations) {
    const key = item.providerId || item.peerId;
    conversationByProvider[key] = item.id;
    nextPeers[key] = {
      id: item.peerId,
      name: item.peerName,
      providerId: item.providerId,
    };
    if (!nextChats[key]?.length && item.lastMessage) {
      nextChats[key] = [
        {
          id: `preview-${item.id}`,
          from: "them",
          text: previewMessageText(item.lastMessage),
          time: new Date(item.lastAt).toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" }),
        },
      ];
    }
  }
  return { conversationByProvider, chats: nextChats, peers: nextPeers };
}

let locationRequest = 0;

export const useVelio = create<VelioState>()(
  persist(
    (set, get) => ({
      screen: "home",
      navStack: [],
      sheet: null,
      sheetParked: false,
      bookOffer: null,
      setBookOffer: (bookOffer) => set({ bookOffer, sheet: "book" }),
      loggedIn: false,
      loginIntro: false,
      loginOpen: null,
      openLogin: (start = "methods") => set({ loginOpen: start, sheet: null }),
      closeLogin: () => set({ loginOpen: null, authError: null }),
      startBankId: () => {
        if (get().loggedIn) set({ sheet: "bankid", bankIdAfterLogin: false });
        else set({ bankIdAfterLogin: true, loginOpen: "methods", sheet: null });
      },
      authReady: false,
      authError: null,
      accountId: null,
      authProvider: null,
      conversationByProvider: {},
      peers: {},
      chatJobs: {},
      locationOn: false,
      userLocation: null,
      locationBusy: false,
      locationError: null,
      locationFailure: null,
      placeChoice: null,
      onboardFocus: null,
      notifications: false,
      appNotifications: seedNotifications,
      search: "",
      serviceId: null,
      providerId: null,
      receiptId: null,
      mapMode: false,
      sort: "best",
      time: "anytime",
      area: null,
      listing: null,
      directory: [],
      businessForm: null,
      accountMode: "customer",
      idVerified: false,
      idMethod: null,
      idStatus: null,
      verifiedName: null,
      firstName: null,
      myIdentity: null,
      identities: {},
      bookingParties: {},
      ageBand: null,
      needsAdultConfirmation: false,
      bankIdAfterLogin: false,
      bankIdGate: false,
      kycPending: null,
      wallet: emptyWallet(),
                      helperEarnings: [],
      bankIdPersonalNumber: null,
      profile: {
        name: "",
        phone: "",
        email: "",
      },
      favorites: [],
      addresses: [],
      recentAddresses: [],
      dismissedRecentAddresses: [],
      recentAddressesOwner: null,
      activeAddressId: null,
      addressOpen: false,
      setupDraft: null,
      jobDraft: null,
      cards: [],
      cart: seedCart,
      chats: {},
      blockedIds: [],
      bookings: seedBookings,
      invoices: [],
      posted: [],
      jobOffers: [],
      checkout: null,
      checkoutOpen: false,
      checkoutAfter: null,
      activeBookingId: null,
      toast: null,
      go: (screen, opts) => {
        const current = get().screen;
        const tabRoot = screen === "home" || screen === "inbox" || screen === "profile";
        const replace = Boolean(opts?.replace) || tabRoot;
        const navStack =
          replace || screen === current
            ? []
            : [...get().navStack.filter((item) => item !== screen), current].slice(-16);
        // If the address page is opened while a sheet (for example "Beskriv ditt jobb") is open,
        // keep that sheet in state but hidden, so Tillbaka brings it back with the draft intact.
        const parkUnderAddresses =
          screen === "addresses" && Boolean(get().sheet) && !replace && screen !== current;
        const stillParked = get().sheetParked && screen === "addresses";
        const parked = parkUnderAddresses || stillParked;
        set({
          screen,
          navStack,
          // Always leave chat/provider sheets when switching tabs so Meddelanden shows the list.
          sheet: parked ? get().sheet : null,
          sheetParked: parked,
          mapMode: screen === "service" ? get().mapMode : false,
        });
      },
      goBack: () => {
        const stack = [...get().navStack];
        const prev = stack.pop() ?? "home";
        const restoreSheet = get().sheetParked && get().screen === "addresses" ? get().sheet : null;
        set({
          screen: prev,
          navStack: stack,
          sheet: restoreSheet,
          sheetParked: false,
          mapMode: false,
        });
      },
      openService: (serviceId) => {
        const current = get().screen;
        const navStack =
          current === "service"
            ? get().navStack
            : [...get().navStack.filter((item) => item !== "service"), current].slice(-16);
        set({
          serviceId,
          screen: "service",
          navStack,
          sheet: null,
          mapMode: false,
          area: null,
          sort: "best",
          time: "anytime",
        });
      },
      openProvider: (providerId) => set({ providerId, sheet: "provider" }),
      openThread: (peerKey, opts) => {
        if (isCloudActive()) {
          set({ providerId: peerKey, sheet: "chat", screen: get().screen === "inbox" ? "inbox" : get().screen });
          return;
        }
        const marketplace = providerById(peerKey);
        const booking =
          get().bookings.find((item) => item.providerId === peerKey && item.status !== "done" && item.status !== "declined") ??
          get().bookings.find((item) => item.providerId === peerKey) ??
          null;
        // Always open the sheet locally first — Pages has no chat API.
        if (!(get().chats[peerKey]?.length) && marketplace) {
          set({
            providerId: peerKey,
            sheet: "chat",
            screen: get().screen === "inbox" ? "inbox" : get().screen,
            chats: {
              ...get().chats,
              [peerKey]: localThreadSeed(peerKey, booking),
            },
          });
        } else {
          set({ providerId: peerKey, sheet: "chat", screen: get().screen === "inbox" ? "inbox" : get().screen });
        }
        void (async () => {
          const opened = await openConversation(
            opts?.accountId
              ? { accountId: opts.accountId }
              : marketplace
                ? { providerId: peerKey }
                : { accountId: peerKey },
          );
          if (!opened) {
            // Static / offline: keep the local thread — never toast a failure for marketplace chats.
            if (!(get().chats[peerKey]?.length)) {
              const seed = marketplace
                ? localThreadSeed(peerKey, booking)
                : [
                    {
                      id: uid(),
                      from: "them" as const,
                      time: clock(),
                      text: "Hej! Skriv ett meddelande så svarar jag här.",
                    },
                  ];
              set({ chats: { ...get().chats, [peerKey]: seed } });
            }
            return;
          }
          const threadKey = opened.threadKey || peerKey;
          const messages = await fetchMessages(opened.conversationId);
          const existing = get().chats[threadKey] ?? [];
          set({
            providerId: threadKey,
            conversationByProvider: {
              ...get().conversationByProvider,
              [threadKey]: opened.conversationId,
            },
            peers: {
              ...get().peers,
              [threadKey]: {
                id: opened.peer.id,
                name: opened.peer.name,
                providerId: opened.peer.providerId,
              },
            },
            chats: {
              ...get().chats,
              // Don't replace a non-empty local thread with an empty remote result.
              [threadKey]: messages.length ? mapSyncedMessages(messages) : existing.length ? existing : localThreadSeed(threadKey, booking),
            },
          });
        })();
      },
      closeSheet: () => set({ sheet: null, sheetParked: false }),
      jobWizardContext: null,
      setSheet: (sheet, context) => {
        if (sheet === "job") {
          set({ sheet, jobWizardContext: resolveJobWizardContext(context, { screen: get().screen, serviceId: get().serviceId }) });
          return;
        }
        set({ sheet });
      },
      setSearch: (search) => set({ search }),
      setMapMode: (mapMode) => set({ mapMode }),
      setSort: (sort) => set({ sort, sheet: null }),
      setTime: (time) => set({ time }),
      setArea: (area) => set({ area }),
      showToast: (toast) => {
        if (/bankid-användare|inloggad med/i.test(toast)) return;
        // Unexpected failures open the friendly error popup instead of a small toast (VE-20).
        if (routeToast(toast)) return;
        if (toastTimer) clearTimeout(toastTimer);
        set({ toast });
        toastTimer = setTimeout(() => set({ toast: null }), 2600);
      },
      bootstrapAuth: async () => {
        try {
          const { authErrorSv, authReady, consumeRedirect, redirectMissMessage, takeRedirectMiss, watchAuth, warmAuthPopup } = await import("@/lib/firebase/auth");
          warmAuthPopup();
          const { ensureAccount, startCloudSession, startGuestSession, stopCloudSession } = await import("@/lib/firebase/cloud");
          await authReady();
          try {
            await consumeRedirect();
          } catch (error) {
            set({ authError: authErrorSv(error) });
          }
          await new Promise<void>((resolve) => {
            let first = true;
            watchAuth((user) => {
              void (async () => {
                try {
                  if (!user) {
                    stopCloudSession();
                    setProviders([]);
                    set({ ageBand: null, needsAdultConfirmation: false });
                    const missedRedirect = takeRedirectMiss();
                    set({
                      loggedIn: false,
                      authReady: true,
                      ...(missedRedirect ? { authError: redirectMissMessage } : {}),
                      accountId: null,
                      authProvider: null,
                      directory: [],
                      posted: [],
                      jobOffers: [],
                      chats: {},
                      peers: {},
                      conversationByProvider: {},
                      addresses: [],
                      recentAddresses: [],
                      dismissedRecentAddresses: [],
                      recentAddressesOwner: null,
                      wallet: emptyWallet(),
                      helperEarnings: [],
                      listing: null,
                      accountMode: "customer",
                    });
                    // Visitors may browse published helpers without an account.
                    startGuestSession();
                    return;
                  }
                  const displayName = await ensureAccount(user);
                  startCloudSession(user.uid);
                  // iOS app: push permission, device registration, and taps that open the right chat.
                  void Promise.all([import("@/lib/velio/push"), import("@/lib/velio/notification-nav")]).then(
                    ([{ startNativePush }, { openNotification }]) =>
                      startNativePush(user.uid, (data) => openNotification(user.uid, data)),
                  );
                  // Never the Google name or the mailbox prefix: the name comes from the first name the person gave.
                  const name = firstNameOf(displayName);
                  set({
                    loggedIn: true,
                    authReady: true,
                    authError: null,
                    accountId: user.uid,
                    authProvider: user.providerData[0]?.providerId ?? "password",
                    profile: {
                      name: name || get().profile.name,
                      email: contactEmail(user.email) || user.providerData.map((p) => contactEmail(p.email)).find(Boolean) || get().profile.email,
                      phone: get().profile.phone,
                      avatar: get().profile.avatar,
                    },
                  });
                } catch (error) {
                  const { authErrorSv, signOutFirebase } = await import("@/lib/firebase/auth");
                  const { stopCloudSession } = await import("@/lib/firebase/cloud");
                  stopCloudSession();
                  try {
                    await signOutFirebase();
                  } catch {
                    /* Already signed out. */
                  }
                  set({
                    authReady: true,
                    authError: authErrorSv(error),
                    loggedIn: false,
                    accountId: null,
                  });
                } finally {
                  if (first) {
                    first = false;
                    resolve();
                  }
                }
              })();
            });
          });
        } catch {
          set({
            authReady: true,
            authError: "Kunde inte nå inloggningen just nu.",
            loggedIn: false,
          });
        }
      },
      setAuthError: (error) => set({ authError: error }),
      applyAccountFlags: (account) => {
        set({
          // Background account flags never switch the mode; keep the current one.
          accountMode: get().accountMode,
          idVerified: Boolean(account.idVerified),
          idMethod: account.idMethod ?? null,
          profile: {
            name: publicDisplayName(account.name),
            phone: account.phone || get().profile.phone,
            email: account.email,
            avatar: get().profile.avatar,
          },
        });
      },
      applyMe: (me, opts) => {
        const wasLoggedIn = get().loggedIn;
        const keepPlace = Boolean(opts?.keepPlace);
        const own = ownBusiness({ accountId: me.account.id, directory: get().directory, loggedIn: true });
        // Login/sync never moves the person between customer and arbetsläget. The mode is decided by the startup
        // decision (customer Hem unless a valid recent resume kept arbetsläget) and by explicit user actions.
        const accountMode = get().accountMode;
        // Always keep local threads so Meddelanden doesn't wipe chats on login/sync.
        const mapped = applyConversations(me.conversations, get().chats, get().peers);
        set({
          authError: null,
          loggedIn: true,
          loginIntro: true,
          sheet: keepPlace ? get().sheet : null,
          screen: keepPlace || wasLoggedIn ? get().screen : "home",
          accountId: me.account.id,
          authProvider: me.account.provider,
          profile: {
            name:
              publicDisplayName(me.account.name) ||
              publicDisplayName(get().profile.name) ||
              publicDisplayName(own?.name) ||
              publicDisplayName(get().listing?.title) ||
              publicDisplayName(own?.title),
            phone: me.account.phone || get().profile.phone,
            email: contactEmail(me.account.email) || contactEmail(get().profile.email),
            avatar: get().profile.avatar,
          },
          accountMode,
          idVerified: own?.demo ? false : Boolean(me.account.idVerified) || Boolean(own) || get().idVerified,
          idMethod: own?.demo ? "demo" : me.account.idMethod ?? get().idMethod,
          posted: isStaticHost() ? get().posted : jobsToPosted(me.jobs),
          conversationByProvider: {
            ...get().conversationByProvider,
            ...mapped.conversationByProvider,
          },
          chats: mapped.chats,
          peers: mapped.peers,
          listing: own
            ? {
                serviceId: own.serviceId,
                serviceIds: own.serviceIds,
                otherTrade: own.otherTrade,
                title: own.title,
                desc: own.about,
                price: own.price,
                experience: own.experience,
                photos: own.photos,
                offers: own.offers,
                includes: own.includes,
                qualifications: own.qualifications,
                extras: own.extras,
                areas: own.areas,
              }
            : get().listing,
          ...(keepPlace || wasLoggedIn
            ? {}
            : {
                cart: [],
                cards: get().cards.length ? get().cards : [],
                activeBookingId: null,
                businessForm: null,
              }),
        });
        if (accountMode === "business") {
          void import("@/lib/velio/local-auth").then(({ isStaticHost, localSetAccountMode }) => {
            if (isStaticHost()) localSetAccountMode("business");
          });
        }
      },
      loginWithAccountId: async (provider, accountId) => {
        const me = await loginWithAccount(provider, accountId);
        if (!me.authenticated) {
          set({
            authError: "Inloggningen kunde inte slutföras. Försök igen.",
            loggedIn: false,
          });
          return;
        }
        get().applyMe(me);
      },
      createAccount: async (input) => {
        const me = await createAccountRemote(input);
        if (!me.authenticated) {
          set({
            authError: "Kontot kunde inte skapas. Försök igen.",
            loggedIn: false,
          });
          return false;
        }
        get().applyMe(me);
        return true;
      },
      loginWithProvider: async (provider) => {
        const { listAccountsRemote } = await import("@/lib/velio/auth-api");
        const accounts = await listAccountsRemote(provider);
        if (!accounts[0]) {
          set({ authError: "Inga konton hittades för den metoden. Skapa ett nytt konto." });
          return;
        }
        await get().loginWithAccountId(provider, accounts[0].id);
      },
      saveProfile: async (nextProfile, changed) => {
        const profile = nextProfile ?? get().profile;
        set({ profile: { ...profile, avatar: profile.avatar ?? get().profile.avatar } });
        if (isCloudActive()) {
          try {
            const { saveAccountProfile } = await import("@/lib/firebase/cloud");
            await saveAccountProfile({ name: profile.name, email: profile.email, phone: profile.phone, changed });
          } catch (error) {
            const { cloudErrorSv } = await import("@/lib/firebase/cloud");
            get().showToast(cloudErrorSv(error));
            return false;
          }
        }
        const { isStaticHost, localUpdateAccount } = await import("@/lib/velio/local-auth");
        const syncDirectoryName = () => {
          const own = ownBusiness({ accountId: get().accountId, directory: get().directory, loggedIn: true });
          if (!own) return;
          const directory = get().directory.map((item) =>
            item.id === own.id ? { ...item, name: profile.name || item.name, initials: initialsOf(profile.name || item.name) || item.initials } : item,
          );
          syncDirectory(directory);
          set({ directory });
        };
        if (typeof window !== "undefined" && isStaticHost()) {
          localUpdateAccount({ name: profile.name, email: profile.email, phone: profile.phone });
          syncDirectoryName();
          return true;
        }
        const saved = await updateProfileRemote({
          name: profile.name,
          email: profile.email,
          phone: profile.phone,
          accountMode: get().accountMode,
        });
        if (!saved) {
          syncDirectoryName();
          return true;
        }
        set({
          profile: {
            name: saved.name,
            email: saved.email,
            phone: saved.phone,
            avatar: get().profile.avatar,
          },
          // Saving the profile never switches customer <-> arbetslaget.
          accountMode: get().accountMode,
        });
        syncDirectoryName();
        return true;
      },
      refreshSync: async () => {
        if (!get().loggedIn || isCloudActive() || isStaticHost()) return;
        const me = await fetchMe();
        if (!me.authenticated) return;
        const mapped = applyConversations(me.conversations, get().chats, get().peers);
        const nextChats = { ...mapped.chats };
        const activeProvider = get().providerId;
        const activeConversation = activeProvider ? mapped.conversationByProvider[activeProvider] : null;
        if (activeConversation && get().sheet === "chat" && activeProvider) {
          const messages = await fetchMessages(activeConversation);
          nextChats[activeProvider] = mapSyncedMessages(messages);
        }
        set({
          posted: isStaticHost() ? get().posted : jobsToPosted(me.jobs),
          conversationByProvider: mapped.conversationByProvider,
          chats: nextChats,
          peers: mapped.peers,
          profile: {
            name: publicDisplayName(me.account.name) || publicDisplayName(get().profile.name),
            phone: me.account.phone || get().profile.phone,
            email: contactEmail(me.account.email) || contactEmail(get().profile.email),
            avatar: get().profile.avatar,
          },
          // Background refresh never switches customer <-> arbetslaget.
          accountMode: get().accountMode,
          idVerified: Boolean(me.account.idVerified),
          idMethod: me.account.idMethod ?? null,
        });
      },
      login: () => {
        set({ screen: "profile", sheet: null });
      },
      logout: () => {
        void (async () => {
          const { stopCloudSession } = await import("@/lib/firebase/cloud");
          const { signOutFirebase } = await import("@/lib/firebase/auth");
          const { stopNativePush } = await import("@/lib/velio/push");
          await stopNativePush();
          stopCloudSession();
          await signOutFirebase();
        })();
        setProviders([]);
        set({
          loggedIn: false,
          authError: null,
          screen: "home",
          sheet: null,
          accountId: null,
          authProvider: null,
          conversationByProvider: {},
          peers: {},
          chats: {},
          bookings: [],
          invoices: [],
          cart: [],
          posted: [],
          jobOffers: [],
          directory: [],
          cards: [],
          appNotifications: [],
          activeBookingId: null,
          listing: null,
          businessForm: null,
          accountMode: "customer",
          idVerified: false,
          ageBand: null,
          needsAdultConfirmation: false,
          idMethod: null,
        });
      },
      removeBusiness: () => {
        setPreferCustomer(true);
        void import("@/lib/firebase/cloud").then(({ deleteWorkerProfile, cloudErrorSv }) =>
          deleteWorkerProfile().catch((error: unknown) => get().showToast(cloudErrorSv(error))),
        );
        const own = ownBusiness({ accountId: get().accountId, directory: get().directory, loggedIn: true });
        const directory = own ? get().directory.filter((item) => item.id !== own.id) : get().directory;
        syncDirectory(directory);
        set({
          directory,
          listing: null,
          businessForm: null,
          accountMode: "customer",
          providerId: null,
          sheet: null,
          favorites: own ? get().favorites.filter((id) => id !== own.id) : get().favorites,
        });
        if (typeof window !== "undefined" && isStaticHost()) localSetAccountMode("customer");
        get().showToast("VELIO Business är borttaget");
      },
      deleteAccount: () => {
        const accountId = get().accountId;
        const own = ownBusiness({ accountId, directory: get().directory, loggedIn: true });
        const directory = own ? get().directory.filter((item) => item.id !== own.id) : get().directory;
        syncDirectory(directory);
        void (async () => {
          try {
            const { deleteMyCloudData, stopCloudSession } = await import("@/lib/firebase/cloud");
            const { deleteSignedInUser } = await import("@/lib/firebase/auth");
            const { stopNativePush } = await import("@/lib/velio/push");
            await stopNativePush();
            await deleteMyCloudData();
            stopCloudSession();
            await deleteSignedInUser();
          } catch (error) {
            const { cloudErrorSv } = await import("@/lib/firebase/cloud");
            get().showToast(cloudErrorSv(error));
          }
        })();
        set({
          loggedIn: false,
          authError: null,
          screen: "home",
          sheet: null,
          accountId: null,
          authProvider: null,
          conversationByProvider: {},
          peers: {},
          chats: {},
          bookings: [],
          invoices: [],
          cart: [],
          posted: [],
          jobOffers: [],
          cards: [],
          appNotifications: [],
          activeBookingId: null,
          directory,
          listing: null,
          businessForm: null,
          accountMode: "customer",
          idVerified: false,
          ageBand: null,
          needsAdultConfirmation: false,
          idMethod: null,
          profile: { name: "", phone: "", email: "" },
          favorites: [],
          addresses: [],
          recentAddresses: [],
          dismissedRecentAddresses: [],
          recentAddressesOwner: null,
          activeAddressId: null,
        });
      },
      allowLocation: async () => {
        const request = ++locationRequest;
        set({ locationBusy: true, locationError: null });
        try {
          const userLocation = await resolveCurrentLocation();
          if (request !== locationRequest) return;
          set({
            locationOn: true,
            userLocation,
            locationBusy: false,
            locationError: null,
            locationFailure: null,
            placeChoice: "gps",
            addressOpen: false,
            activeAddressId: null,
          });
          get().showToast(`Plats: ${userLocation.label}`);
          get().rememberAddress({ line: userLocation.label, lat: userLocation.lat, lng: userLocation.lng });
        } catch (error) {
          if (request !== locationRequest) return;
          set({ locationBusy: false, locationError: locationErrorSv(error), locationFailure: locationFailure(error), addressOpen: true });
        }
      },
      clearLocation: () => {
        locationRequest += 1;
        set({ locationOn: false, userLocation: null, locationError: null, locationFailure: null, locationBusy: false, addressOpen: false, placeChoice: null });
        get().showToast("Platsdelning avstängd");
      },
      setNotifications: (notifications) => {
        set({ notifications });
      },
      reconcileNotifications: () => {
        const allowed = typeof Notification !== "undefined" && Notification.permission === "granted";
        if (get().notifications && !allowed) set({ notifications: false });
      },
      enableNotifications: async () => {
        if (typeof Notification === "undefined" || typeof Notification.requestPermission !== "function") {
          set({ notifications: false });
          return "unsupported";
        }
        let permission = Notification.permission;
        if (permission !== "granted") {
          try {
            permission = await Notification.requestPermission();
          } catch {
            set({ notifications: false });
            return "unsupported";
          }
        }
        if (permission !== "granted") {
          set({ notifications: false });
          return "denied";
        }
        set({ notifications: true });
        try {
          const shown = new Notification("VELIO", { body: "Notifikationer är på." });
          window.setTimeout(() => shown.close(), 6000);
        } catch {
          // Permission is on even if this browser cannot show a banner.
        }
        return "granted";
      },
      pushNotification: (input) => {
        if (!get().notifications && input.kind !== "info") {
          // Preference off still keeps booking status events visible in-app.
        }
        const note: AppNotification = {
          id: input.id ?? uid(),
          kind: input.kind,
          title: input.title,
          body: input.body,
          bookingId: input.bookingId,
          createdAt: input.createdAt ?? new Date().toISOString(),
          read: input.read ?? false,
        };
        set({ appNotifications: [note, ...get().appNotifications] });
      },
      markNotificationRead: (id) => {
        const owner = get().accountId;
        if (owner && (id.startsWith("job-reminder-") || id.startsWith("mission-stale-"))) {
          void Promise.all([import("@/lib/firebase/client"), import("firebase/firestore")])
            .then(([{ firebaseDb }, { doc, updateDoc }]) => updateDoc(doc(firebaseDb(), "users", owner, "notifications", id), { read: true }))
            .catch(() => undefined);
        }
        set({
          appNotifications: get().appNotifications.map((item) => (item.id === id ? { ...item, read: true } : item)),
        });
      },
      openBookingFromNotification: (bookingId) => {
        const booking = get().bookings.find((item) => item.id === bookingId);
        if (!booking) {
          get().showToast("Bokningen hittades inte");
          return;
        }
        const unread = get().appNotifications.find((item) => item.bookingId === bookingId && !item.read);
        if (unread) get().markNotificationRead(unread.id);
        // Stay on the screen the receipt was opened from (Notiser), so Tillbaka returns there.
        set({
          sheet: "receipt",
          receiptId: bookingId,
          activeBookingId: bookingId,
        });
      },
      setProfile: (profile) => {
        set({ profile: { ...profile, avatar: profile.avatar ?? get().profile.avatar } });
      },
      setAvatar: (avatar) => {
        set({ profile: { ...get().profile, avatar } });
        if (get().loggedIn && isCloudActive() && avatar.startsWith("data:")) {
          void (async () => {
            try {
              const { compressDataUrl } = await import("@/lib/velio/image");
              const { saveCloudPhotos } = await import("@/lib/firebase/cloud");
              const { MODERATION_NOTICE } = await import("@/lib/velio/moderation");
              const small = await compressDataUrl(avatar, 100_000, 480);
              if (!small) throw new Error("too large");
              try {
                await saveCloudPhotos({ avatar: small });
              } catch (error) {
                const text = error instanceof Error ? error.message : "";
                if (text === MODERATION_NOTICE || text === "Granskas – publiceras snart") {
                  set({ profile: { ...get().profile, avatar: "" } });
                  set({ directory: get().directory.map((item) => item.id !== get().accountId ? item : { ...item, photo: undefined }) });
                  get().showToast(text);
                  return;
                }
                throw error;
              }
              get().showToast("Profilbilden är sparad");
            } catch {
              get().showToast("Profilbilden visas här men kunde inte sparas på servern ännu");
            }
          })();
        }
        const own = ownBusiness({ accountId: get().accountId, directory: get().directory, loggedIn: get().loggedIn });
        if (!own) return;
        const directory = get().directory.map((item) => (item.id === own.id ? { ...item, photo: avatar } : item));
        syncDirectory(directory);
        set({ directory });
      },
      toggleFavorite: (providerId) => {
        const current = get().favorites;
        const saved = current.includes(providerId);
        set({ favorites: saved ? current.filter((id) => id !== providerId) : [providerId, ...current] });
        get().showToast(saved ? "Borttagen från favoriter" : "Sparad i favoriter");
      },
      addAddress: ({ label, line, lat, lng }) => {
        const nextLine = line.trim();
        const nextLabel = label.trim() || "Hem";
        if (nextLine.length < 3) return false;
        const addresses = get().addresses;
        // Saving an address that is in Senaste moves it up to the saved addresses.
        const savedKey = normalizeAddressLine(nextLine);
        if (get().recentAddresses.some((item) => normalizeAddressLine(item.line) === savedKey)) {
          set({
            recentAddresses: get().recentAddresses.filter((item) => normalizeAddressLine(item.line) !== savedKey),
            dismissedRecentAddresses: get().dismissedRecentAddresses.filter((item) => normalizeAddressLine(item) !== savedKey),
          });
          if (get().loggedIn && isCloudActive()) {
            void import("@/lib/firebase/cloud").then(({ saveCloudRecentAddresses }) => saveCloudRecentAddresses().catch(() => undefined));
          }
        }
        if (addresses.some((item) => item.line.toLowerCase() === nextLine.toLowerCase())) {
          get().showToast("Adressen finns redan");
          return false;
        }
        if (isCloudActive()) {
          const isDefault = addresses.length === 0;
          void import("@/lib/firebase/cloud").then(({ createCloudAddress, cloudErrorSv }) =>
            createCloudAddress({ label: nextLabel, line: nextLine, lat, lng, isDefault })
              .then(() => get().showToast("Adressen är sparad"))
              .catch((error: unknown) => get().showToast(cloudErrorSv(error))),
          );
          return true;
        }
        const id = uid();
        const item = { id, label: nextLabel, line: nextLine, primary: addresses.length === 0, lat, lng };
        set({
          addresses: [...addresses, item],
          activeAddressId: get().activeAddressId ?? id,
          ...(lat != null && lng != null && !get().activeAddressId
            ? { locationOn: true, userLocation: { lat, lng, label: nextLine, accuracy: null } }
            : {}),
        });
        get().showToast("Adressen är sparad");
        return true;
      },
      updateAddress: (id, { label, line, lat, lng }) => {
        const nextLine = line.trim();
        const nextLabel = label.trim() || "Hem";
        if (nextLine.length < 3) return false;
        if (isCloudActive()) {
          void import("@/lib/firebase/cloud").then(({ updateCloudAddress, cloudErrorSv }) =>
            updateCloudAddress(id, { label: nextLabel, line: nextLine, lat, lng })
              .then(() => get().showToast("Adressen är uppdaterad"))
              .catch((error: unknown) => get().showToast(cloudErrorSv(error))),
          );
          return true;
        }
        const addresses = get().addresses.map((item) =>
          item.id === id ? { ...item, label: nextLabel, line: nextLine, lat, lng } : item,
        );
        const active = get().activeAddressId === id;
        set({
          addresses,
          ...(active && lat != null && lng != null
            ? { locationOn: true, userLocation: { lat, lng, label: nextLine, accuracy: null } }
            : {}),
        });
        get().showToast("Adressen är uppdaterad");
        return true;
      },
      selectAddress: (id) => {
        const item = get().addresses.find((address) => address.id === id);
        if (!item) return;
        const apply = (lat: number, lng: number) => {
          if (get().activeAddressId !== id) return;
          set({
            locationOn: true,
            locationError: null,
            userLocation: { lat, lng, label: item.line, accuracy: null },
            addresses: get().addresses.map((address) => (address.id === id ? { ...address, lat, lng } : address)),
          });
        };
        set({
          activeAddressId: id,
          placeChoice: "saved",
          addressOpen: false,
          locationError: null,
          ...(item.lat != null && item.lng != null
            ? { locationOn: true, userLocation: { lat: item.lat, lng: item.lng, label: item.line, accuracy: null } }
            : {}),
        });
        get().showToast(`${item.label} är vald`);
        if (item.lat != null && item.lng != null) return;
        void locateAddress(item.line).then((point) => {
          if (!point) {
            const text = item.line.toLowerCase();
            const district = Object.keys(areaCoords).find((name) => name !== "Stockholm" && text.includes(name.toLowerCase()));
            const user = get().userLocation;
            const fallback = district ? areaCoords[district] : user ? { lat: user.lat, lng: user.lng } : null;
            if (!fallback || get().activeAddressId !== id) return;
            apply(fallback.lat, fallback.lng);
            return;
          }
          apply(point.lat, point.lng);
          if (!isCloudActive()) return;
          void import("@/lib/firebase/cloud").then(({ updateCloudAddress }) =>
            updateCloudAddress(id, { label: item.label, line: item.line, lat: point.lat, lng: point.lng }).catch(() => undefined),
          );
        });
      },
      removeAddress: (id) => {
        if (isCloudActive()) {
          void import("@/lib/firebase/cloud").then(({ deleteCloudAddress, cloudErrorSv }) =>
            deleteCloudAddress(id)
              .then(() => get().showToast("Adressen är borttagen"))
              .catch((error: unknown) => get().showToast(cloudErrorSv(error))),
          );
          return;
        }
        const addresses = get().addresses.filter((item) => item.id !== id);
        if (addresses.length && !addresses.some((item) => item.primary)) addresses[0] = { ...addresses[0], primary: true };
        const activeGone = get().activeAddressId === id;
        const nextActive = activeGone ? addresses.find((item) => item.primary)?.id ?? addresses[0]?.id ?? null : get().activeAddressId;
        const chosen = addresses.find((item) => item.id === nextActive);
        set({
          addresses,
          activeAddressId: nextActive,
          ...(activeGone
            ? chosen?.lat != null && chosen.lng != null
              ? { userLocation: { lat: chosen.lat, lng: chosen.lng, label: chosen.line, accuracy: null }, locationOn: true }
              : { userLocation: null, locationOn: false }
            : {}),
        });
        get().showToast("Adressen är borttagen");
      },
      makePrimaryAddress: (id) => {
        if (isCloudActive()) {
          void import("@/lib/firebase/cloud").then(({ makeCloudDefaultAddress, cloudErrorSv }) =>
            makeCloudDefaultAddress(id)
              .then(() => get().showToast("Standardadress sparad"))
              .catch((error: unknown) => get().showToast(cloudErrorSv(error))),
          );
          return;
        }
        set({ addresses: get().addresses.map((item) => ({ ...item, primary: item.id === id })) });
        get().showToast("Standardadress sparad");
      },
      rememberAddress: (input) => {
        const savedLines = get().addresses.map((item) => item.line);
        const result = rememberRecentAddress(get().recentAddresses, input, {
          savedLines,
          dismissed: get().dismissedRecentAddresses,
        });
        if (!result.changed) return;
        set({
          recentAddresses: result.items,
          dismissedRecentAddresses: result.dismissed,
          recentAddressesOwner: get().accountId ?? get().recentAddressesOwner,
        });
        if (get().loggedIn && isCloudActive()) {
          void import("@/lib/firebase/cloud").then(({ saveCloudRecentAddresses }) => saveCloudRecentAddresses().catch(() => undefined));
        }
      },
      useRecentAddress: (id) => {
        const item = get().recentAddresses.find((recent) => recent.id === id);
        if (!item) return;
        const apply = (lat: number, lng: number) => {
          if (!get().recentAddresses.some((recent) => recent.id === id)) return;
          set({ locationOn: true, locationError: null, activeAddressId: null, placeChoice: "free", addressOpen: false, userLocation: { lat, lng, label: item.line, accuracy: null } });
        };
        get().showToast("Adressen är vald");
        if (item.lat != null && item.lng != null) {
          apply(item.lat, item.lng);
        } else {
          set({ activeAddressId: null, placeChoice: "free", addressOpen: false });
          void locateAddress(item.line).then((point) => {
            if (point) apply(point.lat, point.lng);
            else get().showToast("Hittade inte adressen på kartan");
          });
        }
        get().rememberAddress({ line: item.line, lat: item.lat, lng: item.lng });
      },
      removeRecentAddress: (id) => {
        const next = dismissRecentAddress(get().recentAddresses, id, get().dismissedRecentAddresses);
        set({ recentAddresses: next.items, dismissedRecentAddresses: next.dismissed, recentAddressesOwner: get().accountId ?? get().recentAddressesOwner });
        get().showToast("Adressen är borttagen");
        if (get().loggedIn && isCloudActive()) {
          void import("@/lib/firebase/cloud").then(({ saveCloudRecentAddresses }) => saveCloudRecentAddresses().catch(() => undefined));
        }
      },
      saveRecentAddressAs: (id, label) => {
        const item = get().recentAddresses.find((recent) => recent.id === id);
        if (!item) return false;
        const ok = get().addAddress({ label, line: item.line, lat: item.lat, lng: item.lng });
        if (!ok) return false;
        const key = normalizeAddressLine(item.line);
        set({
          recentAddresses: get().recentAddresses.filter((recent) => normalizeAddressLine(recent.line) !== key),
          dismissedRecentAddresses: get().dismissedRecentAddresses.filter((line) => normalizeAddressLine(line) !== key),
        });
        if (get().loggedIn && isCloudActive()) {
          void import("@/lib/firebase/cloud").then(({ saveCloudRecentAddresses }) => saveCloudRecentAddresses().catch(() => undefined));
        }
        return true;
      },
      openAddressSheet: () => set({ addressOpen: true }),
      closeAddressSheet: () => set({ addressOpen: false }),
      saveSetupDraft: (setupDraft) => set({ setupDraft }),
      saveJobDraft: (jobDraft) => set({ jobDraft }),
      addCard: (card) => set({ cards: [...get().cards, card] }),
      addToCart: () => {
        const { providerId, cart } = get();
        const provider = providerById(providerId);
        if (!provider) return;
        if (cart.some((item) => item.providerId === provider.id)) {
          get().showToast("Redan i kundvagnen");
          return;
        }
        set({
          cart: [...cart, { id: uid(), serviceId: provider.serviceId, providerId: provider.id }],
        });
        get().showToast("Tillagd i kundvagnen");
      },
      removeFromCart: (id) => set({ cart: get().cart.filter((item) => item.id !== id) }),
      checkoutCart: () => {
        const { cart, bookings } = get();
        if (!cart.length) return;
        const created: Booking[] = cart.map((item) => {
          const provider = providers.find((entry) => entry.id === item.providerId);
          return {
            id: uid(),
            serviceId: item.serviceId,
            providerId: item.providerId,
            whenLabel: "Så snart som möjligt",
            cost: provider?.price ?? 0,
            holdKr: provider?.price ?? 0,
            tip: null,
            location: provider?.area ?? "Stockholm",
            rating: null,
            status: "requested",
          };
        });
        set({ cart: [], bookings: [...created, ...bookings], sheet: "request", activeBookingId: created[0]?.id ?? null, screen: "history" });
        get().showToast("Förfrågningarna är skickade.");
        for (const item of created) {
          const provider = providerById(item.providerId);
          get().pushNotification({
            kind: "booking_requested",
            title: "Förfrågan skickad",
            body: `Väntar på svar från ${provider?.name ?? "hjälparen"}.`,
            bookingId: item.id,
          });
        }
        window.setTimeout(() => {
          const ids = new Set(created.map((item) => item.id));
          const still = get().bookings.filter((item) => ids.has(item.id) && item.status === "requested");
          if (!still.length) return;
          set({
            bookings: get().bookings.map((item) => (ids.has(item.id) && item.status === "requested" ? { ...item, status: "accepted" } : item)),
          });
          const nextChats = { ...get().chats };
          for (const item of still) {
            const provider = providerById(item.providerId);
            if (provider && !(nextChats[item.providerId]?.length)) {
              nextChats[item.providerId] = localThreadSeed(item.providerId, item);
            }
            get().pushNotification({
              kind: "booking_accepted",
              title: "Bokning accepterad",
              body: `${provider?.name ?? "Hjälparen"} har accepterat din bokning.`,
              bookingId: item.id,
            });
          }
          set({ chats: nextChats });
          get().showToast("Hjälparna har accepterat. Se Meddelanden.");
        }, 2400);
      },
      openChat: () => {
        const providerId = get().providerId;
        if (!providerId) return;
        get().openThread(providerId);
      },
      sendChat: (text) => {
        const providerId = get().providerId;
        const trimmed = text.trim();
        if (!providerId || !trimmed) return;
        if (isCloudActive()) {
          const optimistic: ChatMsg = { id: uid(), from: "me", text: trimmed, time: clock() };
          const prev = get().chats[providerId] ?? [];
          set({ chats: { ...get().chats, [providerId]: [...prev, optimistic] } });
          void import("@/lib/firebase/cloud").then(({ sendPeerMessage, chatForPeer, cloudErrorSv }) => {
            // A reply stays with the job the conversation is currently about.
            const key = lastSection(prev, chatForPeer(providerId)?.jobId).key;
            return sendPeerMessage(providerId, trimmed, key).catch((error: unknown) => get().showToast(cloudErrorSv(error)));
          });
          return;
        }
        void (async () => {
          let conversationId = get().conversationByProvider[providerId];
          const threadKey = get().providerId || providerId;
          const optimistic: ChatMsg = { id: uid(), from: "me", text: trimmed, time: clock() };
          // Always keep the message locally so Meddelanden stays populated on Pages.
          const prev = get().chats[threadKey] ?? [];
          set({ chats: { ...get().chats, [threadKey]: [...prev, optimistic] } });

          if (!conversationId) {
            const marketplace = providerById(providerId);
            const peerMeta = get().peers[providerId];
            const opened = await openConversation(
              marketplace
                ? { providerId }
                : { accountId: peerMeta?.id || providerId },
            );
            if (!opened) {
              // Offline / static host — local message already saved.
              return;
            }
            conversationId = opened.conversationId;
            const remoteKey = opened.threadKey || providerId;
            set({
              providerId: remoteKey,
              conversationByProvider: {
                ...get().conversationByProvider,
                [remoteKey]: conversationId,
              },
              peers: {
                ...get().peers,
                [remoteKey]: {
                  id: opened.peer.id,
                  name: opened.peer.name,
                  providerId: opened.peer.providerId,
                },
              },
            });
          }
          const { sendMessageRemote } = await import("@/lib/velio/auth-api");
          const saved = await sendMessageRemote(conversationId, trimmed);
          if (!saved) return;
          const key = get().providerId || providerId;
          const current = get().chats[key] ?? [];
          set({
            chats: {
              ...get().chats,
              [key]: current.map((message) =>
                message.id === optimistic.id ? chatDtoToMsg({ ...saved, from: "me" }) : message,
              ),
            },
          });
        })();
      },
      appendChat: (providerId, message) => {
        const prev = get().chats[providerId] ?? [];
        set({ chats: { ...get().chats, [providerId]: [...prev, message] } });
      },
      answerRebook: (providerId, messageId, status) => {
        const prev = get().chats[providerId] ?? [];
        set({
          chats: {
            ...get().chats,
            [providerId]: prev.map((message) =>
              message.id === messageId && message.card?.kind === "rebook" ? { ...message, card: { ...message.card, status } } : message,
            ),
          },
        });
      },
      answerTakeRequest: (peerKey, messageId, status) => {
        const prev = get().chats[peerKey] ?? [];
        set({
          chats: {
            ...get().chats,
            [peerKey]: prev.map((message) =>
              message.id === messageId && message.card?.kind === "request"
                ? { ...message, card: { ...message.card, status } }
                : message,
            ),
          },
        });
        void (async () => {
          const conversationId = get().conversationByProvider[peerKey];
          if (!conversationId) return;
          const note =
            status === "accepted"
              ? "Jag godkänner — du får ta uppdraget."
              : "Tack, men jag tar en annan hjälpare den här gången.";
          const { sendMessageRemote } = await import("@/lib/velio/auth-api");
          const saved = await sendMessageRemote(conversationId, note);
          if (saved) {
            const next = resolveTakeRequestStatuses([
              ...(get().chats[peerKey] ?? []),
              chatDtoToMsg({ ...saved, from: "me" }),
            ]);
            set({
              chats: {
                ...get().chats,
                [peerKey]: next,
              },
            });
          }
          get().showToast(status === "accepted" ? "Hjälparen får ta uppdraget" : "Förfrågan avböjd");
        })();
      },
      takePostedJob: async (job, amountOverride) => {
        const ownerId = job.ownerId;
        if (!ownerId) {
          get().showToast("Kunde inte hitta kunden");
          return false;
        }
        if (isCloudActive()) {
          {
            try {
              const { sendCloudOffer, sendPeerMessage, assertJobAvailable } = await import("@/lib/firebase/cloud");
              const { jobOfferAmount, formatKr } = await import("@/lib/velio/price");
              const amount = Math.round(Number(amountOverride) > 0 ? Number(amountOverride) : jobOfferAmount(job));
              // An offer always carries a price: that is what the customer approves and pays.
              if (!(amount > 0)) {
                get().showToast("Skriv ditt pris i kronor först");
                return false;
              }
              if (get().ageBand === "under_18") {
                get().showToast(ADULT_ONLY_MESSAGE);
                return false;
              }
              // Someone else may have got the job while this one was on screen: stop before anything is sent.
              await assertJobAvailable(job.id);
              const message = `Hej! Jag kan göra jobbet för ${formatKr(amount)}. `;
              await sendCloudOffer({ jobId: job.id, jobOwnerId: ownerId, amount, message });
              await sendPeerMessage(ownerId, message, job.id);
              set({
                providerId: ownerId,
                sheet: "chat",
                peers: {
                  ...get().peers,
                  [ownerId]: { id: ownerId, name: formatPublicName(get().identities[ownerId]?.publicName || job.ownerName || "") || "Kund", providerId: null },
                },
              });
              get().showToast("Uppdraget accepterat. Kunden kan nu betala direkt.");
              return true;
            } catch (error) {
              const { cloudErrorSv } = await import("@/lib/firebase/cloud");
              get().showToast(cloudErrorSv(error));
              return false;
            }
          }
        }
        return await (async () => {
          const opened = await openConversation({ accountId: ownerId });
          if (!opened) {
            get().showToast("Kunde inte öppna chatten");
            return false;
          }
          const threadKey = opened.threadKey || ownerId;
          const serviceName = serviceById(job.serviceId)?.name ?? "Uppdrag";
          const card: ChatCard = {
            kind: "request",
            service: serviceName,
            when: job.when,
            place: job.address,
            price: job.price || 0,
            intent: "take",
            status: "accepted",
            about: job.text,
          };
          const { sendMessageRemote } = await import("@/lib/velio/auth-api");
          const saved = await sendMessageRemote(opened.conversationId, "Bokningsförfrågan", card);
          const messages = await fetchMessages(opened.conversationId);
          let mapped = mapSyncedMessages(messages);
          if (saved && !mapped.some((message) => message.id === saved.id)) {
            mapped = resolveTakeRequestStatuses([...mapped, chatDtoToMsg({ ...saved, from: "me" })]);
          }
          set({
            providerId: threadKey,
            sheet: "chat",
            conversationByProvider: {
              ...get().conversationByProvider,
              [threadKey]: opened.conversationId,
            },
            peers: {
              ...get().peers,
              [threadKey]: {
                id: opened.peer.id,
                name: opened.peer.name,
                providerId: opened.peer.providerId,
              },
            },
            chats: {
              ...get().chats,
              [threadKey]: mapped,
            },
          });
          get().showToast("Uppdraget är bokat");
          return true;
        })();
      },
      confirmBook: (whenLabel, location, note) => {
        const provider = providerById(get().providerId);
        if (!provider) return;
        if (get().accountId && provider.id === get().accountId) {
          get().showToast("Du kan inte boka dig själv");
          return;
        }
        const primary = get().addresses.find((item) => item.primary) ?? get().addresses[0];
        const chosen = get().bookOffer;
        const price = chosen?.price || provider.price;
        const text = note?.trim() ?? "";
        const booking: Booking = {
          id: `bk-${uid()}`,
          serviceId: provider.serviceId,
          providerId: provider.id,
          whenLabel: chosen ? `${chosen.name} · ${whenLabel}` : whenLabel,
          cost: price,
          holdKr: price,
          tip: null,
          location: location?.trim() || primary?.line || get().userLocation?.label || provider.area,
          rating: null,
          status: "requested",
          ...(text ? { note: text } : {}),
        };
        if (location?.trim()) get().rememberAddress({ line: location.trim() });
        const message = bookingMessage({
          note: text,
          offerName: chosen?.name,
          service: serviceById(provider.serviceId)?.name,
          when: whenLabel,
          place: booking.location,
        });
        set({
          bookings: [booking, ...get().bookings],
          activeBookingId: booking.id,
          sheet: "request",
        });
        get().showToast("Förfrågan skickad.");
        get().pushNotification({
          kind: "booking_requested",
          title: "Förfrågan skickad",
          body: `Väntar på att ${shownName(provider)} svarar.`,
          bookingId: booking.id,
        });
        if (isCloudActive()) {
          // Create a real Firestore job for the direct booking so the helper's price creates a real payable offer.
          void import("@/lib/firebase/cloud")
            .then(async ({ createCloudJob, sendPeerMessage }) => {
              const createdJobId = await createCloudJob({
                serviceId: provider.serviceId,
                title: chosen?.name || serviceById(provider.serviceId)?.name || "Uppdrag",
                text: text || (chosen ? chosen.name : serviceById(provider.serviceId)?.name || "Direktbokning"),
                when: booking.whenLabel,
                address: booking.location,
                rate: "fixed",
                price: price > 0 ? price : 0,
                priceType: price > 0 ? "fixed" : "quote",
                directWorkerId: provider.id,
              });
              set({
                bookings: get().bookings.map((item) => (item.id === booking.id ? { ...item, jobId: createdJobId } : item)),
                chatJobs: { ...get().chatJobs, [provider.id]: createdJobId },
              });
              const { publishingJobStatus, jobPublicationMessage } = await import("@/lib/velio/moderation");
              const publication = publishingJobStatus(createdJobId) || "open";
              if (publication === "rejected") throw new Error(jobPublicationMessage(publication));
              if (publication !== "open") {
                get().showToast(jobPublicationMessage(publication));
                return;
              }
              return sendPeerMessage(provider.id, message, createdJobId);
            })
            .catch((error: unknown) => {
              set({
                bookings: get().bookings.filter((item) => item.id !== booking.id),
                activeBookingId: get().activeBookingId === booking.id ? null : get().activeBookingId,
                sheet: get().sheet === "request" ? null : get().sheet,
              });
              void import("@/lib/firebase/cloud").then(({ cloudErrorSv }) =>
                get().showToast(
                  errorCodeOf(error) === "permission-denied"
                    ? "Hjälparen tar inte emot förfrågningar just nu."
                    : cloudErrorSv(error),
                ),
              );
            });
        } else {
          get().appendChat(provider.id, { id: uid(), from: "me", text: message, time: clock(), job: booking.id });
        }
      },
      openReceipt: (id) => set({ receiptId: id, sheet: "receipt" }),
      rebook: (bookingId) => {
        const booking = get().bookings.find((item) => item.id === bookingId);
        if (!booking) return;
        set({
          providerId: booking.providerId,
          serviceId: booking.serviceId,
          sheet: "book",
        });
      },
      cancelActive: () => {
        const id = get().activeBookingId;
        const booking = get().bookings.find((item) => item.id === id);
        const held = booking?.status === "requested" || booking?.status === "accepted";
        set({
          activeBookingId: null,
          sheet: null,
          bookings: get().bookings.filter((item) => item.id !== id),
        });
        get().showToast(held ? "Avbrutet. Inget har dragits." : "Uppdraget är avbokat");
      },
      cancelBooking: (id) => {
        set({
          bookings: get().bookings.filter((item) => item.id !== id),
          activeBookingId: get().activeBookingId === id ? null : get().activeBookingId,
        });
        get().showToast("Avbokat. Inget har dragits.");
      },
      completeActive: (rating, tip) => {
        const id = get().activeBookingId;
        set({
          activeBookingId: null,
          sheet: "receipt",
          receiptId: id,
          bookings: get().bookings.map((booking) =>
            booking.id === id ? { ...booking, status: "done", rating, tip } : booking,
          ),
        });
        if (id) {
          get().pushNotification({
            kind: "booking_done",
            title: "Uppdrag klart",
            body: "Bokningen är markerad som klar.",
            bookingId: id,
          });
        }
        get().showToast("Tack för betyget");
      },
      submitReview: (rating, tip) => {
        const providerId = get().providerId;
        const target =
          get().bookings.find((item) => item.providerId === providerId && item.status !== "done") ??
          get().bookings.find((item) => item.id === "b-erik");
        set({
          sheet: "chat",
          activeBookingId: null,
          bookings: target
            ? get().bookings.map((item) => (item.id === target.id ? { ...item, status: "done", rating, tip } : item))
            : get().bookings,
        });
        get().showToast("Tack för betyget!");
      },
      finishOnboard: (listing) => {
        if (!get().idVerified) {
          set({ listing });
          get().go("verify-id");
          get().showToast("Gör ID-kontrollen först (legitimation och selfie)");
          return;
        }
        const profile = get().profile;
        const id = get().accountId ? `biz-${get().accountId}` : `biz-${uid()}`;
        const previous = get().directory.find((item) => item.id === id);
        const serviceIds = listing.serviceIds ?? (listing.serviceId ? [listing.serviceId] : []);
        const where = areaSummary(listing.areas);
        const published = listingToProvider({
          id,
          name: profile.name || "Mitt företag",
          serviceId: serviceIds[0] ?? listing.serviceId,
          serviceIds,
          otherTrade: listing.otherTrade,
          title: listing.title,
          desc: listing.desc,
          price: listing.price,
          area: where.area,
          place: where.place,
          experience: listing.experience,
          photo: profile.avatar || previous?.photo,
          photos: listing.photos,
          offers: listing.offers,
          includes: listing.includes,
          qualifications: listing.qualifications,
          extras: listing.extras,
          areas: listing.areas,
          companyName: listing.companyName,
          orgNumber: listing.orgNumber,
          companyForm: listing.companyForm,
          fTax: listing.fTax,
        });
        published.rating = previous?.rating ?? published.rating;
        published.reviews = previous?.reviews ?? published.reviews;
        const directory = [...get().directory.filter((item) => item.id !== id), published];
        syncDirectory(directory);
        set({
          listing,
          directory,
          accountMode: "business",
          idVerified: true,
          sheet: null,
          screen: "business",
          providerId: id,
        });
        void import("@/lib/velio/local-auth").then(({ isStaticHost, localSetAccountMode }) => {
          if (isStaticHost()) localSetAccountMode("business");
        });
        void updateProfileRemote({ accountMode: "business" }).then((saved) => {
          if (saved) set({ accountMode: saved.accountMode, idVerified: Boolean(saved.idVerified) || true });
        });
        get().showToast("Din profil är publicerad.");
        if (get().loggedIn && isCloudActive() && (listing.companyForm || listing.orgNumber)) {
          void import("@/lib/firebase/cloud").then(({ savePrivateIdentity }) =>
            savePrivateIdentity({
              accountType: "business",
              orgNumber: listing.orgNumber,
              fTax: listing.fTax,
              companyForm: listing.companyForm,
            }).catch(() => undefined),
          );
        }
      },
      saveBusinessForm: (businessForm) => {
        set({ businessForm });
      },
      setAccountMode: (accountMode) => {
        const own = ownBusiness({ accountId: get().accountId, directory: get().directory, loggedIn: true });
        const ownsListing = Boolean(own);
        if (accountMode === "business" && !ownsListing) {
          // Worker mode only exists once a worker profile is published. Until then: the shared helper entry.
          void import("@/lib/velio/helper-entry").then(({ openBecomeHelper }) => openBecomeHelper());
          return;
        }
        setPreferCustomer(accountMode === "customer");
        set({
          accountMode,
          ...(accountMode === "business" && own
            ? {
                idVerified: own.demo ? false : true,
                idMethod: own.demo ? "demo" : get().idMethod,
                providerId: own.id,
                listing: get().listing ?? {
                  serviceId: own.serviceId,
                  serviceIds: own.serviceIds,
                  otherTrade: own.otherTrade,
                  title: own.title,
                  desc: own.about,
                  price: own.price,
                  experience: own.experience,
                  photos: own.photos,
                  offers: own.offers,
                  includes: own.includes,
                  qualifications: own.qualifications,
                  extras: own.extras,
                  areas: own.areas,
                },
              }
            : {}),
        });
        void import("@/lib/velio/local-auth").then(({ isStaticHost, localSetAccountMode }) => {
          if (isStaticHost()) localSetAccountMode(accountMode);
        });
        if (isCloudActive()) return;
        void updateProfileRemote({ accountMode }).then((saved) => {
          if (saved && !ownsListing) {
            set({
              accountMode: saved.accountMode,
              idVerified: Boolean(saved.idVerified),
              idMethod: saved.idMethod ?? null,
            });
          }
        });
      },
      markKycPending: ({ document, reference }) => {
        set({
          kycPending: { document, reference, submittedAt: new Date().toISOString() },
        });
      },
      publishDemoBusiness: (listing) => {
        const profile = get().profile;
        const id = get().accountId;
        if (!id) {
          get().showToast("Logga in innan du publicerar");
          return Promise.resolve(false);
        }
        // The public badge itself is written server-side (businesses/{uid}.idVerified) after BankID or Stripe Identity.
        const verified = hasLiveIdentity(get().idVerified, get().idMethod);
        return (async () => {
          if (get().ageBand === "under_18") {
            get().showToast(ADULT_ONLY_MESSAGE);
            return false;
          }
          try {
            const { describeWorker, publishWorkerProfile } = await import("@/lib/firebase/cloud");
            const serviceIds = listing.serviceIds ?? (listing.serviceId ? [listing.serviceId] : []);
            const names = serviceIds.flatMap((serviceId) => {
              const name = serviceById(serviceId)?.name;
              return name ? [name] : [];
            });
            const who = profile.name || listing.companyName || "Privatperson";
            const companyName = listing.sellerKind === "private" ? who : listing.companyName || who;
            const description = describeWorker({
              desc: listing.desc,
              offers: listing.offers,
              sellerKind: listing.sellerKind,
              fTax: listing.fTax,
            });
            const serviceArea = (listing.areas?.[0] || "Sverige").slice(0, 120);
            await publishWorkerProfile({
              displayName: who,
              companyName,
              description,
              services: names,
              serviceArea,
              city: serviceArea,
              sellerKind: listing.sellerKind === "company" ? "company" : "private",
              orgNumber: listing.orgNumber,
              companyForm: listing.companyForm,
              fTax: listing.fTax,
              lat: listing.lat,
              lng: listing.lng,
              radiusKm: listing.radiusKm,
              profileVisibility: listing.profileVisibility === "private" ? "private" : "public",
              languages: listing.languages,
              hiringCompany: listing.hiringCompany === true || listing.sellerKind === "company",
              published: true,
            });
            if (verified) {
              const { syncBankIdBadge } = await import("@/lib/velio/bankid-gate");
              await syncBankIdBadge();
            }
            if (typeof listing.hasFSkatt === "boolean") {
              const { saveFSkatt } = await import("@/lib/firebase/cloud");
              await saveFSkatt({ fSkatt: listing.hasFSkatt, orgNr: listing.fSkattOrgNr });
            }
            // Photos go to Firestore as small JPEG data URLs (Cloud Storage needs the Blaze plan).
            try {
              const { compressDataUrl } = await import("@/lib/velio/image");
              const { saveCloudPhotos } = await import("@/lib/firebase/cloud");
              const work = (
                await Promise.all((listing.photos ?? []).filter((src) => src.startsWith("data:")).slice(0, 4).map((src) => compressDataUrl(src, 120_000)))
              ).filter((src): src is string => Boolean(src));
              const avatar = profile.avatar?.startsWith("data:") ? await compressDataUrl(profile.avatar, 100_000, 480) : null;
              await saveCloudPhotos({ ...(avatar ? { avatar } : {}), work });
            } catch (error) {
              console.warn("VELIO: photos not saved", error);
              const text = error instanceof Error ? error.message : "";
              get().showToast(text === "Granskas – publiceras snart" || text === "Vi accepterar inte sexuellt explicit eller olagligt innehåll."
                ? text
                : "Bilderna kunde inte sparas. Försök igen.");
            }
            const where = areaSummary(listing.areas);
            const published = listingToProvider({
              id,
              name: companyName,
              serviceId: serviceIds[0] ?? listing.serviceId,
              serviceIds,
              title: listing.sellerKind === "private" ? "Privatperson" : companyName,
              desc: description,
              price: listing.price,
              area: where.area,
              place: where.place,
              offers: listing.offers,
              areas: listing.areas,
              companyName: listing.sellerKind === "company" ? companyName : undefined,
              companyForm: listing.sellerKind === "company" ? listing.companyForm : undefined,
              sellerKind: listing.sellerKind,
              demo: !verified,
              lat: listing.lat,
              lng: listing.lng,
              radiusKm: listing.radiusKm,
              profileVisibility: listing.profileVisibility === "private" ? "private" : "public",
              online: get().directory.find((item) => item.id === id)?.online === true,
            });
            published.rating = 0;
            published.reviews = 0;
            const directory = [...get().directory.filter((item) => item.id !== id), published];
            syncDirectory(directory);
            setPreferCustomer(false);
            set({
              listing: { ...listing, demo: !verified },
              directory,
              accountMode: "business",
              idVerified: verified,
              idMethod: verified ? get().idMethod : "demo",
              sheet: "provider",
              screen: "business",
              providerId: id,
              wallet: emptyWallet(),
                      helperEarnings: [],
            });
            get().showToast(
              verified
                  ? liveIdentityPublishToast(get().idMethod)
                  : "Profilen är publicerad.",
            );
            return true;
          } catch (error) {
            const { cloudErrorSv } = await import("@/lib/firebase/cloud");
            get().showToast(`Profilen kunde inte sparas. ${cloudErrorSv(error)} Dina val finns kvar, försök igen.`);
            return false;
          }
        })();
      },
      rememberBankIdNumber: (value) => {
        set({ bankIdPersonalNumber: value });
      },
      openCheckout: (offerId) => {
        const offer = get().jobOffers.find((item) => item.id === offerId);
        if (!offer) return;
        const job = get().posted.find((item) => item.id === offer.jobId);
        const worker = get().directory.find((item) => item.id === offer.ownerId);
        set({
          sheet: null,
          checkoutOpen: true,
          checkout: {
            offerId: offer.id,
            jobId: offer.jobId,
            jobTitle: serviceById(job?.serviceId)?.name || "Uppdrag",
            workerName: worker?.name || get().peers[offer.ownerId]?.name || "hjälparen",
            workerId: offer.ownerId,
            whenLabel: job?.when,
            priceSek: offer.amount,
          },
        });
      },
      closeCheckout: () => set({ checkoutOpen: false, checkoutAfter: null }),
      markJobDone: (jobId) => {
        void (async () => {
          try {
            const { completeCloudJob } = await import("@/lib/firebase/cloud");
            await completeCloudJob(jobId);
            // Approved: ask for the rating right away (it opens as soon as the finished job reaches this phone).
            useRatings.getState().open(jobId);
            try {
              const { releasePayout } = await import("@/lib/stripe/api");
              await releasePayout(jobId);
              get().showToast("Jobbet är klart.");
            } catch {
              get().showToast("Jobbet är markerat som klart.");
            }
          } catch (error) {
            const { cloudErrorSv } = await import("@/lib/firebase/cloud");
            get().showToast(cloudErrorSv(error));
          }
        })();
      },
      acceptOffer: (id) => {
        void (async () => {
          try {
            const { setCloudOfferStatus } = await import("@/lib/firebase/cloud");
            await setCloudOfferStatus(id, "accepted");
            get().showToast("Offerten är accepterad. Uppdraget är tilldelat.");
          } catch (error) {
            const { cloudErrorSv } = await import("@/lib/firebase/cloud");
            get().showToast(cloudErrorSv(error));
          }
        })();
      },
      declineOffer: (id) => {
        void (async () => {
          try {
            const { setCloudOfferStatus } = await import("@/lib/firebase/cloud");
            await setCloudOfferStatus(id, "declined");
            get().showToast("Offerten är avböjd");
          } catch (error) {
            const { cloudErrorSv } = await import("@/lib/firebase/cloud");
            get().showToast(cloudErrorSv(error));
          }
        })();
      },
      addPosted: async (job) => {
        try {
          const { createCloudJob } = await import("@/lib/firebase/cloud");
          let lat = job.lat;
          let lng = job.lng;
          if (typeof lat !== "number" || typeof lng !== "number") {
            const found = await locateAddress(job.address);
            if (found) {
              lat = found.lat;
              lng = found.lng;
            } else {
              const text = job.address.toLowerCase();
              const district = Object.keys(areaCoords).find((name) => name !== "Stockholm" && text.includes(name.toLowerCase()));
              const user = get().userLocation;
              const point = district ? areaCoords[district] : user ? { lat: user.lat, lng: user.lng } : null;
              if (point) {
                lat = point.lat;
                lng = point.lng;
              }
            }
          }
          get().rememberAddress({
            line: job.address,
            ...(typeof job.lat === "number" && typeof job.lng === "number" ? { lat: job.lat, lng: job.lng } : {}),
          });
          const createdId = await createCloudJob({
            ...job,
            ...(typeof lat === "number" && typeof lng === "number" ? { lat, lng } : {}),
          });
          const { publishingJobStatus, jobPublicationMessage } = await import("@/lib/velio/moderation");
          get().showToast(jobPublicationMessage(publishingJobStatus(createdId) || "open"));
          return createdId || "ok";
        } catch (error) {
          const { cloudErrorSv } = await import("@/lib/firebase/cloud");
          get().showToast(cloudErrorSv(error));
          return false;
        }
      },
      removePosted: async (jobId) => {
        const previous = get().posted;
        const job = previous.find((item) => item.id === jobId);
        const accountId = get().accountId;
        if (!job || (accountId && job.ownerId && job.ownerId !== accountId)) {
          get().showToast("Du kan bara ta bort dina egna uppdrag");
          return false;
        }
        set({ posted: previous.filter((item) => item.id !== jobId) });
        try {
          const { deleteCloudJob } = await import("@/lib/firebase/cloud");
          await deleteCloudJob(jobId);
          get().showToast("Uppdraget är borttaget");
          return true;
        } catch (error) {
          set({ posted: get().posted.some((item) => item.id === jobId) ? get().posted : [...get().posted, job] });
          const { cloudErrorSv } = await import("@/lib/firebase/cloud");
          get().showToast(cloudErrorSv(error));
          return false;
        }
      },
      setWorkArea: async ({ place, lat, lng, radiusKm }) => {
        const id = get().accountId;
        if (!id || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
        let label = publicAreaLabel(place) || "Sverige";
        let km = Math.min(500, Math.max(1, Math.round(radiusKm || 15)));
        if (isCloudActive()) {
          try {
            const { updateWorkerArea } = await import("@/lib/firebase/cloud");
            const saved = await updateWorkerArea({ place, lat, lng, radiusKm: km });
            label = saved.label;
            km = saved.radiusKm;
          } catch (error) {
            const { cloudErrorSv } = await import("@/lib/firebase/cloud");
            get().showToast(cloudErrorSv(error));
            return false;
          }
        }
        const point = fuzzCoords({ lat, lng });
        const serviceArea = label + " · " + km + " km";
        const directory = get().directory.map((item) =>
          item.id === id || item.id === "biz-" + id
            ? { ...item, lat: point.lat, lng: point.lng, radiusKm: km, area: label, place: label, areas: [serviceArea] }
            : item,
        );
        syncDirectory(directory);
        const listing = get().listing;
        set({
          directory,
          ...(listing ? { listing: { ...listing, lat: point.lat, lng: point.lng, radiusKm: km, areas: [serviceArea] } } : {}),
        });
        return true;
      },
      updatePosted: async (jobId, edit) => {
        const previous = get().posted;
        const job = previous.find((item) => item.id === jobId);
        const accountId = get().accountId;
        if (!job || (accountId && job.ownerId && job.ownerId !== accountId)) {
          get().showToast("Du kan bara redigera dina egna uppdrag");
          return false;
        }
        const title = edit.title.trim();
        if (job.priceLocked) {
          // Paid job: never send a new price; the rules reject it. Keep what was agreed.
          edit = { ...edit, priceType: job.priceType ?? (job.rate === "hour" ? "hourly" : "fixed"), price: job.price, ...(job.estHours ? { estHours: job.estHours } : { estHours: undefined }), priceLocked: true };
        }
        const next: PostedJob = {
          ...job,
          ...(edit.subcategoryId ? { subcategoryId: edit.subcategoryId } : {}),
          text: edit.text.trim(),
          when: edit.when.trim() || job.when,
          address: edit.addressChanged && edit.address.trim() ? edit.address.trim() : job.address,
          rate: edit.priceType === "hourly" ? "hour" : "fixed",
          price: edit.priceType === "quote" ? 0 : edit.price,
          priceType: edit.priceType,
        };
        if (title) next.title = title;
        else delete next.title;
        if (edit.priceType === "hourly" && edit.estHours && edit.estHours > 0) next.estHours = edit.estHours;
        else delete next.estHours;
        set({ posted: previous.map((item) => (item.id === jobId ? next : item)) });
        try {
          const { updateCloudJob } = await import("@/lib/firebase/cloud");
          const { publishingJobStatus: beforeStatus } = await import("@/lib/velio/moderation");
          await updateCloudJob(jobId, { ...edit, title });
          if (edit.addressChanged && edit.address.trim()) get().rememberAddress({ line: edit.address.trim() });
          const status = beforeStatus(jobId);
          const { jobPublicationMessage } = await import("@/lib/velio/moderation");
          if (status === "pending_review" || status === "rejected") {
            set({ posted: get().posted.map((item) => item.id === jobId ? { ...item, status } : item) });
            get().showToast(jobPublicationMessage(status));
          } else {
            get().showToast("Uppdraget är uppdaterat");
          }
          return true;
        } catch (error) {
          set({ posted: get().posted.map((item) => (item.id === jobId ? job : item)) });
          const { cloudErrorSv } = await import("@/lib/firebase/cloud");
          get().showToast(cloudErrorSv(error));
          return false;
        }
      },
      setProfileVisibility: async (visibility) => {
        const own = ownBusiness({ accountId: get().accountId, directory: get().directory, loggedIn: get().loggedIn });
        if (!own) {
          get().showToast("Publicera din hjälparprofil först");
          return;
        }
        const previous = get().directory;
        const directory = previous.map((item) => (item.id === own.id ? { ...item, profileVisibility: visibility } : item));
        syncDirectory(directory);
        set({ directory });
        try {
          const { setWorkerVisibility } = await import("@/lib/firebase/cloud");
          await setWorkerVisibility(visibility);
          get().showToast(visibility === "public" ? "Profilen är offentlig" : "Profilen är privat");
        } catch (error) {
          syncDirectory(previous);
          set({ directory: previous });
          const { cloudErrorSv } = await import("@/lib/firebase/cloud");
          get().showToast(cloudErrorSv(error));
        }
      },
      setWorkerOnline: async (online) => {
        const own = ownBusiness({ accountId: get().accountId, directory: get().directory, loggedIn: get().loggedIn });
        try {
          window.localStorage.setItem("velio-worker-online", online ? "1" : "0");
        } catch {
          /* ignore */
        }
        if (!own) {
          get().showToast(online ? "Du är online för uppdrag" : "Du är offline");
          return;
        }
        const previous = get().directory;
        const directory = previous.map((item) => (item.id === own.id ? { ...item, online } : item));
        syncDirectory(directory);
        set({ directory });
        if (isCloudActive()) {
          try {
            const { setWorkerOnline } = await import("@/lib/firebase/cloud");
            await setWorkerOnline(online);
          } catch (error) {
            syncDirectory(previous);
            set({ directory: previous });
            const { cloudErrorSv } = await import("@/lib/firebase/cloud");
            get().showToast(cloudErrorSv(error));
            return;
          }
        }
        get().showToast(online ? "Du är online för uppdrag" : "Du är offline");
      },
    }),
    {
      name: "velio-v6",
      skipHydration: true,
      storage: createJSONStorage(() => (typeof window === "undefined" ? memoryStorage : localStorage)),
      partialize: (state) => ({
        loginIntro: state.loginIntro,
        locationOn: state.locationOn,
        userLocation: state.userLocation,
        notifications: state.notifications,
        chats: state.chats,
        peers: state.peers,
        conversationByProvider: state.conversationByProvider,
        appNotifications: state.appNotifications,
        bookings: state.bookings,
        // Job photos live in Firestore and reload with the job listeners; keep the local cache small.
        posted: state.posted.map((job) => {
          if (!job.photos) return job;
          const { photos: _photos, ...rest } = job;
          return rest;
        }),
        directory: state.directory,
        listing: state.listing,
        profile: state.profile,
        favorites: state.favorites,
        addresses: state.addresses,
        recentAddresses: state.recentAddresses,
        dismissedRecentAddresses: state.dismissedRecentAddresses,
        recentAddressesOwner: state.recentAddressesOwner,
        activeAddressId: state.activeAddressId,
        placeChoice: state.placeChoice,
        setupDraft: state.setupDraft,
        jobDraft: state.jobDraft,
        cards: state.cards,
        accountMode: state.accountMode,
        idVerified: state.idVerified,
        idMethod: state.idMethod,
        kycPending: state.kycPending,
        wallet: state.wallet,
        serviceId: state.serviceId,
        providerId: state.providerId,
        receiptId: state.receiptId,
        activeBookingId: state.activeBookingId,
        mapMode: state.mapMode,
      }),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<VelioState>;
        const bootPlace = readBootContext().place;
        const serviceId = (bootPlace?.serviceId as VelioState["serviceId"] | undefined) ?? saved.serviceId ?? null;
        const providerId = bootPlace?.providerId ?? saved.providerId ?? null;
        // Startup (see startup-nav.ts): a reload always starts on the home tab. Reopening the app starts on home
        // too, unless the person closed it on Meddelanden or in the work place recently; then that place is kept.
        // A Stripe redirect return keeps the place the customer paid from. Deep links and push taps open their
        // target after boot.
        const boot = readBootContext();
        const place = boot.place;
        const restoreView = Boolean(place) && shouldResumePlace(boot);
        // "Home" is the regular customer Hem: unless a valid recent resume keeps arbetsläget, start as customer,
        // and tell the directory sync not to push a worker profile back into arbetsläget during this session.
        const accountMode: "customer" | "business" = bootAccountMode(boot);
        setPreferCustomer(accountMode === "customer");
        let screen: Screen = restoreView && place && isScreen(place.screen) ? place.screen : "home";
        if (screen === "service" && !(place?.serviceId ?? serviceId)) screen = "home";
        if (screen === "checkout") screen = "posted";
        let sheet = restoreView && place && isSheet(place.sheet) ? place.sheet : null;
        if ((sheet === "provider" || sheet === "chat" || sheet === "book" || sheet === "pay" || sheet === "rate") && !(place?.providerId ?? providerId)) {
          sheet = null;
        }
        const navStack = restoreView && place ? place.navStack.filter(isScreen) : [];
        const notificationsAllowed = typeof Notification !== "undefined" && Notification.permission === "granted";
        const appNotifications = saved.appNotifications ?? [];
        const bookings = saved.bookings ?? [];
        syncDirectory([]);
        const profile = saved.profile
          ? { ...saved.profile, name: publicDisplayName(saved.profile.name), email: contactEmail(saved.profile.email) }
          : current.profile;
        return {
          ...current,
          ...saved,
          screen,
          navStack,
          sheet,
          accountMode,
          serviceId,
          providerId,
          mapMode: restoreView && screen === "service" ? Boolean(place?.mapMode ?? saved.mapMode) : false,
          profile,
          appNotifications,
          bookings,
          favorites: Array.isArray(saved.favorites) ? saved.favorites.filter((id) => typeof id === "string") : [],
          addresses: Array.isArray(saved.addresses) ? saved.addresses.filter(isSavedAddress) : [],
          recentAddresses: mergeRecentAddresses([parseRecentAddresses(saved.recentAddresses)]),
          dismissedRecentAddresses: parseDismissed(saved.dismissedRecentAddresses),
          recentAddressesOwner: typeof saved.recentAddressesOwner === "string" ? saved.recentAddressesOwner : null,
          activeAddressId: typeof saved.activeAddressId === "string" ? saved.activeAddressId : null,
          placeChoice: saved.placeChoice === "free" || saved.placeChoice === "gps" || saved.placeChoice === "saved" ? saved.placeChoice : null,
          setupDraft: saved.setupDraft && typeof saved.setupDraft === "object" ? saved.setupDraft : null,
          jobDraft: saved.jobDraft && typeof saved.jobDraft === "object" ? saved.jobDraft : null,
          directory: [],
          posted: [],
          jobOffers: [],
          chats: {},
          peers: {},
          conversationByProvider: {},
          wallet: emptyWallet(),
                      helperEarnings: [],
          cart: [],
          notifications: saved.notifications === true && notificationsAllowed,
        };
      },
    },
  ),
);

export function bookingStatusLabel(status: Booking["status"]) {
  if (status === "done") return "Klar";
  if (status === "enroute") return "På väg";
  if (status === "requested") return "Väntar på svar";
  if (status === "accepted") return "Godkänd";
  if (status === "declined") return "Nekad";
  return "Planerad";
}

export function useActiveBooking() {
  return useVelio((state) => state.bookings.find((booking) => booking.id === state.activeBookingId) ?? null);
}
