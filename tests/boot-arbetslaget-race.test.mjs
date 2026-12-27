import test from "node:test";
import assert from "node:assert/strict";

// Reproduces the signed-in TestFlight boot sequence (build 1.0.0 (2612271720)) that still landed on
// "Du är i arbetsläget" about a second after launch:
//   merge() -> Firebase boot calls stopCloudSession() -> businesses snapshot -> emitDirectory(own worker profile)
//   -> account/session sync applyMe({ account: { accountMode: "business" } }).
// Each boot runs in its own process-like module instance is not possible, so the boot context is set in
// localStorage BEFORE the store module is imported (readBootContext runs inside merge on rehydrate).

const mem = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
};
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();
globalThis.window = globalThis;
window.localStorage = globalThis.localStorage;
window.sessionStorage = globalThis.sessionStorage;
window.location = { search: "?app=1", href: "https://velio.nu/?app=1", hostname: "velio.nu" };
window.addEventListener = () => {};
window.removeEventListener = () => {};
globalThis.document = { querySelector: () => null, addEventListener: () => {}, removeEventListener: () => {}, visibilityState: "visible" };

const UID = "julia-uid";
const ownProfile = {
  id: UID,
  serviceId: "stad",
  serviceIds: ["stad"],
  title: "Städning",
  about: "Städar i Stockholm",
  price: 350,
  name: "Julia",
  offers: [],
  areas: [],
};

async function boot({ persistedMode, lastPlace }) {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(
    "velio-v6",
    JSON.stringify({ state: { accountMode: persistedMode, profile: { name: "Julia", phone: "", email: "" } }, version: 0 }),
  );
  if (lastPlace) localStorage.setItem("velio-last-place", JSON.stringify(lastPlace));
  const { createJiti } = await import("jiti");
  // Fresh module instances per boot so the persist store re-reads storage.
  const jiti = createJiti(import.meta.url + "?boot=" + Math.random(), {
    alias: { "@": new URL("../src", import.meta.url).pathname },
    fsCache: false,
    
  });
  const store = await jiti.import(new URL("../src/lib/velio/store.ts", import.meta.url).pathname);
  const cloud = await jiti.import(new URL("../src/lib/firebase/cloud.ts", import.meta.url).pathname);
  const session = await jiti.import(new URL("../src/lib/firebase/session.ts", import.meta.url).pathname);
  await store.useVelio.persist.rehydrate();
  return { s: store.useVelio, cloud, session };
}

const meBusiness = {
  authenticated: true,
  account: { id: UID, provider: "password", name: "Julia", phone: "", email: "", accountMode: "business", idVerified: true },
  jobs: [],
  conversations: [],
};

test("TestFlight boot: persisted business + Firebase restart + own worker profile + business account sync stays on customer Hem", async () => {
  const { s, cloud, session } = await boot({ persistedMode: "business", lastPlace: null });
  assert.equal(s.getState().accountMode, "customer", "merge resets persisted business to customer");
  assert.equal(s.getState().screen, "home");
  assert.equal(session.prefersCustomer(), true);

  // Firebase boot: startGuestSession()/startCloudSession() both begin with stopCloudSession().
  cloud.stopCloudSession();
  assert.equal(session.prefersCustomer(), true, "stopCloudSession must not wipe the customer start");
  cloud.stopCloudSession();
  assert.equal(session.prefersCustomer(), true);

  // Signed in.
  s.setState({ loggedIn: true, accountId: UID });

  // Firestore businesses snapshot containing the user's own worker profile.
  cloud.emitDirectory([ownProfile, { ...ownProfile, id: "someone-else", name: "Anna" }]);
  assert.ok(s.getState().listing, "own listing is populated so Business mode is ready when the user switches");
  assert.equal(s.getState().providerId, UID);
  assert.equal(s.getState().accountMode, "customer", "directory sync must never switch to arbetslaget");
  assert.equal(s.getState().screen, "home");

  // Background account/session sync says the remote account is in business mode.
  s.getState().applyMe(meBusiness);
  assert.equal(s.getState().accountMode, "customer", "applyMe must not flip customer -> business");
  assert.equal(s.getState().screen, "home");

  s.getState().applyAccountFlags(meBusiness.account);
  assert.equal(s.getState().accountMode, "customer", "applyAccountFlags must not flip customer -> business");

  // A later directory snapshot (photos/reviews refresh) still does not flip.
  cloud.emitDirectory([ownProfile]);
  assert.equal(s.getState().accountMode, "customer");

  // The person explicitly taps Utförare / Byt till arbetsläge.
  s.getState().setAccountMode("business");
  assert.equal(s.getState().accountMode, "business", "explicit switch to arbetslaget still works");

  // Sync while in arbetslaget keeps arbetslaget.
  s.getState().applyMe(meBusiness, { keepPlace: true });
  assert.equal(s.getState().accountMode, "business");
  cloud.emitDirectory([ownProfile]);
  assert.equal(s.getState().accountMode, "business");

  // Switching back to customer sticks through sync.
  s.getState().setAccountMode("customer");
  assert.equal(s.getState().accountMode, "customer");
  cloud.stopCloudSession();
  cloud.emitDirectory([ownProfile]);
  s.getState().applyMe(meBusiness, { keepPlace: true });
  assert.equal(s.getState().accountMode, "customer");
});

test("Reopening 2 minutes after closing in arbetslaget resumes arbetslaget through the same boot sync", async () => {
  const { s, cloud } = await boot({
    persistedMode: "business",
    lastPlace: {
      screen: "home",
      sheet: null,
      navStack: [],
      accountMode: "business",
      serviceId: null,
      providerId: null,
      mapMode: false,
      at: Date.now() - 2 * 60_000,
      v: 2,
    },
  });
  assert.equal(s.getState().accountMode, "business", "valid recent arbetslaget resume keeps business");
  s.setState({ loggedIn: true, accountId: UID });
  cloud.stopCloudSession();
  cloud.emitDirectory([ownProfile]);
  s.getState().applyMe(meBusiness, { keepPlace: true });
  assert.equal(s.getState().accountMode, "business");
});

test("Refresh (reload) with a recent arbetslaget snapshot still starts on customer Hem after sync", async () => {
  globalThis.performance = { getEntriesByType: () => [{ type: "reload" }] };
  try {
    const { s, cloud } = await boot({
      persistedMode: "business",
      lastPlace: {
        screen: "home",
        sheet: null,
        navStack: [],
        accountMode: "business",
        serviceId: null,
        providerId: null,
        mapMode: false,
        at: Date.now() - 60_000,
        v: 2,
      },
    });
    assert.equal(s.getState().accountMode, "customer");
    assert.equal(s.getState().screen, "home");
    s.setState({ loggedIn: true, accountId: UID });
    cloud.stopCloudSession();
    cloud.emitDirectory([ownProfile]);
    s.getState().applyMe(meBusiness);
    assert.equal(s.getState().accountMode, "customer");
    assert.equal(s.getState().screen, "home");
  } finally {
    delete globalThis.performance;
  }
});
