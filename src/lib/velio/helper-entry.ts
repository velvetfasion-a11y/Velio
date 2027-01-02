import { ownBusiness, useVelio, type Sheet } from "@/lib/velio/store";
import type { Provider } from "@/lib/velio/data";

const PENDING_KEY = "velio-helper-entry-pending";

type EntryOrigin = { previous: Sheet; fromWebsite: boolean };

let origin: EntryOrigin = { previous: null, fromWebsite: false };
let cached: { uid: string; provider: Provider | null; photosLoaded: boolean } | null = null;
let busy = false;
let pendingLogin = false;

function withTimeout<T>(promise: Promise<T>, ms = 5000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => { window.clearTimeout(timer); resolve(value); },
      (error) => { window.clearTimeout(timer); reject(error); },
    );
  });
}

/** Reads the existing published helper profile. Nothing is written. */
async function loadHelper(uid: string, details = false): Promise<Provider | null> {
  const state = useVelio.getState();
  const local = ownBusiness(state);
  const [{ firebaseAuth, firebaseDb }, firestore] = await Promise.all([
    import("@/lib/firebase/client"),
    import("firebase/firestore"),
  ]);
  if (firebaseAuth().currentUser?.uid !== uid) {
    cached = { uid, provider: local ?? null, photosLoaded: !local || Boolean(local.photos?.length) };
    return local ?? null;
  }
  const db = firebaseDb();
  const { doc, getDoc } = firestore;
  const cloud = await import("@/lib/firebase/cloud");
  const snap = await withTimeout(getDoc(doc(db, "businesses", uid)));
  if (!snap.exists() || snap.data().published !== true) {
    cached = { uid, provider: null, photosLoaded: true };
    return null;
  }
  let provider: Provider = { ...(local ?? {}), ...cloud.businessToProvider(uid, snap.data()) };
  if (local?.photos?.length) provider.photos = local.photos;
  if (local?.photo) provider.photo = local.photo;
  let photosLoaded = Boolean(local?.photos?.length);

  if (details) {
    const [user, photos] = await Promise.all([
      withTimeout(getDoc(doc(db, "users", uid))).catch(() => null),
      withTimeout(getDoc(doc(db, "photos", uid))).catch(() => null),
    ]);
    const u = user?.exists() ? user.data() : null;
    const company = provider.sellerKind === "company";
    if (company && !u) throw new Error("company-details");
    if (u && company) {
      const form = provider.companyForm ?? u.companyForm;
      provider = {
        ...provider,
        orgNumber: typeof u.orgNumber === "string" && u.orgNumber ? u.orgNumber : provider.orgNumber || local?.orgNumber,
        companyForm: form,
        fTax: u.fSkatt === true ? "yes" : u.fSkatt === false ? "no" : provider.fTax,
      };
    }
    if (photos) {
      const work = photos.exists() ? photos.data().work : [];
      provider.photos = Array.isArray(work)
        ? work.filter((src): src is string => typeof src === "string" && src.startsWith("data:"))
        : [];
      photosLoaded = true;
    }
  }
  cached = { uid, provider, photosLoaded };
  return provider;
}

export function existingHelperProfile(): Provider | undefined {
  const s = useVelio.getState();
  if (!s.loggedIn || !s.accountId) return undefined;
  if (cached?.uid === s.accountId) return cached.provider ?? undefined;
  return ownBusiness(s);
}

function rememberLogin(fromWebsite: boolean) {
  pendingLogin = true;
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ at: Date.now(), fromWebsite }));
  } catch {
    /* Memory state still continues after a normal login. */
  }
}

export function clearPendingHelperLogin() {
  pendingLogin = false;
  try { sessionStorage.removeItem(PENDING_KEY); } catch { /* optional */ }
}

export function pendingHelperLogin(): { fromWebsite: boolean } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (raw) {
      const value = JSON.parse(raw) as { at?: number; fromWebsite?: boolean };
      if (typeof value.at === "number" && Date.now() - value.at < 15 * 60 * 1000) {
        return { fromWebsite: value.fromWebsite === true };
      }
      sessionStorage.removeItem(PENDING_KEY);
    }
  } catch {
    /* optional */
  }
  return pendingLogin ? { fromWebsite: origin.fromWebsite } : null;
}

function stillSame(uid: string) {
  const s = useVelio.getState();
  return s.loggedIn && s.accountId === uid;
}

/** One entry for every "Bli hjälpare" button. */
export async function openBecomeHelper(options: { fromWebsite?: boolean } = {}): Promise<void> {
  const s = useVelio.getState();
  const fromWebsite = Boolean(options.fromWebsite);
  if (!s.loggedIn || !s.accountId) {
    origin = { previous: null, fromWebsite };
    rememberLogin(fromWebsite);
    s.openLogin("methods");
    return;
  }
  if (busy) return;
  busy = true;
  const uid = s.accountId;
  const start = { screen: s.screen, sheet: s.sheet };
  try {
    let helper: Provider | null;
    try {
      helper = await loadHelper(uid);
    } catch {
      if (!stillSame(uid)) return;
      const local = ownBusiness(useVelio.getState());
      if (!local) {
        useVelio.getState().showToast("Kunde inte hämta din profil. Försök igen.");
        return;
      }
      helper = local;
      cached = { uid, provider: local, photosLoaded: Boolean(local.photos?.length) };
    }
    if (!stillSame(uid)) return;
    const now = useVelio.getState();
    // The person moved somewhere else while the profile was loading.
    if (now.screen !== start.screen || now.sheet !== start.sheet) return;
    const previous = now.sheet === "menu" || now.sheet === "helper-status" || now.sheet === "onboard" ? null : now.sheet;
    origin = { previous, fromWebsite };
    useVelio.setState({ sheet: helper ? "helper-status" : "onboard", sheetParked: false });
  } finally {
    busy = false;
  }
}

/** First onboarding step. Existing helpers get a fresh copy of their published data. */
export async function openHelperFirstStep(options: { edit?: boolean } = {}): Promise<void> {
  const s = useVelio.getState();
  if (!s.loggedIn || !s.accountId) {
    void openBecomeHelper();
    return;
  }
  const uid = s.accountId;
  if (options.edit || existingHelperProfile()) {
    if (busy) return;
    busy = true;
    const startSheet = s.sheet;
    try {
      const loaded = await loadHelper(uid, true);
      if (!stillSame(uid)) return;
      if (!loaded) {
        useVelio.setState({ sheet: "onboard", sheetParked: false });
        return;
      }
      if (cached && !cached.photosLoaded) {
        throw new Error("photos");
      }
    } catch {
      if (!stillSame(uid)) return;
      // Don't open an editor that could overwrite published data with incomplete values.
      useVelio.getState().showToast("Kunde inte hämta dina uppgifter. Försök igen.");
      return;
    } finally {
      busy = false;
    }
    if (useVelio.getState().sheet !== startSheet) return;
  }
  useVelio.setState({ sheet: "onboard", sheetParked: false });
}

export function leaveHelperEntry() {
  const current = origin;
  origin = { previous: null, fromWebsite: false };
  if (current.fromWebsite) {
    const ref = document.referrer ? new URL(document.referrer) : null;
    if (ref && ref.origin === window.location.origin && !ref.pathname.includes("/app")) {
      window.history.back();
      return;
    }
    window.location.assign((process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "") + "/");
    return;
  }
  useVelio.setState({ sheet: current.previous, sheetParked: false });
}

let readyUid: string | null = null;
let preparing: { uid: string; promise: Promise<void> } | null = null;

export function helperSetupReady(uid: string | null): boolean {
  return Boolean(uid && readyUid === uid);
}

/** Ensures the onboarding form never starts before existing helper data has been read. */
export function prepareHelperSetup(): Promise<void> {
  const s = useVelio.getState();
  const uid = s.accountId;
  if (!s.loggedIn || !uid) return Promise.reject(new Error("signed-out"));
  if (readyUid === uid) return Promise.resolve();
  if (preparing?.uid === uid) return preparing.promise;

  const promise = (async () => {
    const helper = cached?.uid === uid && !cached.provider ? null : await loadHelper(uid, true);
    if (!stillSame(uid)) throw new Error("account-changed");
    if (helper && cached && !cached.photosLoaded) throw new Error("photos");
    if (useVelio.getState().sheet === "onboard") readyUid = uid;
  })().finally(() => {
    if (preparing?.uid === uid) preparing = null;
  });
  preparing = { uid, promise };
  return promise;
}

useVelio.subscribe((state, previous) => {
  if (state.accountId !== previous.accountId) {
    cached = null;
    readyUid = null;
    origin = { previous: null, fromWebsite: false };
    return;
  }
  if (state.sheet !== previous.sheet) {
    if (state.sheet !== "onboard") readyUid = null;
    if (state.sheet !== "onboard" && state.sheet !== "helper-status") {
      cached = null;
    }
  }
});
