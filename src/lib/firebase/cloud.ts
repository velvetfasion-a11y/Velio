import { jobPhotosFromData, photosForNewJob } from "@/lib/velio/job-wizard";
import { resolveProfileContacts } from "@/lib/velio/profile-contacts";
import type { User } from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  setDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from "firebase/firestore";
import { firebaseAuth, firebaseDb } from "@/lib/firebase/client";
import { errorCode, takeSignupName, hasSignupAdultConfirmation } from "@/lib/firebase/auth";
import { ageBandOf } from "@/lib/velio/adult-only";
import { ensureIdentities, forgetIdentities, syncPublicIdentity, watchOwnIdentity } from "@/lib/firebase/identity-cloud";
import { watchRatings } from "@/lib/firebase/ratings-cloud";
import { useRatings } from "@/lib/velio/ratings";
import { firstNameOf, unshout } from "@/lib/velio/identity";
import { formatPublicName } from "@/lib/velio/person-name";
import { setCloudActive, setPreferCustomer } from "@/lib/firebase/session";
import { notifyPush } from "@/lib/velio/push";
import { isCompanyFormId, type CompanyFormId } from "@/lib/velio/company";
import { emptyWallet, normalizeWallet } from "@/lib/velio/wallet";
import {
  areaCoords,
  deprecatedServiceMap,
  fuzzCircle,
  fuzzCoords,
  initialsOf,
  publicAreaLabel,
  publicServiceArea,
  radiusFromText,
  resolveServiceId,
  services,
  setProviders,
  type Provider,
  type ServiceId,
} from "@/lib/velio/data";
import { messageFromFirestore } from "@/lib/velio/chat-codec";
import { TERMS_VERSION } from "@/lib/velio/legal-entity";
import { jobPriceIsLocked, normalizeJobPrice, servicePriceType, type ServiceOffer, type ServicePriceType } from "@/lib/velio/price";
import { useVelio, type ChatMsg, type PostedJob, type SavedAddress, type VelioInvoice } from "@/lib/velio/store";
import {
  mergeRecentAddresses,
  parseDismissed,
  parseRecentAddresses,
  recentAddressesForCloud,
  type RecentAddress,
  type RecentAddressInput,
} from "@/lib/velio/recent-addresses";
import { parseBookingMessage } from "@/lib/velio/booking-message";
import { safeError } from "@/lib/velio/safe-error";
import { acceptDecision, isJobOpenToWorkers, JOB_TAKEN_MESSAGE } from "@/lib/velio/job-availability";

export type CloudOffer = {
  id: string;
  ownerId: string;
  jobId: string;
  jobOwnerId: string;
  amount: number;
  message: string;
  status: "pending" | "accepted" | "declined" | "withdrawn";
};

const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const unsubs: Unsubscribe[] = [];
const messageUnsubs = new Map<string, Unsubscribe>();
const chatByPeer = new Map<string, { id: string; jobId?: string }>();
const jobBuffer = new Map<string, PostedJob>();
/** People I have blocked. Hidden in the app; velio's rules stop them from writing to me. */
const blockedPeers = new Set<string>();
const threadCache = new Map<string, { thread: ChatMsg[]; fallbackName: string }>();
/** Jobs the signed-in helper was assigned to. They are no longer open, so they need their own listener. */
const workerJobIds = new Set<string>();
let openJobsReady = false;
let ownJobsReady = false;
let ownOrgNumber = "";
let ownCompanyForm: CompanyFormId | "" = "";

function db() {
  return firebaseDb();
}

function uidOrThrow() {
  const uid = firebaseAuth().currentUser?.uid;
  if (!uid) throw new Error("Du behöver vara inloggad.");
  return uid;
}

/** A short Swedish message that says what actually went wrong, as far as the app can tell. */
/** Operation that hit permission-denied, for the client-error report. Never include ids or personal data. */
export type CloudErrorContext = { op: string; path: string };

function reportPermissionDenied(context: CloudErrorContext | undefined) {
  if (!context) return;
  const op = context.op.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40);
  const path = context.path.replace(/[^A-Za-z0-9_./{}*-]/g, "").slice(0, 60);
  void import("@/lib/velio/error-dialog")
    .then(({ reportError }) => {
      const detail = new Error(`permission-denied ${op} ${path}`.trim());
      (detail as Error & { code?: string }).code = "permission-denied";
      reportError(detail, `pd ${op} ${path}`.trim().slice(0, 60));
    })
    .catch(() => undefined);
}

export function cloudErrorSv(error: unknown, context?: CloudErrorContext) {
  const code = errorCode(error);
  if (code === "permission-denied") {
    const tagged = error && typeof error === "object" ? (error as { velioCloudOp?: CloudErrorContext }).velioCloudOp : undefined;
    reportPermissionDenied(context ?? tagged);
    if (!firebaseAuth().currentUser) return "Du är utloggad. Logga in igen.";
    const state = useVelio.getState();
    if (!(state.idVerified && (state.idMethod === "stripe_identity" || state.idMethod === "bankid"))) {
      return "Gör ID-kontrollen först.";
    }
    return "Något har ändrats. Gå tillbaka och försök igen.";
  }
  if (code === "unavailable" || code === "deadline-exceeded") return "Ingen kontakt med VELIO just nu. Kontrollera internet och försök igen.";
  if (code === "not-found") return "Det finns inte längre. Det kan ha tagits bort.";
  return safeError(error, "Det gick inte att spara. Försök igen.");
}

function cleanName(value: string | null | undefined, fallback: string, max = 80) {
  const name = (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return name || fallback;
}

function cityLabel(area: string) {
  const head = area.split("·")[0]?.trim() ?? "";
  const parts = head.split(",").map((part) => part.trim()).filter(Boolean);
  const last = (parts[parts.length - 1] ?? head).replace(/\d+.*/, "").trim();
  return last.slice(0, 80);
}

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

/** Firestore Timestamp (or Date / ms) to ms since epoch; 0 when missing. */
function millisOf(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return value.getTime();
  const toMillis = value && typeof (value as { toMillis?: unknown }).toMillis === "function" ? (value as { toMillis: () => number }).toMillis : null;
  if (!toMillis) return 0;
  const ms = toMillis.call(value);
  return typeof ms === "number" && Number.isFinite(ms) ? ms : 0;
}

function asNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function stringList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function clock(value: unknown) {
  if (value && typeof value === "object" && "toDate" in value && typeof value.toDate === "function") {
    const date = value.toDate() as Date;
    return date.toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
  }
  return "";
}

function whenStamp(value: unknown) {
  if (value && typeof value === "object" && "toDate" in value && typeof value.toDate === "function") {
    return (value.toDate() as Date).toLocaleString("sv-SE", { day: "numeric", month: "short" });
  }
  return "";
}

function serviceIdOf(value: string): ServiceId {
  return resolveServiceId(value)?.id ?? "stad";
}

function parseOffers(text: string): ServiceOffer[] {
  const offers: ServiceOffer[] = [];
  for (const line of text.split("\n")) {
    const match = line.match(/^(.+): från (\d+) kr(\/tim)?(?: \((.+)\))?$/);
    if (!match) continue;
    const priceType: ServicePriceType = match[3] ? "hourly" : "fixed";
    offers.push({
      name: match[1].trim(),
      price: Number(match[2]),
      hours: match[4]?.trim() ?? "",
      priceType,
    });
  }
  return offers;
}

function parseFtax(text: string): Provider["fTax"] | undefined {
  const line = text.split("\n").find((item) => item.toLowerCase().startsWith("f-skatt:"));
  if (!line) return undefined;
  if (/:\s*ja\b/i.test(line)) return "yes";
  if (/:\s*nej\b/i.test(line)) return "no";
  if (/osäker/i.test(line)) return "unsure";
  return undefined;
}

export function describeWorker(input: {
  desc: string;
  offers?: ServiceOffer[];
  sellerKind?: "private" | "company";
  fTax?: "yes" | "no" | "unsure";
}) {
  const prices = (input.offers ?? [])
    .map((offer) => {
      const unit = servicePriceType(offer.priceType) === "hourly" ? "kr/tim" : "kr";
      return `${offer.name}: från ${offer.price} ${unit}${offer.hours ? ` (${offer.hours})` : ""}`;
    })
    .join("\n");
  return [input.desc.trim(), prices ? `Priser\n${prices}` : ""].filter(Boolean).join("\n\n").slice(0, 12000);
}

function companyFormOf(value: unknown): CompanyFormId | undefined {
  const form = asString(value);
  return isCompanyFormId(form) ? form : undefined;
}

function timestampMs(value: unknown): number | undefined {
  if (!value) return undefined;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "object" && value !== null && "toMillis" in value && typeof (value as { toMillis: unknown }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return undefined;
}

export function businessToProvider(id: string, data: DocumentData): Provider {
  const names = stringList(data.services);
  const serviceIds = names
    .map((name) => services.find((service) => service.name === name)?.id)
    .filter((item): item is ServiceId => Boolean(item));
  const description = asString(data.description);
  const offers = parseOffers(description);
  const rawServiceArea = asString(data.serviceArea);
  const serviceArea = rawServiceArea ? publicServiceArea(rawServiceArea, typeof data.radiusKm === "number" ? data.radiusKm : undefined) : "";
  const place = serviceArea.split("·")[0]?.trim() || serviceArea;
  const sellerKind: Provider["sellerKind"] = /privatperson/i.test(description) ? "private" : "company";
  const companyName = (sellerKind === "company" ? asString(data.companyName) : unshout(asString(data.companyName))) || "VELIO";
  const price = offers.length ? Math.min(...offers.map((offer) => offer.price)) : 0;
  const own = id === firebaseAuth().currentUser?.uid;
  return {
    id,
    // VE-27: a private helper is shown as "Förnamn E." (shared formatPublicName); a company keeps its name.
    name: sellerKind === "private" ? formatPublicName(companyName) || companyName : companyName,
    initials: initialsOf(companyName) || "V",
    serviceId: serviceIds[0] ?? "stad",
    serviceIds,
    title: sellerKind === "private" ? "Privatperson" : companyName,
    rating: 0,
    reviews: 0,
    etaMin: 0,
    price,
    area: cityLabel(place) || "Sverige",
    place,
    about: description,
    quote: "",
    reviewer: "",
    reviewAgo: "",
    slots: ["morning", "afternoon", "evening"],
    offers,
    areas: serviceArea ? [serviceArea] : [],
    companyName: sellerKind === "company" ? companyName : undefined,
    orgNumber: own && sellerKind === "company" ? ownOrgNumber || undefined : undefined,
    companyForm: companyFormOf(data.companyForm) || (own ? ownCompanyForm || undefined : undefined),
    fTax: parseFtax(description),
    hasFSkatt: data.fSkatt === true,
    sellerKind,
    // Verified only when the BankID API wrote businesses/{uid}.idVerified (clients cannot set it).
    demo: data.idVerified !== true,
    profileVisibility: data.profileVisibility === "private" ? "private" : "public",
    online: data.online === true,
    goldUntil: timestampMs(data.goldUntil),
    lastActiveAt: timestampMs(data.lastActiveAt) ?? timestampMs(data.updatedAt),
    languages: stringList(data.languages),
    selfEmployed: data.selfEmployed === true,
    hiringCompany: data.hiringCompany === true || sellerKind === "company",
    ...geoOf(data, serviceArea),
  };
}

/** Saved public position + radius. Old profiles fall back to the "· 15 km" text and the district centre. */
function geoOf(data: DocumentData, serviceArea: string): Pick<Provider, "lat" | "lng" | "radiusKm"> {
  const lat = typeof data.lat === "number" && Number.isFinite(data.lat) ? data.lat : undefined;
  const lng = typeof data.lng === "number" && Number.isFinite(data.lng) ? data.lng : undefined;
  const radiusKm = typeof data.radiusKm === "number" && data.radiusKm > 0 ? data.radiusKm : radiusFromText(serviceArea);
  return {
    ...(lat != null && lng != null ? { lat, lng } : {}),
    ...(radiusKm ? { radiusKm } : {}),
  };
}

/* ---------- Photos and reviews kept in Firestore (public, no personal data) ---------- */

type StoredPhotos = { avatar?: string; work?: string[] };
const photoCache = new Map<string, StoredPhotos | null>();
const photoLoading = new Set<string>();
const reviewTotals = new Map<string, { sum: number; count: number; text: string; name: string }>();
let lastDirectory: Provider[] = [];

function photoData(value: unknown) {
  return typeof value === "string" && value.startsWith("data:image/") ? value : undefined;
}

function enrich(list: Provider[]): Provider[] {
  return list.map((item) => {
    const photos = photoCache.get(item.id);
    const review = reviewTotals.get(item.id);
    return {
      ...item,
      ...(photos?.avatar ? { photo: photos.avatar } : {}),
      ...(photos?.work?.length ? { photos: photos.work } : {}),
      ...(review && review.count
        ? {
            rating: Math.round((review.sum / review.count) * 10) / 10,
            reviews: review.count,
            ...(review.text ? { quote: review.text, reviewer: review.name } : {}),
          }
        : {}),
    };
  });
}

function loadPhotos(ids: string[]) {
  for (const id of ids) {
    if (photoCache.has(id) || photoLoading.has(id)) continue;
    photoLoading.add(id);
    void getDoc(doc(db(), "photos", id))
      .then((snap) => {
        const data = snap.exists() ? snap.data() : null;
        const work = Array.isArray(data?.work) ? (data.work as unknown[]).map(photoData).filter((src): src is string => Boolean(src)) : [];
        photoCache.set(id, data ? { avatar: photoData(data.avatar), work } : null);
        if (data) emitDirectory(lastDirectory);
      })
      .catch(() => photoCache.set(id, null))
      .finally(() => photoLoading.delete(id));
  }
}

function watchReviews() {
  try {
    unsubs.push(
      onSnapshot(
        collection(db(), "reviews"),
        (snap) => {
          reviewTotals.clear();
          for (const item of snap.docs) {
            const data = item.data();
            const workerId = asString(data.workerId);
            const rating = typeof data.rating === "number" ? data.rating : 0;
            if (!workerId || rating < 1 || rating > 5) continue;
            const prev = reviewTotals.get(workerId) ?? { sum: 0, count: 0, text: "", name: "" };
            const text = asString(data.text);
            reviewTotals.set(workerId, {
              sum: prev.sum + rating,
              count: prev.count + 1,
              text: text || prev.text,
              name: text ? formatPublicName(asString(data.reviewerName)) : prev.name,
            });
          }
          emitDirectory(lastDirectory);
        },
        () => {
          /* Reviews not readable yet (rules not deployed). Ratings stay at 0. */
        },
      ),
    );
  } catch {
    /* Firestore unavailable. */
  }
}

/** Save the signed-in person's profile photo and/or work photos (compressed data URLs). */
export async function saveCloudPhotos(input: { avatar?: string | null; work?: string[] }) {
  const uid = uidOrThrow();
  const payload: Record<string, unknown> = {};
  if (input.avatar !== undefined) payload.avatar = input.avatar ?? null;
  if (input.work) payload.work = input.work.slice(0, 4);
  const { requestModeration, MODERATION_NOTICE } = await import("@/lib/velio/moderation");
  const result = await requestModeration({ purpose: "profile_photos", ...payload });
  if (result.decision !== "allow") {
    throw new Error(result.decision === "block" ? MODERATION_NOTICE : "Granskas – publiceras snart");
  }
  const prev = photoCache.get(uid) ?? {};
  photoCache.set(uid, {
    avatar: input.avatar === undefined ? prev?.avatar : input.avatar ?? undefined,
    work: input.work ?? prev?.work,
  });
  if (lastDirectory.length) emitDirectory(lastDirectory);
}

export async function loadOwnPhotos(uid: string): Promise<StoredPhotos | null> {
  try {
    const snap = await getDoc(doc(db(), "photos", uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    const work = Array.isArray(data.work) ? (data.work as unknown[]).map(photoData).filter((src): src is string => Boolean(src)) : [];
    const stored = { avatar: photoData(data.avatar), work };
    photoCache.set(uid, stored);
    return stored;
  } catch {
    return null;
  }
}

/** Ratings are stored by velio-api after a job is completed (stripe-api/lib/ratings.js, src/lib/stripe/api.ts submitRating). The app cannot write reviews. */

export function emitDirectory(raw: Provider[]) {
  lastDirectory = raw;
  loadPhotos(raw.map((item) => item.id));
  const list = enrich(raw);
  setProviders(list);
  const state = useVelio.getState();
  // Signed-in uid; fall back to the account id the auth listener stored (same person).
  const uid = firebaseAuth().currentUser?.uid ?? state.accountId;
  const own = uid ? list.find((item) => item.id === uid || item.id === `biz-${uid}`) : undefined;
  useVelio.setState({
    directory: list,
    // A directory sync never changes accountMode: only the person (Utförare / Byt till arbetsläge, publishing)
    // or a valid recent startup resume may enter arbetsläget. Keep the own listing ready for that switch.
    ...(own
      ? {
          providerId: state.providerId ?? own.id,
          listing: state.listing ?? {
            serviceId: own.serviceId,
            serviceIds: own.serviceIds,
            title: own.title,
            desc: own.about,
            price: own.price,
            offers: own.offers,
            areas: own.areas,
            companyName: own.companyName,
            sellerKind: own.sellerKind,
            demo: own.demo,
          },
        }
      : {}),
  });
}

function jobFromDoc(id: string, data: DocumentData): PostedJob {
  const schedule = data.schedule && typeof data.schedule === "object" ? (data.schedule as Record<string, unknown>) : {};
  const rawService = asString(schedule.serviceId);
  const serviceId = serviceIdOf(rawService);
  const storedSub = asString(schedule.subcategoryId);
  const subcategoryId = storedSub || deprecatedServiceMap[rawService]?.subcategoryId || undefined;
  const jobTitle = asString(schedule.jobTitle);
  const budget = asNumber(data.price) || asNumber(data.budget);
  const named = asString(data.priceType);
  const normalized = normalizeJobPrice({
    priceType: named === "fixed" || named === "hourly" || named === "quote" || named === "budget" ? named : null,
    price: budget,
    rate: schedule.rate === "hour" ? "hour" : null,
    estHours: typeof data.estHours === "number" ? data.estHours : null,
  });
  const jobPhotos = jobPhotosFromData(data);
  return {
    id,
    serviceId,
    ...(jobPhotos.length ? { photos: jobPhotos } : {}),
    ...(subcategoryId ? { subcategoryId } : {}),
    ...(jobTitle ? { title: jobTitle } : {}),
    text: asString(data.description) || asString(data.title),
    when: asString(schedule.when),
    // Public docs carry only the district. The exact street comes from private/address (owner / booked worker).
    address: privateAddress.get(id)?.formattedAddress || asString(data.areaLabel) || publicAreaLabel(asString(data.locationLabel)) || asString(data.locationLabel),
    rate: normalized.priceType === "hourly" ? "hour" : "fixed",
    price: normalized.price,
    priceType: normalized.priceType,
    ...(normalized.estHours ? { estHours: normalized.estHours } : {}),
    ownerId: asString(data.ownerId),
    status: asString(data.status) || "open",
    ...(data.paymentStatus ? { paymentStatus: asString(data.paymentStatus) } : {}),
    ...(millisOf(data.paidAt) ? { paidAt: millisOf(data.paidAt) } : {}),
    ...(millisOf(data.releaseAt) ? { releaseAt: millisOf(data.releaseAt) } : {}),
    ...(data.assignedWorkerId ? { assignedWorkerId: asString(data.assignedWorkerId) } : {}),
    ...(jobPriceIsLocked(data) ? { priceLocked: true } : {}),
    ...(asString(schedule.directWorkerId) ? { directWorkerId: asString(schedule.directWorkerId) } : {}),
    ...(data.problemReported === true || asString(data.problemReportStatus) === "open" ? { problemReported: true } : {}),
    ...(asString(data.problemReportStatus) ? { problemReportStatus: asString(data.problemReportStatus) } : {}),
    ...(asString(data.payoutStatus) ? { payoutStatus: asString(data.payoutStatus) } : {}),
    ...(asString(data.workerId) ? { workerId: asString(data.workerId) } : {}),
    ...(millisOf(data.workerCompletedAt) ? { workerCompletedAt: millisOf(data.workerCompletedAt) } : {}),
    ...(millisOf(data.completedAt) ? { completedAt: millisOf(data.completedAt) } : {}),
    ...(millisOf(data.updatedAt) ? { updatedAt: millisOf(data.updatedAt) } : {}),
    ...(millisOf(data.lastActiveAt) ? { lastActiveAt: millisOf(data.lastActiveAt) } : {}),
    ...(typeof data.fuzzLat === "number" && typeof data.fuzzLng === "number"
      ? { lat: data.fuzzLat, lng: data.fuzzLng }
      : typeof data.lat === "number" && typeof data.lng === "number"
        ? fuzzCoords({ lat: data.lat, lng: data.lng })
        : {}),
  };
}

/* ---------- Private job address (jobs/{id}/private/address) ---------- */

type JobAddress = { formattedAddress: string; lat?: number; lng?: number };
const privateAddress = new Map<string, JobAddress>();
const privateAddressLoading = new Set<string>();

function jobAddressRef(jobId: string) {
  return doc(db(), "jobs", jobId, "private", "address");
}

/** Exact address, or null when the caller is not the owner / a booked worker (rules deny the read). */
export async function readJobAddress(jobId: string): Promise<JobAddress | null> {
  if (!jobId) return null;
  const cached = privateAddress.get(jobId);
  if (cached) return cached;
  try {
    const snap = await getDoc(jobAddressRef(jobId));
    if (!snap.exists()) return null;
    const data = snap.data();
    const value: JobAddress = {
      formattedAddress: asString(data.formattedAddress),
      ...(typeof data.lat === "number" && typeof data.lng === "number" ? { lat: data.lat, lng: data.lng } : {}),
    };
    if (!value.formattedAddress) return null;
    privateAddress.set(jobId, value);
    return value;
  } catch {
    return null;
  }
}

/** Owner side: load exact addresses for own jobs, and move a legacy public street address into private/address. */
async function loadOwnJobAddress(jobId: string, data: DocumentData) {
  if (privateAddress.has(jobId) || privateAddressLoading.has(jobId)) return;
  privateAddressLoading.add(jobId);
  try {
    const found = await readJobAddress(jobId);
    const legacy = asString(data.locationLabel);
    if (!found && legacy) {
      await setDoc(jobAddressRef(jobId), {
        ownerId: asString(data.ownerId),
        formattedAddress: legacy.slice(0, 300),
        updatedAt: serverTimestamp(),
      });
      privateAddress.set(jobId, { formattedAddress: legacy });
    }
    if (legacy || typeof data.workerLat === "number") {
      const patch: Record<string, unknown> = {
        locationLabel: deleteField(),
        workerLat: deleteField(),
        workerLng: deleteField(),
        workerEtaMin: deleteField(),
        updatedAt: serverTimestamp(),
      };
      const area = publicAreaLabel(legacy);
      if (area && !asString(data.areaLabel)) patch.areaLabel = area;
      if (typeof data.lat === "number" && typeof data.lng === "number" && typeof data.fuzzLat !== "number") {
        Object.assign(patch, fuzzCircle({ lat: data.lat, lng: data.lng }));
      }
      await updateDoc(doc(db(), "jobs", jobId), patch).catch(() => undefined);
    }
    const current = jobBuffer.get(jobId);
    const exact = privateAddress.get(jobId);
    if (current && exact) {
      let next = { ...current, address: exact.formattedAddress };
      if (typeof exact.lat === "number" && typeof exact.lng === "number") {
        const circle = fuzzCircle({ lat: exact.lat, lng: exact.lng });
        next = { ...next, lat: circle.fuzzLat, lng: circle.fuzzLng };
        if (typeof data.fuzzLat !== "number") {
          void updateDoc(doc(db(), "jobs", jobId), { ...circle, updatedAt: serverTimestamp() }).catch(() => undefined);
        }
      }
      jobBuffer.set(jobId, next);
      emitJobs();
      if (typeof next.lat !== "number") scheduleJobCoords(jobId);
    }
  } catch (error) {
    console.warn("VELIO: private address not loaded", error);
  }
  // privateAddressLoading doubles as "already checked" so a snapshot does not refetch every time.
}

const coordFilled = new Set<string>();

/** Give a job a map position when the document has an address but no coordinates. */
function scheduleJobCoords(id: string) {
  if (coordFilled.has(id)) return;
  const job = jobBuffer.get(id);
  if (!job) return;
  if (typeof job.lat === "number" && typeof job.lng === "number") {
    coordFilled.add(id);
    return;
  }
  coordFilled.add(id);
  void (async () => {
    const { locateAddress } = await import("@/lib/velio/geo");
    const exact = privateAddress.get(id);
    let point: { lat: number; lng: number } | null =
      typeof exact?.lat === "number" && typeof exact.lng === "number" ? { lat: exact.lat, lng: exact.lng } : null;
    if (!point && job.address) point = await locateAddress(job.address);
    if (!point) {
      const text = (job.address || "").toLowerCase();
      const district = Object.keys(areaCoords).find((name) => name !== "Stockholm" && text.includes(name.toLowerCase()));
      if (district) point = areaCoords[district];
    }
    if (!point) {
      const uid = firebaseAuth().currentUser?.uid;
      const user = useVelio.getState().userLocation;
      if (uid && job.ownerId === uid && user) point = { lat: user.lat, lng: user.lng };
    }
    if (!point) return;
    const current = jobBuffer.get(id);
    if (!current || (typeof current.lat === "number" && typeof current.lng === "number")) return;
    const circle = fuzzCircle(point);
    jobBuffer.set(id, { ...current, lat: circle.fuzzLat, lng: circle.fuzzLng });
    emitJobs();
    const uid = firebaseAuth().currentUser?.uid;
    if (uid && current.ownerId === uid) {
      await updateDoc(doc(db(), "jobs", id), { ...circle, updatedAt: serverTimestamp() }).catch(() => undefined);
    }
  })();
}

function emitJobs() {
  if (!openJobsReady || !ownJobsReady) return;
  useVelio.setState({ posted: [...jobBuffer.values()].filter((job) => !job.ownerId || !blockedPeers.has(job.ownerId)).sort((a, b) => Math.max(b.updatedAt || 0, b.lastActiveAt || 0) - Math.max(a.updatedAt || 0, a.lastActiveAt || 0)) });
  void ensureIdentities([...jobBuffer.values()].map((job) => job.ownerId ?? ""));
}

function offerFromDoc(id: string, data: DocumentData): CloudOffer {
  const status = asString(data.status);
  return {
    id,
    ownerId: asString(data.ownerId),
    jobId: asString(data.jobId),
    jobOwnerId: asString(data.jobOwnerId),
    amount: asNumber(data.amount),
    message: asString(data.message),
    status: status === "accepted" || status === "declined" || status === "withdrawn" ? status : "pending",
  };
}

/** Shows a chat in the app, unless the person is blocked. Blocked chats disappear from the inbox. */
function publishThread(peer: string) {
  const cached = threadCache.get(peer);
  const state = useVelio.getState();
  if (blockedPeers.has(peer)) {
    if (!(peer in state.chats) && !(peer in state.peers)) return;
    const chats = { ...state.chats };
    const peers = { ...state.peers };
    delete chats[peer];
    delete peers[peer];
    useVelio.setState({ chats, peers });
    return;
  }
  if (!cached) return;
  const known = state.directory.find((provider) => provider.id === peer);
  useVelio.setState({
    chats: { ...state.chats, [peer]: cached.thread },
    peers: {
      ...state.peers,
      [peer]: state.peers[peer] ?? {
        id: peer,
        name: known?.name || state.identities[peer]?.publicName || cached.fallbackName,
        providerId: known ? peer : null,
      },
    },
  });
}

function rememberChat(peer: string, id: string, jobId?: string) {
  if (!peer) return;
  chatByPeer.set(peer, { id, jobId });
  const state = useVelio.getState();
  if (jobId && state.chatJobs?.[peer] !== jobId) useVelio.setState({ chatJobs: { ...state.chatJobs, [peer]: jobId } });
}

/** Placeholder shown until the person has given a first name. Never the Google name or the mailbox prefix. */
const NAME_PLACEHOLDER = "Medlem";

export async function ensureAccount(user: User) {
  const uid = user.uid;
  // The only name we accept is the first name the person typed at sign-up (or gives when asked). Not Google, not the email prefix.
  const typedFirst = firstNameOf(takeSignupName());
  const email = user.email && EMAIL.test(user.email) ? user.email : "";
  const userRef = doc(db(), "users", uid);
  let resolved = typedFirst || NAME_PLACEHOLDER;
  await runTransaction(db(), async (tx) => {
    const userSnap = await tx.get(userRef);
    const stored = userSnap.exists() ? userSnap.data() : null;
    const storedFirst = stored ? firstNameOf(asString(stored.firstName)) || "" : "";
    const verifiedFirst = stored && stored.idVerified === true ? firstNameOf(asString(stored.displayName)) : "";
    const first = storedFirst || typedFirst;
    resolved = first || verifiedFirst || firstNameOf(stored ? asString(stored.displayName) : "") || NAME_PLACEHOLDER;
    if (!userSnap.exists()) {
      const payload: Record<string, unknown> = {
        uid,
        displayName: first || NAME_PLACEHOLDER,
        accountType: "private",
        // The sign-in screen says that continuing accepts the terms and the privacy policy.
        termsVersion: TERMS_VERSION,
        termsAcceptedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (hasSignupAdultConfirmation()) {
        payload.adultConfirmed = true;
        payload.adultConfirmedAt = serverTimestamp();
      } else {
        payload.ageConfirmationRequired = true;
      }
      if (first) payload.firstName = first;
      if (email) payload.email = email;
      tx.set(userRef, payload);
    } else if (stored?.ageConfirmationRequired === true && stored.adultConfirmed !== true && hasSignupAdultConfirmation()) {
      tx.update(userRef, {
        adultConfirmed: true,
        adultConfirmedAt: serverTimestamp(),
        ...(!storedFirst && typedFirst ? { firstName: typedFirst, displayName: typedFirst } : {}),
        updatedAt: serverTimestamp(),
      });
    } else if (!storedFirst && typedFirst) {
      tx.update(userRef, { firstName: typedFirst, displayName: typedFirst, updatedAt: serverTimestamp() });
    }
  });
  // velio-api creates/updates publicIdentity/{uid} (shortName, verified badge). The public profile doc carries only that name.
  try {
    const identity = await syncPublicIdentity();
    if (identity) await ensureProfileDoc(uid, identity.publicName);
  } catch (error) {
    console.warn("VELIO: public name not synced", error);
  }
  return resolved;
}

/** profiles/{uid} always carries the server-set public name (rules enforce it). */
async function ensureProfileDoc(uid: string, publicName: string) {
  const profileRef = doc(db(), "profiles", uid);
  const snap = await getDoc(profileRef);
  if (!snap.exists()) {
    await setDoc(profileRef, { uid, displayName: publicName, published: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  } else if (asString(snap.data().displayName) !== publicName) {
    await updateDoc(profileRef, { displayName: publicName, updatedAt: serverTimestamp() }).catch(() => undefined);
  }
}

export function stopCloudSession() {
  for (const unsub of unsubs) unsub();
  unsubs.length = 0;
  for (const unsub of messageUnsubs.values()) unsub();
  messageUnsubs.clear();
  chatByPeer.clear();
  jobBuffer.clear();
  blockedPeers.clear();
  threadCache.clear();
  workerJobIds.clear();
  coordFilled.clear();
  openJobsReady = false;
  ownJobsReady = false;
  lastDirectory = [];
  reviewTotals.clear();
  useRatings.getState().reset();
  forgetIdentities();
  useVelio.setState({ identities: {}, myIdentity: null, bookingParties: {}, firstName: null, blockedIds: [] });
  ownOrgNumber = "";
  ownCompanyForm = "";
  recentCloudUid = null;
  recentCloudReady = false;
  setCloudActive(false);
  // Do not reset the customer-start preference here: startGuestSession()/startCloudSession() call this during
  // boot, and wiping it let the background sync push worker profiles into arbetsläget.
}

/** Logged-out browsing: only public, published helper profiles. No jobs, chats or personal data. */
export function startGuestSession() {
  stopCloudSession();
  setProviders([]);
  try {
    const database = db();
    const businesses = new Map<string, Provider>();
    unsubs.push(
      onSnapshot(
        query(collection(database, "businesses"), where("published", "==", true)),
        (snap) => {
          businesses.clear();
          for (const item of snap.docs) {
            const d = item.data();
            if (d.profileVisibility === "private") continue;
            businesses.set(item.id, businessToProvider(item.id, d));
          }
          emitDirectory([...businesses.values()]);
        },
        () => {
          /* Public directory unavailable. The app keeps working with an empty list. */
        },
      ),
    );
    watchReviews();
  } catch {
    /* Firebase not configured in this browser. Browsing still works without helpers. */
  }
}

export function startCloudSession(uid: string) {
  stopCloudSession();
  void import("@/lib/analytics").then(({ logSessionStart }) => logSessionStart(uid));
  setCloudActive(true);
  setProviders([]);
  useVelio.setState({
    directory: [],
    posted: [],
    jobOffers: [],
    chats: {},
    chatJobs: {},
    peers: {},
    conversationByProvider: {},
    addresses: [],
    wallet: emptyWallet(),
    helperEarnings: [],
  });
  const database = db();

  unsubs.push(
    onSnapshot(doc(database, "users", uid), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      ownOrgNumber = asString(data.orgNumber);
      ownCompanyForm = companyFormOf(data.companyForm) || "";
      const state = useVelio.getState();
      const currentUser = firebaseAuth().currentUser;
      const ownAuth = currentUser?.uid === uid ? currentUser : null;
      const sameAccount = state.accountId === uid;
      const contacts = resolveProfileContacts({
        users: data,
        auth: ownAuth,
        previousEmail: sameAccount ? state.profile.email : "",
      });
      useVelio.setState({
        profile: {
          name: cleanName(asString(data.displayName), state.profile.name || "VELIO"),
          email: contacts.email,
          phone: contacts.phone,
          avatar: state.profile.avatar,
        },
        idVerified: data.idVerified === true,
        idMethod: asString(data.idMethod) || null,
        idStatus: asString(data.idStatus) || null,
        verifiedName: asString(data.verifiedName) || null,
        firstName: firstNameOf(asString(data.firstName)) || null,
        ageBand: data.adultVerified === false ? "under_18" : ageBandOf(data.ageBand),
        needsAdultConfirmation: data.ageConfirmationRequired === true && data.adultConfirmed !== true,
      });
    }),
  );

  unsubs.push(watchOwnIdentity(uid));
  unsubs.push(
    onSnapshot(
      query(collection(database, "users", uid, "notifications"), orderBy("createdAt", "desc"), limit(50)),
      (snap) => {
        if (firebaseAuth().currentUser?.uid !== uid) return;
        const incoming = snap.docs.map((item) => {
          const n = item.data();
          return {
            id: item.id,
            kind: "info" as const,
            title: asString(n.title),
            body: asString(n.body),
            ...(asString(n.jobId) ? { jobId: asString(n.jobId) } : {}),
            ...(asString(n.route) ? { route: asString(n.route) } : {}),
            createdAt: asString(n.createdAt),
            read: n.read === true,
          };
        });
        const current = useVelio.getState().appNotifications.filter((n) => !(n.id.startsWith("job-reminder-") || n.id.startsWith("mission-stale-")));
        useVelio.setState({ appNotifications: [...incoming, ...current].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
      },
      () => undefined,
    ),
  );

  const businesses = new Map<string, Provider>();
  const emitBusinesses = () => emitDirectory([...businesses.values()]);
  unsubs.push(
    onSnapshot(query(collection(database, "businesses"), where("published", "==", true)), (snap) => {
      for (const key of [...businesses.keys()]) {
        if (key !== uid) businesses.delete(key);
      }
      for (const item of snap.docs) {
        const d = item.data();
        if (d.profileVisibility === "private" && item.id !== uid) continue;
        businesses.set(item.id, businessToProvider(item.id, d));
      }
      emitBusinesses();
    }),
  );
  unsubs.push(
    onSnapshot(doc(database, "businesses", uid), (snap) => {
      if (!snap.exists() || snap.data().published !== true) {
        businesses.delete(uid);
      } else {
        businesses.set(uid, businessToProvider(uid, snap.data()));
        const area = asString(snap.data().serviceArea);
        const safe = area ? publicServiceArea(area, typeof snap.data().radiusKm === "number" ? snap.data().radiusKm : undefined) : "";
        if (area && safe !== area && /\d/.test(area.split("·")[0] ?? "")) {
          void updateDoc(doc(database, "businesses", uid), { serviceArea: safe, updatedAt: serverTimestamp() }).catch(() => undefined);
        }
      }
      emitBusinesses();
    }),
  );

  watchReviews();
  unsubs.push(...watchRatings(uid));
  void loadOwnPhotos(uid).then((stored) => {
    if (stored?.avatar && firebaseAuth().currentUser?.uid === uid) {
      useVelio.setState({ profile: { ...useVelio.getState().profile, avatar: stored.avatar } });
    }
  });

  unsubs.push(
    onSnapshot(
      query(collection(database, "jobs"), where("status", "==", "open")),
      (snap) => {
        for (const [id, job] of jobBuffer) {
          if (job.ownerId !== uid && !workerJobIds.has(id)) jobBuffer.delete(id);
        }
        for (const item of snap.docs) {
          const data = item.data();
          // Taken by someone else (payment going through) or not open: other workers must not see it.
          if (asString(data.ownerId) !== uid && asString(data.workerId) !== uid && !isJobOpenToWorkers(data)) continue;
          jobBuffer.set(item.id, jobFromDoc(item.id, data));
          scheduleJobCoords(item.id);
        }
        openJobsReady = true;
        emitJobs();
      },
      (error) => {
        console.warn("VELIO: open jobs not loaded", error);
        openJobsReady = true;
        emitJobs();
      },
    ),
  );
  unsubs.push(
    onSnapshot(query(collection(database, "jobs"), where("workerId", "==", uid)), (snap) => {
      for (const id of workerJobIds) {
        if (jobBuffer.get(id)?.ownerId !== uid) jobBuffer.delete(id);
      }
      workerJobIds.clear();
      for (const item of snap.docs) {
        workerJobIds.add(item.id);
        jobBuffer.set(item.id, jobFromDoc(item.id, item.data()));
        scheduleJobCoords(item.id);
      }
      emitJobs();
    }, () => undefined),
  );
  unsubs.push(
    onSnapshot(query(collection(database, "jobs"), where("ownerId", "==", uid)), (snap) => {
      for (const [id, job] of jobBuffer) {
        if (job.ownerId === uid) jobBuffer.delete(id);
      }
      for (const item of snap.docs) {
        jobBuffer.set(item.id, jobFromDoc(item.id, item.data()));
        scheduleJobCoords(item.id);
        void loadOwnJobAddress(item.id, item.data());
      }
      ownJobsReady = true;
      emitJobs();
    }, (error) => {
      console.warn("VELIO: own jobs not loaded", error);
      ownJobsReady = true;
      emitJobs();
    }),
  );

  const offers = new Map<string, CloudOffer>();
  const emitOffers = () => {
    // Offers to or from someone I blocked are hidden.
    const visible = [...offers.values()].filter((offer) => !blockedPeers.has(offer.ownerId) && !blockedPeers.has(offer.jobOwnerId));
    useVelio.setState({ jobOffers: visible });
    void ensureIdentities([...offers.values()].flatMap((offer) => [offer.ownerId, offer.jobOwnerId]));
  };
  const takeOffers = (snap: { docs: { id: string; data: () => DocumentData }[] }, mine: "author" | "owner") => {
    for (const [id, offer] of offers) {
      if (mine === "author" && offer.ownerId === uid) offers.delete(id);
      if (mine === "owner" && offer.jobOwnerId === uid) offers.delete(id);
    }
    for (const item of snap.docs) offers.set(item.id, offerFromDoc(item.id, item.data()));
    emitOffers();
  };
  unsubs.push(onSnapshot(query(collection(database, "offers"), where("ownerId", "==", uid)), (snap) => takeOffers(snap, "author")));
  unsubs.push(
    onSnapshot(query(collection(database, "offers"), where("jobOwnerId", "==", uid)), (snap) => takeOffers(snap, "owner")),
  );

  unsubs.push(
    onSnapshot(
      query(collection(database, "blocks"), where("blockerId", "==", uid)),
      (snap) => {
        const next = new Set(snap.docs.map((item) => asString(item.data().blockedId)).filter(Boolean));
        const changed = new Set([...next, ...blockedPeers].filter((id) => next.has(id) !== blockedPeers.has(id)));
        blockedPeers.clear();
        for (const id of next) blockedPeers.add(id);
        useVelio.setState({ blockedIds: [...next] });
        for (const id of changed) publishThread(id);
        emitOffers();
        emitJobs();
      },
      () => undefined,
    ),
  );

  startRecentAddresses(uid);

  unsubs.push(
    onSnapshot(query(collection(database, "addresses"), where("ownerId", "==", uid)), (snap) => {
      const addresses: SavedAddress[] = snap.docs.map((item) => {
        const data = item.data();
        const lat = typeof data.lat === "number" ? data.lat : undefined;
        const lng = typeof data.lng === "number" ? data.lng : undefined;
        return {
          id: item.id,
          label: asString(data.label) || "Hem",
          line: asString(data.formattedAddress),
          primary: data.isDefault === true,
          lat,
          lng,
        };
      });
      const state = useVelio.getState();
      const still = addresses.some((item) => item.id === state.activeAddressId);
      // The user picked the GPS position, a typed address or a Senaste address: keep it.
      // Before this, every address sync (login, reconnect, saving an address) put Hem back.
      const chosenFree = !still && state.activeAddressId == null && (state.placeChoice === "free" || state.placeChoice === "gps" || (state.placeChoice == null && state.locationOn && Boolean(state.userLocation)));
      const nextActive = still
        ? state.activeAddressId
        : chosenFree
          ? null
          : addresses.find((item) => item.primary)?.id ?? addresses[0]?.id ?? null;
      useVelio.setState({ addresses, activeAddressId: nextActive });
      const recents = useVelio.getState().recentAddresses;
      const pruned = mergeRecentAddresses([recents], { savedLines: addresses.map((item) => item.line) });
      if (pruned.length !== recents.length) useVelio.setState({ recentAddresses: pruned });
    }),
  );

  unsubs.push(
    onSnapshot(query(collection(database, "payouts"), where("ownerId", "==", uid)), (snap) => {
      // payouts/ amounts are in öre. A withdrawal is money leaving VELIO, a transfer is money from a job.
      const stamp = (value: unknown) =>
        value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function" ? (value.toMillis() as number) : 0;
      const txs = snap.docs
        .map((item) => {
          const data = item.data();
          const withdrawal = asString(data.kind) === "withdrawal";
          const kr = Math.round(asNumber(data.amount)) / 100;
          return {
            at: stamp(data.createdAt),
            tx: {
              id: item.id,
              title: withdrawal ? "Uttag" : asString(data.title) || "Betalning för jobb",
              amount: withdrawal ? -kr : kr,
              bucket: withdrawal ? ("sent" as const) : ("available" as const),
              at: whenStamp(data.createdAt) || "Sparad",
              note: withdrawal ? (asString(data.method) === "instant" ? `Direkt · avgift ${(Math.round(asNumber(data.feeOre)) / 100).toLocaleString("sv-SE")} kr` : "Standard") : "",
            },
          };
        })
        .sort((left, right) => right.at - left.at)
        .map((row) => row.tx);
      useVelio.setState({ wallet: { ...normalizeWallet(useVelio.getState().wallet), txs } });
      // Tax notice: money credited to this helper, with its date. Reversed or canceled transfers are left out.
      const helperEarnings = snap.docs.flatMap((item) => {
        const data = item.data();
        if (asString(data.kind) === "withdrawal") return [];
        if (["reversed", "canceled", "failed"].includes(asString(data.status))) return [];
        const amountKr = Math.round(asNumber(data.amount)) / 100;
        const atMs = stamp(data.createdAt);
        return amountKr > 0 && atMs > 0 ? [{ id: item.id, amountKr, atMs }] : [];
      });
      useVelio.setState({ helperEarnings });
      void import("@/lib/velio/wallet-sync").then((m) => m.refreshWalletBalance());
    }),
  );

  unsubs.push(
    onSnapshot(query(collection(database, "chats"), where("participantIds", "array-contains", uid)), (snap) => {
      const live = new Set<string>();
      for (const item of snap.docs) {
        live.add(item.id);
        const data = item.data();
        const participants = stringList(data.participantIds);
        const peer = participants.find((person) => person !== uid) ?? "";
        const jobId = asString(data.jobId);
        rememberChat(peer, item.id, jobId || undefined);
        if (!messageUnsubs.has(item.id)) {
          const unsub = onSnapshot(
            query(collection(database, "chats", item.id, "messages"), orderBy("createdAt", "asc")),
            (messages) => {
              const thread: ChatMsg[] = messages.docs.map((message) => {
                const body = message.data();
                return messageFromFirestore(message.id, body, asString(body.senderId) === uid, clock(body.createdAt));
              });
              threadCache.set(peer, { thread, fallbackName: "Kontakt" });
              publishThread(peer);
            },
          );
          messageUnsubs.set(item.id, unsub);
        }
      }
      for (const [id, unsub] of messageUnsubs) {
        if (!live.has(id)) {
          unsub();
          messageUnsubs.delete(id);
        }
      }
    }),
  );

  const invoiceBuckets = { buyer: new Map<string, VelioInvoice>(), worker: new Map<string, VelioInvoice>() };
  const emitInvoices = () => {
    const merged = new Map<string, VelioInvoice>([...invoiceBuckets.buyer, ...invoiceBuckets.worker]);
    useVelio.setState({ invoices: [...merged.values()] });
  };
  const watchInvoices = (field: "buyerId" | "workerId") =>
    onSnapshot(
      query(collection(database, "invoices"), where(field, "==", uid)),
      (snap) => {
        const bucket = field === "buyerId" ? invoiceBuckets.buyer : invoiceBuckets.worker;
        bucket.clear();
        for (const item of snap.docs) {
          const data = item.data();
          const totalOre = typeof data.totalOre === "number" ? data.totalOre : 0;
          bucket.set(item.id, {
            id: item.id,
            number: asString(data.number),
            status: data.status === "issued" ? "issued" : "draft",
            totalSek: data.kind === "tip" ? totalOre / 100 : Math.round(totalOre / 100),
            title: asString((data.job as { title?: unknown } | undefined)?.title) || "Uppdrag",
            buyerId: asString(data.buyerId),
            workerId: asString(data.workerId),
          });
        }
        emitInvoices();
      },
      () => undefined,
    );
  unsubs.push(watchInvoices("buyerId"));
  unsubs.push(watchInvoices("workerId"));
}

export async function saveAccountProfile(input: { name: string; email: string; phone: string; changed?: "name" | "phone" | "email" }) {
  const uid = uidOrThrow();
  // The name field is the first name. Once the ID check is done the public name comes from the verified name instead.
  const firstName = firstNameOf(input.name);
  const email = input.email.trim();
  const phone = input.phone.trim().slice(0, 32);
  const userPatch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  // Saving one setting must not erase or overwrite another contact that has not loaded yet.
  if (!input.changed || input.changed === "phone") userPatch.phone = phone;
  if (firstName) {
    userPatch.firstName = firstName;
    userPatch.displayName = firstName;
  }
  if (!input.changed || input.changed === "email") userPatch.email = email && EMAIL.test(email) ? email : deleteField();
  await updateDoc(doc(db(), "users", uid), userPatch);
  const identity = await syncPublicIdentity();
  if (identity) await ensureProfileDoc(uid, identity.publicName);
}

/** The first-name question after sign-in (Google, Apple or email without a typed name). */
export async function saveFirstName(value: string) {
  const uid = uidOrThrow();
  const firstName = firstNameOf(value);
  if (!firstName) throw new Error("Skriv ditt förnamn.");
  await updateDoc(doc(db(), "users", uid), { firstName, displayName: firstName, updatedAt: serverTimestamp() });
  const identity = await syncPublicIdentity();
  if (identity) await ensureProfileDoc(uid, identity.publicName);
  return firstName;
}

export async function savePrivateIdentity(input: {
  accountType: "private" | "business";
  orgNumber?: string;
  phone?: string;
  fTax?: "yes" | "no" | "unsure";
  companyForm?: CompanyFormId;
}) {
  const uid = uidOrThrow();
  const patch: Record<string, unknown> = {
    accountType: input.accountType,
    updatedAt: serverTimestamp(),
    orgNumber: input.accountType === "business" && input.orgNumber ? input.orgNumber.trim().slice(0, 32) : deleteField(),
    companyForm: input.accountType === "business" && input.companyForm ? input.companyForm : deleteField(),
    // Plaintext personnummer is never written from the browser. BankID stores it encrypted server-side.
    // Deleting here also clears any legacy value. An enskild firma still stores that number as orgNumber.
    nationalId: deleteField(),
    fSkatt: input.fTax === "yes" ? true : input.fTax === "no" ? false : deleteField(),
  };
  if (input.phone) patch.phone = input.phone.trim().slice(0, 32);
  try {
    await updateDoc(doc(db(), "users", uid), patch);
  } catch {
    const withoutOptional = { ...patch };
    delete withoutOptional.fSkatt;
    delete withoutOptional.companyForm;
    await updateDoc(doc(db(), "users", uid), withoutOptional);
  }
}

/**
 * F-skatt (self-reported): the public flag goes on businesses/{uid}.fSkatt so customers can see the badge.
 * The org/person number is private and goes on users/{uid}.fSkattOrgNr (users is readable only by the owner/admin).
 * Best effort: until the rules allow these fields the writes are refused and publishing still succeeds.
 */
export async function saveFSkatt(input: { fSkatt: boolean; orgNr?: string }) {
  const uid = uidOrThrow();
  try {
    await updateDoc(doc(db(), "businesses", uid), { fSkatt: input.fSkatt, updatedAt: serverTimestamp() });
  } catch (error) {
    console.warn("VELIO: F-skatt flag not saved", error);
  }
  try {
    const number = (input.orgNr ?? "").replace(/\D/g, "").slice(0, 12);
    await updateDoc(doc(db(), "users", uid), {
      fSkatt: input.fSkatt,
      fSkattOrgNr: input.fSkatt && number ? number : deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn("VELIO: F-skatt number not saved", error);
  }
}

/** The signed-in helper's own saved F-skatt choice and private number. */
export async function loadOwnFSkatt(): Promise<{ fSkatt: boolean | null; orgNr: string }> {
  const uid = uidOrThrow();
  let fSkatt: boolean | null = null;
  let orgNr = "";
  try {
    const business = await getDoc(doc(db(), "businesses", uid));
    if (business.exists() && typeof business.data().fSkatt === "boolean") fSkatt = business.data().fSkatt as boolean;
  } catch {
    /* ignore */
  }
  try {
    const user = await getDoc(doc(db(), "users", uid));
    if (user.exists()) {
      const data = user.data();
      if (fSkatt === null && typeof data.fSkatt === "boolean") fSkatt = data.fSkatt as boolean;
      if (typeof data.fSkattOrgNr === "string") orgNr = data.fSkattOrgNr;
      else if (typeof data.orgNumber === "string") orgNr = data.orgNumber;
    }
  } catch {
    /* ignore */
  }
  return { fSkatt, orgNr };
}

export async function publishWorkerProfile(input: {
  displayName: string;
  companyName: string;
  description: string;
  services: string[];
  serviceArea: string;
  city: string;
  sellerKind: "private" | "company";
  orgNumber?: string;
  companyForm?: CompanyFormId;
  fTax?: "yes" | "no" | "unsure";
  lat?: number;
  lng?: number;
  radiusKm?: number;
  profileVisibility?: "public" | "private";
  languages?: string[];
  selfEmployed?: boolean;
  hiringCompany?: boolean;
  /** Default true. */
  published?: boolean;
}) {
  const uid = uidOrThrow();
  const published = input.published !== false;
  // The org number and company form go first so velio-api can decide what the public card shows.
  await savePrivateIdentity({
    accountType: input.sellerKind === "company" ? "business" : "private",
    orgNumber: input.orgNumber,
    companyForm: input.sellerKind === "company" ? input.companyForm : undefined,
    fTax: input.fTax,
  });
  // The public name is set by velio-api: verified first name + initial, or the company name for a legal entity.
  // The rules refuse any other value, so what the person typed is only a suggestion for a company name.
  const legalEntity = input.sellerKind === "company" && input.companyForm !== "enskild_firma";
  const identity = await syncPublicIdentity(legalEntity && input.companyName.trim() ? { companyName: input.companyName.trim() } : {});
  if (!identity) throw new Error("Namnet kunde inte sparas just nu. Försök igen.");
  if (!identity.verified) throw new Error("Gör ID-kontrollen först så att alla vet att du är den du säger.");
  const displayName = identity.publicName;
  const companyName = identity.publicName;
  const description = input.description.trim().slice(0, 12000);
  const serviceNames = input.services.map((item) => item.trim()).filter(Boolean);
  // Public and world-readable: district/city + radius only, never the street or house number.
  const serviceArea = input.serviceArea.trim() ? publicServiceArea(input.serviceArea, input.radiusKm) : "";
  const city = (publicAreaLabel(input.city) || cityLabel(input.city)).replace(/\d+/g, "").trim().slice(0, 80);
  const businessRef = doc(db(), "businesses", uid);
  const profileRef = doc(db(), "profiles", uid);
  const businessSnap = await getDoc(businessRef);
  const cleanLangs = (input.languages ?? []).map((item) => item.trim()).filter(Boolean).slice(0, 10);
  const businessPatch: Record<string, unknown> = {
    companyName,
    published,
    profileVisibility: input.profileVisibility === "private" ? "private" : "public",
    lastActiveAt: serverTimestamp(),
    hiringCompany: input.hiringCompany === true || input.sellerKind === "company",
    ...(cleanLangs.length ? { languages: cleanLangs } : businessSnap.exists() ? { languages: deleteField() } : {}),
    updatedAt: serverTimestamp(),
  };
  if (description) businessPatch.description = description;
  if (serviceNames.length) businessPatch.services = serviceNames;
  if (serviceArea) businessPatch.serviceArea = serviceArea;
  if (input.sellerKind === "company" && input.companyForm) businessPatch.companyForm = input.companyForm;
  else if (businessSnap.exists()) businessPatch.companyForm = deleteField();
  await writeBusinessDoc(businessRef, businessSnap.exists(), uid, businessPatch);
  await saveBusinessGeo(businessRef, input);
  const profilePatch: Record<string, unknown> = {
    displayName,
    published,
    updatedAt: serverTimestamp(),
  };
  if (description) profilePatch.bio = description.slice(0, 2000);
  if (serviceNames.length) profilePatch.categories = serviceNames;
  if (city) profilePatch.city = city;
  const profileSnap = await getDoc(profileRef);
  if (!profileSnap.exists()) {
    await setDoc(profileRef, { uid, ...profilePatch, createdAt: serverTimestamp() });
  } else {
    await updateDoc(profileRef, profilePatch);
  }
  setPreferCustomer(false);
}

/** Retries without companyForm so publishing still works before the rules know that field. */
async function writeBusinessDoc(ref: ReturnType<typeof doc>, exists: boolean, uid: string, patch: Record<string, unknown>) {
  const write = async (body: Record<string, unknown>) => {
    if (!exists) await setDoc(ref, { uid, ...body, createdAt: serverTimestamp() });
    else await updateDoc(ref, body);
  };
  try {
    await write(patch);
  } catch (error) {
    const withoutVisibility = { ...patch };
    delete withoutVisibility.profileVisibility;
    try {
      await write(withoutVisibility);
    } catch (again) {
      if (!("companyForm" in withoutVisibility)) throw error ?? again;
      const rest = { ...withoutVisibility };
      delete rest.companyForm;
      await write(rest);
    }
  }
}

export async function setWorkerVisibility(visibility: "public" | "private") {
  const uid = uidOrThrow();
  await updateDoc(doc(db(), "businesses", uid), {
    profileVisibility: visibility,
    lastActiveAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

const LAST_ACTIVE_STORAGE_KEY = "velio_last_active_ping";

/** Throttled activity ping on app open/login so active helpers stay marked as active and inactive ones age out cleanly. */
export async function touchLastActive(throttleMs = 6 * 60 * 60 * 1000) {
  const uid = firebaseAuth().currentUser?.uid;
  if (!uid) return;
  try {
    const key = `${LAST_ACTIVE_STORAGE_KEY}:${uid}`;
    const prev = typeof localStorage !== "undefined" ? Number(localStorage.getItem(key) || "0") : 0;
    if (prev && Date.now() - prev < throttleMs) return;
    const ref = doc(db(), "businesses", uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await updateDoc(ref, { lastActiveAt: serverTimestamp(), updatedAt: serverTimestamp() });
    if (typeof localStorage !== "undefined") localStorage.setItem(key, String(Date.now()));
  } catch {
    // Non-critical background ping
  }
}

export async function setWorkerOnline(online: boolean) {
  const uid = uidOrThrow();
  await updateDoc(doc(db(), "businesses", uid), {
    online,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Moves the worker's job area (the "outside your work area" prompt and the area chip on the job list).
 * Public fields only: district/city label, ~500 m grid centre and radius. Never the street or exact position.
 */
export async function updateWorkerArea(input: { place: string; lat: number; lng: number; radiusKm: number }) {
  const uid = uidOrThrow();
  if (!Number.isFinite(input.lat) || !Number.isFinite(input.lng)) throw new Error("Platsen saknar koordinater");
  const radiusKm = Math.min(500, Math.max(1, Math.round(input.radiusKm || 15)));
  const label = publicAreaLabel(input.place) || "Sverige";
  await updateDoc(doc(db(), "businesses", uid), {
    serviceArea: publicServiceArea(label, radiusKm),
    ...fuzzCoords({ lat: input.lat, lng: input.lng }),
    radiusKm,
    updatedAt: serverTimestamp(),
  });
  const city = label.replace(/\d+/g, "").trim().slice(0, 80);
  if (city && city !== "Sverige") {
    await updateDoc(doc(db(), "profiles", uid), { city, updatedAt: serverTimestamp() }).catch(() => undefined);
  }
  return { label, radiusKm };
}

/** Separate write so publishing still works if the server rules do not know these fields yet. */
async function saveBusinessGeo(ref: ReturnType<typeof doc>, input: { lat?: number; lng?: number; radiusKm?: number }) {
  const geo: Record<string, unknown> = {};
  if (typeof input.lat === "number" && typeof input.lng === "number" && Number.isFinite(input.lat) && Number.isFinite(input.lng)) {
    Object.assign(geo, fuzzCoords({ lat: input.lat, lng: input.lng }));
  }
  if (typeof input.radiusKm === "number" && input.radiusKm > 0) geo.radiusKm = Math.min(500, Math.round(input.radiusKm));
  if (!Object.keys(geo).length) return;
  try {
    await updateDoc(ref, { ...geo, updatedAt: serverTimestamp() });
  } catch (error) {
    console.warn("VELIO: position not saved", error);
  }
}

export async function deleteWorkerProfile() {
  const uid = uidOrThrow();
  const businessRef = doc(db(), "businesses", uid);
  const snap = await getDoc(businessRef);
  if (snap.exists()) await deleteDoc(businessRef);
  const profileRef = doc(db(), "profiles", uid);
  const profile = await getDoc(profileRef);
  if (profile.exists()) {
    await updateDoc(profileRef, { published: false, updatedAt: serverTimestamp() });
  }
}

export async function createCloudJob(input: {
  serviceId: ServiceId;
  subcategoryId?: string;
  title?: string;
  text: string;
  photos?: string[];
  when: string;
  address: string;
  rate: "hour" | "fixed";
  price: number;
  priceType?: "quote" | "budget" | "fixed" | "hourly";
  estHours?: number;
  lat?: number;
  lng?: number;
  directWorkerId?: string;
  initialStatus?: "open" | "pending_review";
}) {
  const uid = uidOrThrow();
  const service = resolveServiceId(input.serviceId);
  const serviceName = service?.name ?? "Uppdrag";
  const customTitle = input.title?.trim().slice(0, 120) ?? "";
  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: (customTitle || serviceName).slice(0, 120),
    category: serviceName.slice(0, 80),
    status: "pending_review",
    schedule: {
      when: input.when.slice(0, 300),
      serviceId: service?.id ?? input.serviceId,
      ...(input.subcategoryId ? { subcategoryId: input.subcategoryId.slice(0, 40) } : {}),
      ...(customTitle ? { jobTitle: customTitle } : {}),
      ...(input.directWorkerId ? { directWorkerId: input.directWorkerId.slice(0, 128) } : {}),
      rate: input.priceType === "hourly" || input.rate === "hour" ? "hour" : "fixed",
    },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const description = input.text.trim().slice(0, 8000);
  const exactAddress = input.address.trim().slice(0, 300);
  const areaLabel = publicAreaLabel(exactAddress);
  const hasPoint = typeof input.lat === "number" && typeof input.lng === "number" && Number.isFinite(input.lat) && Number.isFinite(input.lng);
  if (description) payload.description = description;
  // Public job: district + ~500 m circle only. Street and exact point go to private/address.
  if (areaLabel) payload.areaLabel = areaLabel;
  if (hasPoint) Object.assign(payload, fuzzCircle({ lat: input.lat as number, lng: input.lng as number }));
  const kind = input.priceType ?? (input.price > 0 ? "fixed" : "quote");
  payload.priceType = kind;
  if (kind !== "quote" && input.price > 0) {
    payload.price = input.price;
    payload.budget = input.price;
  }
  if (kind === "hourly" && input.estHours && input.estHours > 0) payload.estHours = input.estHours;
  const photos = photosForNewJob(input.photos);
  if (photos.length) payload.photos = photos;
  const ref = await addDoc(collection(db(), "jobs"), payload);
  if (exactAddress || hasPoint) {
    const address: Record<string, unknown> = {
      ownerId: uid,
      formattedAddress: exactAddress || areaLabel || "Adress saknas",
      updatedAt: serverTimestamp(),
    };
    if (hasPoint) {
      address.lat = input.lat;
      address.lng = input.lng;
    }
    try {
      await setDoc(doc(db(), "jobs", ref.id, "private", "address"), address);
      privateAddress.set(ref.id, {
        formattedAddress: String(address.formattedAddress),
        ...(hasPoint ? { lat: input.lat as number, lng: input.lng as number } : {}),
      });
    } catch (error) {
      console.warn("VELIO: private job address not saved", error);
    }
  }
  const { publishCloudJob } = await import("@/lib/velio/moderation");
  await publishCloudJob(ref.id);
  return ref.id;
}

export async function deleteCloudJob(jobId: string) {
  const uid = uidOrThrow();
  const existing = jobBuffer.get(jobId);
  if (existing?.ownerId && existing.ownerId !== uid) {
    throw new Error("Du kan bara ta bort dina egna uppdrag.");
  }
  jobBuffer.delete(jobId);
  privateAddress.delete(jobId);
  coordFilled.delete(jobId);
  emitJobs();
  try {
    await deleteDoc(doc(db(), "jobs", jobId, "private", "address")).catch(() => undefined);
    await deleteDoc(doc(db(), "jobs", jobId, "private", "liveLocation")).catch(() => undefined);
    await deleteDoc(doc(db(), "jobs", jobId));
  } catch (error) {
    if (existing) {
      jobBuffer.set(jobId, existing);
      emitJobs();
    }
    if (errorCode(error) === "permission-denied") {
      throw new Error("Ett betalt uppdrag kan inte tas bort.");
    }
    throw error;
  }
}

export type CloudJobEdit = {
  subcategoryId?: string;
  /** Custom title. Empty clears it, so the card shows the service name. */
  title: string;
  text: string;
  when: string;
  /** Exact address. Only written when addressChanged is true. */
  address: string;
  addressChanged: boolean;
  lat?: number;
  lng?: number;
  priceType: "quote" | "budget" | "fixed" | "hourly";
  price: number;
  estHours?: number;
  priceLocked?: boolean;
};

/** Owner edits a posted job. Writes only fields the job create form sets (allowed by isValidJob). */
/** One-tap refresh of an open mission, or republish of an archived one. */
export async function refreshCloudJob(jobId: string) {
  const uid = uidOrThrow();
  const ref = doc(db(), "jobs", jobId);
  const archived = await runTransaction(db(), async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Uppdraget kan inte uppdateras längre.");
    const data = snap.data();
    const archived = data.status === "archived";
    if (data.ownerId !== uid || (!archived && data.status !== "open") || data.workerId || data.assignedWorkerId || jobPriceIsLocked(data)) {
      throw new Error("Uppdraget kan inte uppdateras längre.");
    }
    tx.update(ref, {
      updatedAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
      noticeSentAt: null,
      ...(archived ? {
        status: "open",
        reopenedAt: serverTimestamp(),
        archivedAt: deleteField(),
        renotifiedAt: deleteField(),
        renotifyCount: 0,
      } : {}),
    });
    return archived;
  });
  useVelio.setState((state) => ({
    posted: state.posted.map((job) => job.id === jobId
      ? { ...job, status: archived ? "open" : job.status, updatedAt: Date.now(), lastActiveAt: Date.now() }
      : job).sort((a, b) => Math.max(b.updatedAt || 0, b.lastActiveAt || 0) - Math.max(a.updatedAt || 0, a.lastActiveAt || 0)),
  }));
}

export async function updateCloudJob(jobId: string, input: CloudJobEdit) {
  const uid = uidOrThrow();
  const ref = doc(db(), "jobs", jobId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Uppdraget finns inte längre.");
  const data = snap.data();
  if (asString(data.ownerId) !== uid) throw new Error("Du kan bara redigera dina egna uppdrag.");
  const schedule = data.schedule && typeof data.schedule === "object" ? { ...(data.schedule as Record<string, unknown>) } : {};
  const service = resolveServiceId(asString(schedule.serviceId));
  const serviceName = service?.name ?? "Uppdrag";
  const customTitle = input.title.trim().slice(0, 120);
  if (customTitle) schedule.jobTitle = customTitle;
  else delete schedule.jobTitle;
  if (input.subcategoryId) schedule.subcategoryId = input.subcategoryId.slice(0, 40);
  const when = input.when.trim().slice(0, 300);
  if (when) schedule.when = when;
  // Paid job: the price is locked (firestore.rules jobPriceIsLocked). Leave every price field as it is.
  const priceLocked = input.priceLocked === true || jobPriceIsLocked(data);
  if (!priceLocked) schedule.rate = input.priceType === "hourly" ? "hour" : "fixed";

  const patch: Record<string, unknown> = {
    title: (customTitle || serviceName).slice(0, 120),
    description: input.text.trim().slice(0, 8000),
    schedule,
    updatedAt: serverTimestamp(),
    lastActiveAt: serverTimestamp(),
  };
  if (!priceLocked) {
    patch.priceType = input.priceType;
    if (input.priceType !== "quote" && input.price > 0) {
      patch.price = input.price;
      patch.budget = input.price;
    } else {
      patch.price = deleteField();
      patch.budget = deleteField();
    }
    patch.estHours = input.priceType === "hourly" && input.estHours && input.estHours > 0 ? input.estHours : deleteField();
  }

  const exactAddress = input.address.trim().slice(0, 300);
  let point: { lat: number; lng: number } | null =
    typeof input.lat === "number" && typeof input.lng === "number" && Number.isFinite(input.lat) && Number.isFinite(input.lng)
      ? { lat: input.lat, lng: input.lng }
      : null;
  if (input.addressChanged && exactAddress) {
    if (!point) point = await import("@/lib/velio/geo").then(({ locateAddress }) => locateAddress(exactAddress)).catch(() => null);
    const areaLabel = publicAreaLabel(exactAddress);
    if (areaLabel) patch.areaLabel = areaLabel;
    if (point) Object.assign(patch, fuzzCircle(point));
  }

  const moderation = await import("@/lib/velio/moderation");
  moderation.clearPublishingJobStatus(jobId);
  let needsModeration = false;
  try {
    await runTransaction(db(), async (tx) => {
      const current = await tx.get(ref);
      if (!current.exists()) throw new Error("Uppdraget finns inte längre.");
      const before = current.data();
      const previousSchedule = before.schedule && typeof before.schedule === "object" ? before.schedule : {};
      const titleChanged = asString(previousSchedule.jobTitle).trim() !== input.title.trim().slice(0, 120);
      const previousText = (asString(before.description) || asString(before.title)).trim();
      const descriptionChanged = previousText !== input.text.trim().slice(0, 8000);
      const contentChanged = titleChanged || descriptionChanged;
      const next: Record<string, unknown> = { ...patch };
      if (!titleChanged) {
        next.title = before.title;
      }
      if (!descriptionChanged) {
        delete next.description;
      }
      needsModeration = before.status === "pending_review" || (before.status === "open" && contentChanged);
      if (before.status === "open" && contentChanged) next.status = "pending_review";
      if (before.status === "assigned" && contentChanged) {
        throw new Error("Beskrivningen och titeln för ett bokat uppdrag kan inte ändras här. Föreslå en ändring i chatten.");
      }
      tx.update(ref, next);
    });
  } catch (error) {
    if (errorCode(error) === "permission-denied") {
      throw new Error("Betalda eller klara uppdrag kan inte ändras.");
    }
    throw error;
  }
  if (needsModeration) await moderation.publishCloudJob(jobId);

  if (input.addressChanged && exactAddress) {
    const address: Record<string, unknown> = {
      ownerId: uid,
      formattedAddress: exactAddress,
      updatedAt: serverTimestamp(),
    };
    if (point) {
      address.lat = point.lat;
      address.lng = point.lng;
    }
    try {
      await setDoc(jobAddressRef(jobId), address);
    } catch (error) {
      console.warn("VELIO: private job address not saved", error);
    }
    privateAddress.set(jobId, {
      formattedAddress: exactAddress,
      ...(point ? { lat: point.lat, lng: point.lng } : {}),
    });
  }

  // Refresh the local copy right away; the snapshot listener confirms it.
  const current = jobBuffer.get(jobId);
  if (current) {
    const fresh = await getDoc(ref).catch(() => null);
    const next = fresh?.exists() ? jobFromDoc(jobId, fresh.data()) : current;
    jobBuffer.set(jobId, { ...next, ...(current.ownerName ? { ownerName: current.ownerName } : {}) });
    emitJobs();
  }
}

export async function sendCloudOffer(input: { jobId: string; jobOwnerId: string; amount: number; message: string }) {
  const uid = uidOrThrow();
  if (input.jobOwnerId === uid) throw new Error("Du kan inte skicka en offert på ditt eget uppdrag.");
  const payload: Record<string, unknown> = {
    ownerId: uid,
    jobId: input.jobId.slice(0, 128),
    jobOwnerId: input.jobOwnerId,
    amount: Math.max(0, input.amount),
    status: "pending",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const message = input.message.trim().slice(0, 4000);
  if (message) payload.message = message;
  // Read the job and write the offer in one transaction: a job somebody else already got cannot be taken.
  // Once the job is taken the rules hide it from this worker, so the read itself is refused.
  const offerRef = doc(collection(db(), "offers"));
  try {
    await runTransaction(db(), async (tx) => {
      const job = await tx.get(doc(db(), "jobs", input.jobId));
      if (!job.exists() || !isJobOpenToWorkers(job.data())) throw new Error(JOB_TAKEN_MESSAGE);
      tx.set(offerRef, payload);
    });
  } catch (error) {
    if (errorCode(error) === "permission-denied" || errorCode(error) === "not-found") throw new Error(JOB_TAKEN_MESSAGE);
    throw error;
  }
  notifyPush({ kind: "offer", offerId: offerRef.id });
  return offerRef.id;
}

/**
 * The worker changes the price of an offer the customer has not paid yet: the old offer is withdrawn and a new one
 * is sent, so the amount the customer pays is always the amount in the latest offer (offer amounts are immutable).
 */
export async function replaceCloudOffer(oldOfferId: string, input: { jobId: string; jobOwnerId: string; amount: number; message: string }) {
  const id = await sendCloudOffer(input);
  if (oldOfferId) {
    await updateDoc(doc(db(), "offers", oldOfferId), { status: "withdrawn", updatedAt: serverTimestamp() }).catch(() => undefined);
  }
  return id;
}

/** Throws a friendly Swedish error unless the job can still be taken. Used before a worker messages the customer about it. */
export async function assertJobAvailable(jobId: string) {
  try {
    const job = await getDoc(doc(db(), "jobs", jobId));
    if (!job.exists() || !isJobOpenToWorkers(job.data())) throw new Error(JOB_TAKEN_MESSAGE);
  } catch (error) {
    if (errorCode(error) === "permission-denied" || errorCode(error) === "not-found") throw new Error(JOB_TAKEN_MESSAGE);
    throw error;
  }
}

export async function completeCloudJob(jobId: string) {
  await updateDoc(doc(db(), "jobs", jobId), {
    status: "completed",
    completedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  notifyPush({ kind: "job", jobId });
}

export async function setCloudOfferStatus(id: string, status: CloudOffer["status"]) {
  const uid = uidOrThrow();
  const offerRef = doc(db(), "offers", id);
  if (status !== "accepted") {
    await updateDoc(offerRef, { status, updatedAt: serverTimestamp() });
    return;
  }
  // Accepting is one transaction on the offer and the job: if another worker already got the job, nothing is written.
  const accepted = await runTransaction(db(), async (tx) => {
    const offerSnap = await tx.get(offerRef);
    if (!offerSnap.exists()) throw new Error("Offerten finns inte längre.");
    const offer = offerSnap.data();
    const jobId = asString(offer.jobId);
    const jobOwnerId = asString(offer.jobOwnerId);
    const workerId = asString(offer.ownerId);
    if (!jobId || jobOwnerId !== uid) {
      tx.update(offerRef, { status, updatedAt: serverTimestamp() });
      return null;
    }
    const jobRef = doc(db(), "jobs", jobId);
    const jobSnap = await tx.get(jobRef);
    if (!jobSnap.exists()) throw new Error("Uppdraget finns inte längre.");
    const decision = acceptDecision(jobSnap.data(), workerId);
    if (decision === "taken") throw new Error(JOB_TAKEN_MESSAGE);
    if (asString(offer.status) !== "accepted") tx.update(offerRef, { status, updatedAt: serverTimestamp() });
    if (decision === "ok") {
      const jobPatch: Record<string, unknown> = { status: "assigned", updatedAt: serverTimestamp() };
      if (workerId && workerId !== jobOwnerId) jobPatch.workerId = workerId;
      tx.update(jobRef, jobPatch);
    }
    return { jobId };
  });
  if (!accepted) return;
  notifyPush({ kind: "offer", offerId: id });
  // The other workers' offers on the same job can no longer be won: close them so they do not linger.
  try {
    const others = await getDocs(query(collection(db(), "offers"), where("jobOwnerId", "==", uid)));
    await Promise.all(
      others.docs
        .filter((item) => item.id !== id && asString(item.data().jobId) === accepted.jobId && asString(item.data().status) === "pending")
        .map((item) => updateDoc(item.ref, { status: "declined", updatedAt: serverTimestamp() }).catch(() => undefined)),
    );
  } catch {
    /* Closing the other offers is optional. */
  }
}

export function chatForPeer(peerUid: string) {
  return chatByPeer.get(peerUid) ?? null;
}

/** Blocks a user. The rules then refuse their messages, new chats and offers to me, and my app hides them. */
export async function blockUser(peerUid: string) {
  const uid = uidOrThrow();
  if (!peerUid || peerUid === uid) return;
  await setDoc(doc(db(), "blocks", `${uid}_${peerUid}`), { blockerId: uid, blockedId: peerUid, createdAt: serverTimestamp() });
}

export async function unblockUser(peerUid: string) {
  const uid = uidOrThrow();
  await deleteDoc(doc(db(), "blocks", `${uid}_${peerUid}`));
}

export type ReportReason = "noshow" | "late" | "quality" | "pay" | "abuse" | "off_platform" | "other";

/** Writes a report the admin can list (reports collection, status open). */
export async function reportUser(input: { targetUid: string; jobId?: string; reason: ReportReason; note?: string }) {
  const uid = uidOrThrow();
  const payload: Record<string, unknown> = {
    reporterId: uid,
    targetType: "user",
    targetId: input.targetUid.slice(0, 128),
    targetUid: input.targetUid.slice(0, 128),
    reason: input.reason,
    status: "open",
    createdAt: serverTimestamp(),
  };
  const job = realJobId(input.jobId);
  if (job) payload.jobId = job;
  const note = input.note?.trim().slice(0, 4000);
  if (note) payload.note = note;
  await addDoc(collection(db(), "reports"), payload);
}

export async function sendMissedCall(peerUid: string, callId: string) {
  const meta = chatByPeer.get(peerUid);
  if (!meta) return;
  const id = `missed_${callId}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  if (!id) return;
  await setDoc(doc(db(), "chats", meta.id, "messages", id), {
    senderId: uidOrThrow(),
    text: "Missat samtal",
    createdAt: serverTimestamp(),
  });
  notifyPush({ kind: "message", chatId: meta.id, messageId: id });
}

export type StructuredPayload =
  | { type: "time_confirmation"; date: string; time: string; place: string; service: string }
  | { type: "final_price"; service: string; amount: number; when: string; place: string; hours?: number; rate?: number }
  | { type: "booking_change"; date: string; time: string; place: string; description?: string; service: string }
  | {
      type: "on_the_way";
      place: string;
      etaMin: number;
      etaMax?: number;
      distanceM?: number;
      approximate: boolean;
    };

const chatCreating = new Map<string, Promise<string>>();

/** Direct-booking keys ("bk-…") are not jobs in Firestore. Only real job ids may be stored on a chat. */
function realJobId(jobId?: string) {
  return jobId && !jobId.startsWith("bk-") && jobId.length >= 1 && jobId.length <= 128 ? jobId : undefined;
}

function messageJob(jobId?: string) {
  return jobId && jobId.length >= 1 && jobId.length <= 128 ? jobId : undefined;
}

async function ensureChat(peerUid: string, jobId?: string) {
  const uid = uidOrThrow();
  const known = chatByPeer.get(peerUid)?.id;
  if (known) return known;
  // Two messages sent at once must not create two chats with the same person.
  const pending = chatCreating.get(peerUid);
  if (pending) return pending;
  const task = (async () => {
    const existing = await getDocs(query(collection(db(), "chats"), where("participantIds", "array-contains", uid)));
    const found = existing.docs.find((item) => stringList(item.data().participantIds).includes(peerUid));
    if (found) {
      rememberChat(peerUid, found.id, asString(found.data().jobId) || undefined);
      return found.id;
    }
    const payload: Record<string, unknown> = {
      participantIds: [uid, peerUid],
      createdAt: serverTimestamp(),
    };
    const chatJob = realJobId(jobId);
    if (chatJob) payload.jobId = chatJob;
    const created = await addDoc(collection(db(), "chats"), payload);
    rememberChat(peerUid, created.id, chatJob);
    return created.id;
  })();
  chatCreating.set(peerUid, task);
  try {
    return await task;
  } finally {
    chatCreating.delete(peerUid);
  }
}

export async function sendStructuredMessage(peerUid: string, message: StructuredPayload, jobId?: string) {
  const uid = uidOrThrow();
  if (!peerUid || peerUid === uid) return null;
  const chatId = await ensureChat(peerUid, jobId);
  const payload: Record<string, unknown> = {
    senderId: uid,
    type: message.type,
    createdAt: serverTimestamp(),
  };
  const taggedJob = messageJob(jobId);
  if (taggedJob) payload.jobId = taggedJob;
  if (message.type === "time_confirmation") {
    payload.date = message.date.slice(0, 40);
    payload.time = message.time;
    payload.place = message.place.slice(0, 200);
    payload.service = message.service.slice(0, 80);
    payload.status = "waiting";
  } else if (message.type === "final_price") {
    payload.service = message.service.slice(0, 80);
    payload.amount = Math.max(1, Math.round(message.amount));
    payload.when = message.when.slice(0, 80);
    payload.place = message.place.slice(0, 200);
    payload.status = "waiting";
    if (message.hours && message.hours > 0) payload.hours = message.hours;
    if (message.rate && message.rate > 0) payload.rate = message.rate;
  } else if (message.type === "booking_change") {
    payload.date = message.date.slice(0, 40);
    payload.time = message.time;
    payload.place = message.place.slice(0, 200);
    payload.service = message.service.slice(0, 80);
    payload.status = "pending";
    if (message.description?.trim()) payload.description = message.description.trim().slice(0, 2000);
  } else {
    payload.place = message.place.slice(0, 200);
    payload.etaMin = Math.max(0, Math.round(message.etaMin));
    payload.approximate = message.approximate;
    payload.status = "enroute";
    if (message.etaMax) payload.etaMax = Math.round(message.etaMax);
    if (message.distanceM) payload.distanceM = Math.round(message.distanceM);
  }
  const ref = await addDoc(collection(db(), "chats", chatId, "messages"), payload);
  notifyPush({ kind: "message", chatId, messageId: ref.id });
  try {
    await updateDoc(doc(db(), "chats", chatId), { updatedAt: serverTimestamp() });
  } catch {
    /* The message is already saved. */
  }
  return ref.id;
}

export async function patchStructuredMessage(peerUid: string, messageId: string, patch: Record<string, unknown>) {
  const meta = chatByPeer.get(peerUid);
  if (!meta || !messageId) return;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    // Coordinates live in jobs/{id}/private/liveLocation, never on chat cards. Old values are removed.
    if (key === "lat" || key === "lng" || key === "jobLat" || key === "jobLng") {
      next[key] = deleteField();
      continue;
    }
    next[key] = value === undefined ? deleteField() : value;
  }
  try {
    await updateDoc(doc(db(), "chats", meta.id, "messages", messageId), next);
  } catch (error) {
    if (error && typeof error === "object") {
      (error as { velioCloudOp?: CloudErrorContext }).velioCloudOp = { op: "patchStructuredMessage", path: "chats/*/messages/*" };
    }
    throw error;
  }
  // Status flips (time confirmed, change answered, arrived) notify the other person. ETA ticks do not.
  if (typeof patch.status === "string") notifyPush({ kind: "message", chatId: meta.id, messageId });
}

/** Applies an accepted booking change. Address and description are written only when the proposal includes them. */
export async function applyBookingOnJob(jobId: string, input: { when: string; place?: string; description?: string }) {
  const ref = doc(db(), "jobs", jobId);
  const snap = await getDoc(ref);
  const current = snap.data()?.schedule;
  const schedule = current && typeof current === "object" ? { ...(current as Record<string, unknown>) } : {};
  schedule.when = input.when.slice(0, 300);
  const patch: Record<string, unknown> = { schedule, updatedAt: serverTimestamp() };
  const place = input.place?.trim().slice(0, 300) ?? "";
  if (place) {
    const area = publicAreaLabel(place);
    if (area) patch.areaLabel = area;
  }
  let needsModeration = false;
  if (input.description?.trim() && input.description.trim().slice(0, 8000) !== asString(snap.data()?.description)) {
    patch.description = input.description.trim().slice(0, 8000);
    if (snap.data()?.status === "open") {
      patch.status = "pending_review";
      needsModeration = true;
    }
  }
  await updateDoc(ref, patch);
  if (needsModeration) {
    const { publishCloudJob } = await import("@/lib/velio/moderation");
    await publishCloudJob(jobId);
  }
  if (place) {
    const ownerId = asString(snap.data()?.ownerId);
    await setDoc(jobAddressRef(jobId), { ownerId, formattedAddress: place, updatedAt: serverTimestamp() }).catch((error) => {
      console.warn("VELIO: private address not updated", error);
    });
    privateAddress.set(jobId, { formattedAddress: place });
  }
}

/**
 * Live worker position in jobs/{id}/private/liveLocation (owner + assigned worker only, while assigned).
 * Pass null to clear it when the worker arrives. Never written to the public job or to chat cards.
 */
export async function shareJobPosition(
  jobId: string,
  position: { lat: number; lng: number; etaMin: number; jobLat?: number; jobLng?: number } | null,
) {
  if (!jobId) return;
  const uid = uidOrThrow();
  const ref = doc(db(), "jobs", jobId, "private", "liveLocation");
  if (!position) {
    await deleteDoc(ref).catch(() => undefined);
  } else {
    const live: Record<string, unknown> = {
      workerId: uid,
      lat: position.lat,
      lng: position.lng,
      etaMin: Math.max(0, Math.min(240, Math.round(position.etaMin))),
      updatedAt: serverTimestamp(),
    };
    if (typeof position.jobLat === "number" && typeof position.jobLng === "number") {
      live.jobLat = position.jobLat;
      live.jobLng = position.jobLng;
    }
    await setDoc(ref, live);
  }
  // Remove any legacy public copy on the job (older builds wrote workerLat/workerLng there).
  await updateDoc(doc(db(), "jobs", jobId), {
    workerLat: deleteField(),
    workerLng: deleteField(),
    workerEtaMin: deleteField(),
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);
}

export type LiveLocation = { lat: number; lng: number; etaMin?: number; jobLat?: number; jobLng?: number };

/** Customer / worker view of the live position. Calls back with null when it is gone or not allowed. */
export function watchJobLiveLocation(jobId: string, onChange: (value: LiveLocation | null) => void): Unsubscribe {
  if (!jobId) {
    onChange(null);
    return () => undefined;
  }
  return onSnapshot(
    doc(db(), "jobs", jobId, "private", "liveLocation"),
    (snap) => {
      const data = snap.exists() ? snap.data() : null;
      if (!data || typeof data.lat !== "number" || typeof data.lng !== "number") return onChange(null);
      onChange({
        lat: data.lat,
        lng: data.lng,
        ...(typeof data.etaMin === "number" ? { etaMin: data.etaMin } : {}),
        ...(typeof data.jobLat === "number" && typeof data.jobLng === "number" ? { jobLat: data.jobLat, jobLng: data.jobLng } : {}),
      });
    },
    () => onChange(null),
  );
}

export async function sendPeerMessage(peerUid: string, text: string, jobId?: string) {
  const uid = uidOrThrow();
  const body = text.trim().slice(0, 4000);
  if (!body || !peerUid || peerUid === uid) return;
  const chatId = await ensureChat(peerUid, jobId);
  const payload: Record<string, unknown> = {
    senderId: uid,
    text: body,
    createdAt: serverTimestamp(),
  };
  const taggedJob = messageJob(jobId);
  if (taggedJob) payload.jobId = taggedJob;
  let messageId: string;
  if (/data[ ]*:[ ]*(image|application)/i.test(body)) {
    const { requestModeration } = await import("@/lib/velio/moderation");
    const result = await requestModeration({ purpose: "chat_image", chatId, image: body });
    if (result.decision !== "allow" || !result.messageId) {
      throw new Error(result.userMessage || "Bilden skickades inte.");
    }
    messageId = result.messageId;
  } else {
    const sent = await addDoc(collection(db(), "chats", chatId, "messages"), payload);
    messageId = sent.id;
  }
  notifyPush({ kind: "message", chatId, messageId });
  try {
    await updateDoc(doc(db(), "chats", chatId), { updatedAt: serverTimestamp() });
  } catch {
    /* The message is already saved. A chat touch is optional. */
  }
}

/**
 * Edits my own plain text message (like iMessage: within 15 minutes, at most 5 edits).
 * The earlier text is kept in `history` so both people can tap "Redigerat" and see it.
 * Firestore rules enforce sender, window, edit count and fields on the server.
 */
export async function editPeerMessage(peerUid: string, messageId: string, text: string) {
  const uid = uidOrThrow();
  const meta = chatByPeer.get(peerUid);
  const body = text.trim().slice(0, 4000);
  if (!meta || !messageId) throw new Error("Meddelandet finns inte längre.");
  if (!body) throw new Error("Meddelandet kan inte vara tomt.");
  if (/data[ ]*:[ ]*(image|application)/i.test(body)) throw new Error("Skicka bilden som ett nytt meddelande.");
  const ref = doc(db(), "chats", meta.id, "messages", messageId);
  await runTransaction(db(), async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data();
    if (!data || asString(data.senderId) !== uid) throw new Error("Du kan bara redigera dina egna meddelanden.");
    if (data.unsent === true) throw new Error("Meddelandet har ångrats.");
    const previous = asString(data.text);
    if (previous === body) return;
    const history = Array.isArray(data.history) ? data.history.filter((item: unknown) => typeof item === "string") : [];
    const count = typeof data.editCount === "number" ? data.editCount : 0;
    tx.update(ref, {
      text: body,
      editCount: count + 1,
      editedAt: serverTimestamp(),
      history: [...history, previous].slice(-5),
    });
  });
}

/**
 * Unsends my own plain text message (like iMessage: within 2 minutes). The text and any edit history
 * are deleted from Firestore; only a marker stays so both chats show that a message was unsent.
 */
export async function unsendPeerMessage(peerUid: string, messageId: string) {
  uidOrThrow();
  const meta = chatByPeer.get(peerUid);
  if (!meta || !messageId) throw new Error("Meddelandet finns inte längre.");
  await updateDoc(doc(db(), "chats", meta.id, "messages", messageId), {
    text: deleteField(),
    history: deleteField(),
    unsent: true,
    unsentAt: serverTimestamp(),
  });
}

function addressPayload(input: { label: string; line: string; lat?: number; lng?: number; isDefault: boolean }) {
  const payload: Record<string, unknown> = {
    label: input.label.trim().slice(0, 40) || "Hem",
    formattedAddress: input.line.trim().slice(0, 300),
    isDefault: input.isDefault,
    updatedAt: serverTimestamp(),
  };
  if (typeof input.lat === "number" && Number.isFinite(input.lat)) payload.lat = input.lat;
  else payload.lat = deleteField();
  if (typeof input.lng === "number" && Number.isFinite(input.lng)) payload.lng = input.lng;
  else payload.lng = deleteField();
  return payload;
}

export async function createCloudAddress(input: { label: string; line: string; lat?: number; lng?: number; isDefault: boolean }) {
  const uid = uidOrThrow();
  const payload: Record<string, unknown> = {
    ownerId: uid,
    label: input.label.trim().slice(0, 40) || "Hem",
    formattedAddress: input.line.trim().slice(0, 300),
    isDefault: input.isDefault,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof input.lat === "number" && Number.isFinite(input.lat)) payload.lat = input.lat;
  if (typeof input.lng === "number" && Number.isFinite(input.lng)) payload.lng = input.lng;
  const ref = await addDoc(collection(db(), "addresses"), payload);
  return ref.id;
}

export async function updateCloudAddress(
  id: string,
  input: { label: string; line: string; lat?: number; lng?: number },
) {
  const current = useVelio.getState().addresses.find((item) => item.id === id);
  await updateDoc(doc(db(), "addresses", id), addressPayload({ ...input, isDefault: Boolean(current?.primary) }));
}

export async function deleteCloudAddress(id: string) {
  await deleteDoc(doc(db(), "addresses", id));
  const rest = useVelio.getState().addresses.filter((item) => item.id !== id);
  if (rest.length && !rest.some((item) => item.primary)) {
    await updateDoc(doc(db(), "addresses", rest[0].id), { isDefault: true, updatedAt: serverTimestamp() });
  }
}

export async function makeCloudDefaultAddress(id: string) {
  const uid = uidOrThrow();
  const snap = await getDocs(query(collection(db(), "addresses"), where("ownerId", "==", uid)));
  const batch = writeBatch(db());
  for (const item of snap.docs) {
    batch.update(item.ref, { isDefault: item.id === id, updatedAt: serverTimestamp() });
  }
  await batch.commit();
}

export async function deleteMyCloudData() {
  const uid = uidOrThrow();
  await deleteDoc(recentAddressesRef(uid)).catch(() => undefined);
  const database = db();
  const blocks = await getDocs(query(collection(database, "blocks"), where("blockerId", "==", uid)));
  for (const item of blocks.docs) await deleteDoc(item.ref).catch(() => undefined);
  const chats = await getDocs(query(collection(database, "chats"), where("participantIds", "array-contains", uid)));
  for (const chat of chats.docs) {
    const messages = await getDocs(collection(database, "chats", chat.id, "messages"));
    for (const message of messages.docs) {
      if (asString(message.data().senderId) === uid) {
        try {
          await deleteDoc(message.ref);
        } catch {
          /* A message the rules reject stays until the other person deletes it. */
        }
      }
    }
    try {
      await deleteDoc(chat.ref);
    } catch {
      /* Chat delete is in firestore.rules but not live until that file is deployed. */
    }
  }
  const offers = await getDocs(query(collection(database, "offers"), where("ownerId", "==", uid)));
  for (const item of offers.docs) await deleteDoc(item.ref);
  const jobs = await getDocs(query(collection(database, "jobs"), where("ownerId", "==", uid)));
  for (const item of jobs.docs) {
    try {
      await deleteDoc(doc(database, "jobs", item.id, "private", "address"));
    } catch {
      /* Missing or already removed. */
    }
    try {
      await deleteDoc(item.ref);
    } catch {
      /* Paid jobs are kept for receipts, disputes and DAC7 (firestore.rules). */
    }
  }
  const addresses = await getDocs(query(collection(database, "addresses"), where("ownerId", "==", uid)));
  for (const item of addresses.docs) await deleteDoc(item.ref);
  const businessRef = doc(database, "businesses", uid);
  if ((await getDoc(businessRef)).exists()) await deleteDoc(businessRef);
  const profileRef = doc(database, "profiles", uid);
  if ((await getDoc(profileRef)).exists()) await deleteDoc(profileRef);
  const userRef = doc(database, "users", uid);
  if ((await getDoc(userRef)).exists()) await deleteDoc(userRef);
  return chats.docs.map((item) => item.id);
}

/* ---------- Tilläggsbelopp (jobs/{id}/extraCharges) ---------- */

export type ExtraCharge = {
  id: string;
  workerId: string;
  customerId: string;
  amount: number;
  reason: string;
  status: "pending" | "approved" | "declined";
  paymentStatus: string;
  createdAtMs: number;
};

export type JobMoney = {
  ownerId: string;
  workerId: string;
  offerId: string;
  title: string;
  status: string;
  paymentStatus: string;
  payoutStarted: boolean;
  startSek: number;
};

/** The booked job's money state for the Tilläggsbelopp panel. null when missing or not allowed. */
export function watchJobMoney(jobId: string, onChange: (value: JobMoney | null) => void): Unsubscribe {
  if (!jobId) {
    onChange(null);
    return () => undefined;
  }
  return onSnapshot(
    doc(db(), "jobs", jobId),
    (snap) => {
      const data = snap.exists() ? snap.data() : null;
      if (!data) return onChange(null);
      const workOre = typeof data.workOre === "number" ? data.workOre : 0;
      const payout = asString(data.payoutStatus);
      onChange({
        ownerId: asString(data.ownerId),
        workerId: asString(data.workerId),
        offerId: asString(data.offerId),
        title: asString(data.title),
        status: asString(data.status),
        paymentStatus: asString(data.paymentStatus),
        payoutStarted: Boolean(asString(data.transferId)) || ["paid", "paying", "scheduled"].includes(payout),
        startSek: Math.round(workOre / 100),
      });
    },
    () => onChange(null),
  );
}

export function watchExtraCharges(jobId: string, onChange: (items: ExtraCharge[]) => void): Unsubscribe {
  if (!jobId) {
    onChange([]);
    return () => undefined;
  }
  return onSnapshot(
    collection(db(), "jobs", jobId, "extraCharges"),
    (snap) => {
      const items = snap.docs.map((item) => {
        const data = item.data();
        const status = asString(data.status);
        const created = data.createdAt as { toMillis?: () => number } | undefined;
        return {
          id: item.id,
          workerId: asString(data.workerId),
          customerId: asString(data.customerId),
          amount: typeof data.amount === "number" ? data.amount : 0,
          reason: asString(data.reason),
          status: status === "approved" || status === "declined" ? status : "pending",
          paymentStatus: asString(data.paymentStatus),
          createdAtMs: typeof created?.toMillis === "function" ? created.toMillis() : Date.now(),
        } satisfies ExtraCharge;
      });
      onChange(items.sort((a, b) => a.createdAtMs - b.createdAtMs));
    },
    () => onChange([]),
  );
}

/** The assigned worker asks for an extra amount (whole kronor) with a short reason. */
export async function createExtraCharge(input: { jobId: string; customerId: string; amount: number; reason: string }) {
  const uid = uidOrThrow();
  const amount = Math.round(input.amount);
  const reason = input.reason.trim().slice(0, 200);
  if (!input.jobId || !input.customerId) throw new Error("Bokningen hittades inte");
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000) throw new Error("Ange ett belopp mellan 1 och 100 000 kr");
  if (!reason) throw new Error("Skriv en kort anledning");
  await addDoc(collection(db(), "jobs", input.jobId, "extraCharges"), {
    jobId: input.jobId,
    workerId: uid,
    customerId: input.customerId,
    amount,
    reason,
    status: "pending",
    createdAt: serverTimestamp(),
  });
}

/** Customer says no. Approving goes through the payments API so the charge starts right away. */
export async function declineExtraCharge(jobId: string, extraId: string) {
  await updateDoc(doc(db(), "jobs", jobId, "extraCharges", extraId), { status: "declined", decidedAt: serverTimestamp() });
}

/* ---------- Senaste addresses (users/{uid}/private/recentAddresses) ---------- */

function recentAddressesRef(uid: string) {
  return doc(db(), "users", uid, "private", "recentAddresses");
}

let recentCloudUid: string | null = null;
let recentCloudReady = false;
let recentWriteTimer: ReturnType<typeof setTimeout> | null = null;

/** Writes the local Senaste list to the signed-in user's private document (debounced). */
export async function saveCloudRecentAddresses() {
  const uid = firebaseAuth().currentUser?.uid;
  if (!uid || recentCloudUid !== uid || !recentCloudReady) return;
  if (recentWriteTimer) clearTimeout(recentWriteTimer);
  recentWriteTimer = setTimeout(() => {
    recentWriteTimer = null;
    const state = useVelio.getState();
    if (firebaseAuth().currentUser?.uid !== uid) return;
    void setDoc(recentAddressesRef(uid), {
      ownerId: uid,
      items: recentAddressesForCloud(state.recentAddresses),
      dismissed: state.dismissedRecentAddresses.slice(0, 60),
      updatedAt: serverTimestamp(),
    }).catch((error) => console.warn("VELIO: recent addresses not saved", error));
  }, 400);
}

function sameRecentState(a: RecentAddress[], b: RecentAddress[], da: string[], db_: string[]) {
  return JSON.stringify(recentAddressesForCloud(a)) === JSON.stringify(recentAddressesForCloud(b)) && JSON.stringify(da) === JSON.stringify(db_);
}

/**
 * Loads the user's Senaste list from Firestore, merges it with the local cache and with addresses
 * from the user's own posted jobs and own booking requests, then keeps both sides in sync.
 */
function startRecentAddresses(uid: string) {
  recentCloudUid = uid;
  recentCloudReady = false;
  const state = useVelio.getState();
  // A local list that belongs to another account on this device is never merged into this one.
  if (state.recentAddressesOwner && state.recentAddressesOwner !== uid) {
    useVelio.setState({ recentAddresses: [], dismissedRecentAddresses: [] });
  }
  useVelio.setState({ recentAddressesOwner: uid });

  void (async () => {
    let cloudItems: RecentAddress[] = [];
    let cloudDismissed: string[] = [];
    try {
      const snap = await getDoc(recentAddressesRef(uid));
      if (snap.exists()) {
        cloudItems = parseRecentAddresses(snap.data().items);
        cloudDismissed = parseDismissed(snap.data().dismissed);
      }
    } catch (error) {
      console.warn("VELIO: recent addresses not loaded", error);
    }
    if (firebaseAuth().currentUser?.uid !== uid || recentCloudUid !== uid) return;
    const backfill = await collectPastAddresses(uid).catch(() => [] as RecentAddressInput[]);
    if (firebaseAuth().currentUser?.uid !== uid || recentCloudUid !== uid) return;
    const now = useVelio.getState();
    const dismissed = [...new Set([...cloudDismissed, ...now.dismissedRecentAddresses])].slice(0, 60);
    const merged = mergeRecentAddresses([now.recentAddresses, cloudItems, backfill], {
      savedLines: now.addresses.map((item) => item.line),
      dismissed,
    });
    useVelio.setState({ recentAddresses: merged, dismissedRecentAddresses: dismissed });
    recentCloudReady = true;
    if (!sameRecentState(merged, cloudItems, dismissed, cloudDismissed)) void saveCloudRecentAddresses();

    unsubs.push(
      onSnapshot(
        recentAddressesRef(uid),
        (next) => {
          if (!next.exists() || next.metadata.hasPendingWrites) return;
          const items = parseRecentAddresses(next.data().items);
          const gone = parseDismissed(next.data().dismissed);
          const current = useVelio.getState();
          // Removals are remembered in `dismissed`, so a union never brings a removed address back.
          const dismissed = [...new Set([...gone, ...current.dismissedRecentAddresses])].slice(0, 60);
          const mergedNext = mergeRecentAddresses([items, current.recentAddresses], {
            savedLines: current.addresses.map((item) => item.line),
            dismissed,
          });
          if (!sameRecentState(mergedNext, current.recentAddresses, dismissed, current.dismissedRecentAddresses)) {
            useVelio.setState({ recentAddresses: mergedNext, dismissedRecentAddresses: dismissed });
          }
        },
        () => undefined,
      ),
    );
  })();
}

/** Addresses from the user's own posted jobs (private exact address) and own booking requests in chat. */
async function collectPastAddresses(uid: string): Promise<RecentAddressInput[]> {
  const database = db();
  const out: RecentAddressInput[] = [];
  const stamp = (value: unknown) =>
    value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function" ? (value.toMillis() as number) : 0;
  try {
    const jobs = await getDocs(query(collection(database, "jobs"), where("ownerId", "==", uid)));
    await Promise.all(
      jobs.docs.map(async (job) => {
        const usedAt = stamp(job.data().createdAt) || 1;
        const exact = await readJobAddress(job.id);
        const line = exact?.formattedAddress || asString(job.data().locationLabel);
        if (line) out.push({ line, usedAt, ...(exact?.lat != null && exact.lng != null ? { lat: exact.lat, lng: exact.lng } : {}) });
      }),
    );
  } catch (error) {
    console.warn("VELIO: past job addresses not read", error);
  }
  try {
    const chats = await getDocs(query(collection(database, "chats"), where("participantIds", "array-contains", uid)));
    await Promise.all(
      chats.docs.map(async (chat) => {
        const messages = await getDocs(query(collection(database, "chats", chat.id, "messages"), where("senderId", "==", uid)));
        for (const message of messages.docs) {
          const text = asString(message.data().text);
          if (!text.includes("Var: ")) continue;
          const place = parseBookingMessage(text).place;
          if (place) out.push({ line: place, usedAt: stamp(message.data().createdAt) || 1 });
        }
      }),
    );
  } catch (error) {
    console.warn("VELIO: past booking addresses not read", error);
  }
  // Local bookings on this device (older app versions kept them only locally).
  for (const booking of useVelio.getState().bookings) {
    if (booking.location) out.push({ line: booking.location, usedAt: 1 });
  }
  return out;
}
