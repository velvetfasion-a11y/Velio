import { HelperEntryEffect } from "@/components/velio/helper-entry-effect";
import { useHelperNotificationCount } from "@/components/velio/helper-notification-count";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Home, MessageCircle, User } from "lucide-react";
import { AdultGate } from "@/components/velio/adult-gate";
import { PreregistrationEffect } from "@/components/velio/preregistration-effect";
import { cn } from "@/lib/cn";
import { ownBusiness, useVelio, type Screen } from "@/lib/velio/store";
import { Home as HomeScreen, HomeSheets, InboxScreen, SearchScreen } from "@/components/velio/home";
import dynamic from "next/dynamic";
import { AppHeader } from "@/components/velio/header";
import { unreadCount } from "@/components/velio/chat-chrome";
import { chatRoleForPeer, chatVisibleInMode } from "@/lib/velio/chat-roles";
import { applyHiddenForMe } from "@/lib/velio/chat-actions";
import { Toast } from "@/components/velio/ui";
import { paymentsConnected } from "@/lib/stripe/config";
import { FirstNameSheet } from "@/components/velio/first-name";
import { LegalHost } from "@/components/velio/legal-sheet";
import { markSessionAlive, writeLastPlace } from "@/lib/velio/startup-nav";

/*
 * Only the shell, Home and Toast ship in the first app chunk. Every other screen and sheet is its own
 * chunk, fetched when opened (and warmed in idle time after first paint, see warmChunks), so /?app=1
 * paints without downloading flows, profile, Stripe, maps, calls or Firestore-backed support code.
 */
const loadFlows = () => import("@/components/velio/flows");
const loadProfile = () => import("@/components/velio/profile");
const loadService = () => import("@/components/velio/service");
const loadBusinessHome = () => import("@/components/velio/business-home");
const loadBusinessSetup = () => import("@/components/velio/business-setup");
const loadLogin = () => import("@/components/velio/login");
const loadPayment = () => import("@/components/velio/payment-sheet");
const loadHistory = () => import("@/components/velio/history");
const loadNotifications = () => import("@/components/velio/notifications");
const loadWallet = () => import("@/components/velio/wallet");
const loadCallHost = () => import("@/components/velio/call-host");
const loadSupport = () => import("@/components/velio/support-sheet");

const HistoryScreen = dynamic(() => loadHistory().then((m) => m.HistoryScreen), { ssr: false });
const NotificationsScreen = dynamic(() => loadNotifications().then((m) => m.NotificationsScreen), { ssr: false });
const ServiceScreen = dynamic(() => loadService().then((m) => m.ServiceScreen), { ssr: false });
const ProfileScreens = dynamic(() => loadProfile().then((m) => m.ProfileScreens), { ssr: false });
const TaxGuideHost = dynamic(() => import("@/components/velio/tax-notice").then((m) => m.TaxGuideHost), { ssr: false });
const EmployerGuideHost = dynamic(() => import("@/components/velio/fskatt").then((m) => m.EmployerGuideHost), { ssr: false });
const HelperStatus = dynamic(() => import("@/components/velio/helper-status").then((m) => m.HelperStatus), { ssr: false });
const BusinessSetup = dynamic(() => loadBusinessSetup().then((m) => m.BusinessSetup), { ssr: false });
const WalletScreen = dynamic(() => loadWallet().then((m) => m.WalletScreen), { ssr: false });
const LoginScreen = dynamic(() => loadLogin().then((m) => m.LoginScreen), { ssr: false });
const BusinessHome = dynamic(() => loadBusinessHome().then((m) => m.BusinessHome), { ssr: false });
const PaymentSheet = dynamic(() => loadPayment().then((m) => m.PaymentSheet), { ssr: false });
const CallHost = dynamic(() => loadCallHost().then((m) => m.CallHost), { ssr: false });
const RatingHost = dynamic(() => import("@/components/velio/rating-prompt").then((m) => m.RatingHost), { ssr: false });
const SupportHost = dynamic(() => loadSupport().then((m) => m.SupportHost), { ssr: false });
const JobAlertHost = dynamic(() => import("@/components/velio/job-alert-popup").then((m) => m.JobAlertHost), { ssr: false });
const BankIdSheet = dynamic(() => loadFlows().then((m) => m.BankIdSheet), { ssr: false });
const BankIdGateSheet = dynamic(() => loadFlows().then((m) => m.BankIdGateSheet), { ssr: false });
const BookSheet = dynamic(() => loadFlows().then((m) => m.BookSheet), { ssr: false });
const CartSheet = dynamic(() => loadFlows().then((m) => m.CartSheet), { ssr: false });
const ChatSheet = dynamic(() => loadFlows().then((m) => m.ChatSheet), { ssr: false });
const PlaceSheet = dynamic(() => import("@/components/velio/place-sheet").then((m) => m.PlaceSheet), { ssr: false });
const PaySheet = dynamic(() => loadFlows().then((m) => m.PaySheet), { ssr: false });
const ProviderSheet = dynamic(() => loadFlows().then((m) => m.ProviderSheet), { ssr: false });
const RateSheet = dynamic(() => loadFlows().then((m) => m.RateSheet), { ssr: false });
const ReceiptSheet = dynamic(() => loadFlows().then((m) => m.ReceiptSheet), { ssr: false });
const RequestSheet = dynamic(() => loadFlows().then((m) => m.RequestSheet), { ssr: false });
const SortSheet = dynamic(() => loadFlows().then((m) => m.SortSheet), { ssr: false });
const TrackSheet = dynamic(() => loadFlows().then((m) => m.TrackSheet), { ssr: false });

/** After boot, fetch the remaining chunks one by one in idle time so later taps open instantly. */
function warmChunks() {
  const loaders = [loadFlows, loadService, loadLogin, loadProfile, loadCallHost, loadSupport, loadHistory, loadNotifications, loadWallet, loadBusinessHome, loadBusinessSetup, loadPayment];
  const idle = (fn: () => void) => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout: 4000 });
    else window.setTimeout(fn, 1200);
  };
  const next = () => {
    const load = loaders.shift();
    if (!load) return;
    void load().catch(() => undefined).finally(() => idle(next));
  };
  // Start a few seconds after boot so warming never competes with first paint or the Firebase handshake.
  window.setTimeout(() => idle(next), 4000);
}

/**
 * Visitors with no saved Firebase session and no Google redirect in flight can see the app straight
 * away: auth would only confirm "not signed in". Signed-in users and redirect returns still wait for
 * Firebase so they never see a guest screen flash.
 */
function guestFastPath(): boolean {
  try {
    const ls = window.localStorage;
    for (let i = 0; i < ls.length; i += 1) {
      if (ls.key(i)?.startsWith("firebase:authUser:")) return false;
    }
    const ss = window.sessionStorage;
    if (ss.getItem("velio_google_redirect") === "1") return false;
    for (let i = 0; i < ss.length; i += 1) {
      if (ss.key(i)?.startsWith("firebase:pendingRedirect")) return false;
    }
    return true;
  } catch {
    return false;
  }
}

import { SERVICE_IDS, type ServiceId } from "@/lib/velio/data";

/** Public landing pages link to /?tjanst=<id> (open a category) or /?app=1. Read once, then strip from the URL. */
function takeDeepLink(): ServiceId | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const raw = url.searchParams.get("tjanst");
  if (!raw && !url.searchParams.has("app")) return null;
  url.searchParams.delete("tjanst");
  url.searchParams.delete("app");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return raw && (SERVICE_IDS as readonly string[]).includes(raw) ? (raw as ServiceId) : null;
}

/** Screens and sheets a visitor may open without an account. Everything else asks them to sign in. */
/** Stripe hosted onboarding returns to /?connect=klar (done) or /?connect=igen (link expired). Read once, then strip. */
function takeConnectReturn(): boolean {
  if (typeof window === "undefined") return false;
  const url = new URL(window.location.href);
  if (!url.searchParams.has("connect")) return false;
  url.searchParams.delete("connect");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return true;
}

/** Stripe redirect payments (Klarna / 3DS) return with ?payment_intent=...&redirect_status=... Read once, then strip. */
function takePaymentReturn(): "succeeded" | "processing" | "failed" | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  if (!url.searchParams.has("payment_intent") && !url.searchParams.has("redirect_status")) return null;
  const status = url.searchParams.get("redirect_status");
  for (const key of ["payment_intent", "payment_intent_client_secret", "redirect_status"]) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  if (status === "succeeded") return "succeeded";
  if (status === "processing") return "processing";
  return "failed";
}


let rememberingPlace = false;
/** Saves the current screen/sheet/mode to localStorage while the app is used and when it is hidden or closed. */
function startRememberingPlace() {
  if (rememberingPlace || typeof window === "undefined") return;
  rememberingPlace = true;
  const save = () => writeLastPlace(useVelio.getState());
  save();
  markSessionAlive();
  let last = "";
  useVelio.subscribe((state) => {
    const key = `${state.screen}|${state.sheet}|${state.accountMode}|${state.serviceId}|${state.providerId}|${state.mapMode}|${state.navStack.join(",")}`;
    if (key === last) return;
    last = key;
    save();
  });
  // Keep the timestamp fresh while the app is open, so closing it later still counts as "just closed".
  window.setInterval(save, 60_000);
  window.addEventListener("pagehide", save);
  window.addEventListener("beforeunload", save);
  document.addEventListener("visibilitychange", () => {
    // Only record the place. Switching apps or minimizing never changes where the person is.
    if (document.visibilityState === "hidden") save();
    else save();
  });
}

const guestScreens: Screen[] = ["home", "search", "service"];
const guestSheets = ["provider", "sort", "location", "menu", "filters", "notes"];

const profileScreens: Screen[] = ["profile", "edit", "payments", "bookings", "posted", "business", "verify-id", "settings", "help", "favorites", "addresses", "wallet"];

function ProfileTabNotificationBadge() {
  const count = useHelperNotificationCount();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || count <= 0) return null;
  return (
    <span
      role="img"
      aria-label={`${count} ${count === 1 ? "ny notis" : "nya notiser"}`}
      className="absolute -top-1.5 -right-3 grid h-5 min-w-5 place-items-center rounded-full bg-[#0052FF] px-1 text-[0.6875rem] leading-none font-bold text-white tabular-nums ring-2 ring-white"
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}

export function VelioApp() {
  const screen = useVelio((state) => state.screen);
  const openSheet = useVelio((state) => state.sheet);
  const sheetParked = useVelio((state) => state.sheetParked);
  // Parked sheets stay mounted but hidden while the addresses screen is shown, so their draft survives.
  const sheet = sheetParked ? null : openSheet;
  const addressOpen = useVelio((state) => state.addressOpen);
  const go = useVelio((state) => state.go);
  // Worker mode exists only with a published worker profile; otherwise everyone sees the customer app.
  const hasWorkerProfile = useVelio((state) => Boolean(ownBusiness({ accountId: state.accountId, directory: state.directory, loggedIn: state.loggedIn })));
  const accountMode = useVelio((state) => (state.accountMode === "business" && hasWorkerProfile ? "business" : "customer"));
  const mapMode = useVelio((state) => state.mapMode);
  const fullMap = screen === "service" && mapMode;
  const mainRef = useRef<HTMLElement>(null);
  const [ready, setReady] = useState(false);
  const [navUnreadReady, setNavUnreadReady] = useState(false);
  useEffect(() => {
    setNavUnreadReady(true);
  }, []);
  const bootstrapAuth = useVelio((state) => state.bootstrapAuth);
  const refreshSync = useVelio((state) => state.refreshSync);
  const loggedIn = useVelio((state) => state.loggedIn);
  const checkout = useVelio((state) => state.checkout);
  const checkoutOpen = useVelio((state) => state.checkoutOpen);
  const closeCheckout = useVelio((state) => state.closeCheckout);
  const acceptOffer = useVelio((state) => state.acceptOffer);
  const loginOpen = useVelio((state) => state.loginOpen);
  const openLogin = useVelio((state) => state.openLogin);
  const closeLogin = useVelio((state) => state.closeLogin);

  useLayoutEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    el.scrollTop = 0;
  }, [screen]);

  useEffect(() => {
    // Fetch the login sheet (and Firebase Auth with it) right away, so the helper iframe
    // is ready before the first Google/Apple tap. A tap while that iframe is still loading
    // makes iPhone Safari block the popup.
    void loadLogin().catch(() => undefined);
  }, []);

  useEffect(() => {
    const deepLink = takeDeepLink();
    const connectReturn = takeConnectReturn();
    const paymentReturn = takePaymentReturn();
    const fast = guestFastPath();
    void Promise.resolve(useVelio.persist.rehydrate())
      .then(async () => {
        // Remember where the person is (for reopening on Meddelanden / the work place). Only after the startup
        // decision above, so the boot itself never overwrites the place they left.
        startRememberingPlace();
        useVelio.getState().reconcileNotifications();
        if (fast) {
          // Same signed-out state bootstrapAuth settles on for visitors, applied before first paint.
          useVelio.setState({ loggedIn: false, accountId: null, accountMode: "customer" });
          if (deepLink) useVelio.getState().openService(deepLink);
          setReady(true);
          // Firebase Auth + Firestore (guest directory) load after the first frame instead of blocking it.
          // Let the first app frame paint and settle (~1 s) so Firebase never competes with it for bandwidth or CPU.
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          await new Promise<void>((resolve) => window.setTimeout(resolve, 1000));
          await new Promise<void>((resolve) => {
            const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
            if (w.requestIdleCallback) w.requestIdleCallback(() => resolve(), { timeout: 1500 });
            else window.setTimeout(resolve, 300);
          });
          await bootstrapAuth();
          return;
        }
        await bootstrapAuth();
        if (deepLink) useVelio.getState().openService(deepLink);
        // The business screen's "Få betalt" card refreshes the Stripe status as soon as it mounts.
        if (connectReturn && useVelio.getState().loggedIn) useVelio.getState().go("business");
        if (paymentReturn && useVelio.getState().loggedIn) {
          if (paymentReturn === "succeeded") useVelio.getState().showToast("Betalningen är klar!");
          else if (paymentReturn === "processing") useVelio.getState().showToast("Betalningen behandlas…");
          else useVelio.getState().showToast("Betalningen slutfördes inte. Försök igen.");
          void useVelio.getState().refreshSync();
        }
      })
      .finally(() => {
        setReady(true);
        warmChunks();
      });
  }, [bootstrapAuth]);

  useEffect(() => {
    if (!loggedIn) return;
    void import("@/lib/firebase/cloud").then((m) => m.touchLastActive()).catch(() => undefined);
    const timer = window.setInterval(() => {
      void refreshSync();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [loggedIn, refreshSync]);

  // "Fortsätt med BankID" signs in with Google or e-mail first, then opens BankID verification.
  const bankIdAfterLogin = useVelio((state) => state.bankIdAfterLogin);
  const bankIdGate = useVelio((state) => state.bankIdGate);
  // Signed in, public card loaded, and still no first name: ask for it once.
  const needsFirstName = useVelio((state) => state.myIdentity?.shortName === "Medlem" && !state.firstName);
  useEffect(() => {
    if (!ready || !loggedIn || !bankIdAfterLogin) return;
    useVelio.setState({ bankIdAfterLogin: false, sheet: "bankid" });
  }, [ready, loggedIn, bankIdAfterLogin]);

  // Visitors browse freely. Anything that needs an account opens the sign-in screen instead of failing.
  useEffect(() => {
    if (!ready) return;
    if (loggedIn) {
      if (loginOpen) closeLogin();
      return;
    }
    const screenBlocked = !guestScreens.includes(screen);
    const sheetBlocked = Boolean(sheet) && !guestSheets.includes(sheet as string);
    if (screenBlocked || sheetBlocked || checkoutOpen) {
      useVelio.setState({
        ...(screenBlocked ? { screen: "home" as Screen, navStack: [] as Screen[], mapMode: false } : {}),
        sheet: null,
        checkoutOpen: false,
        loginOpen: "methods",
      });
    }
  }, [ready, loggedIn, screen, sheet, checkoutOpen, loginOpen, closeLogin]);

  const nav: { id: Screen; label: string; icon: typeof Home }[] =
    accountMode === "business"
      ? [
          { id: "home", label: "Uppdrag", icon: Home },
          { id: "inbox", label: "Meddelanden", icon: MessageCircle },
          { id: "profile", label: "Profil", icon: User },
        ]
      : [
          { id: "home", label: "Hem", icon: Home },
          { id: "inbox", label: "Meddelanden", icon: MessageCircle },
          { id: "profile", label: "Profil", icon: User },
        ];

  const navActive = (id: Screen) => {
    if (id === "home") return screen === "home" || screen === "service";
    if (id === "inbox") return screen === "inbox";
    if (id === "wallet") return screen === "wallet";
    if (id === "profile") return profileScreens.includes(screen);
    return screen === id;
  };
  const showChrome =
    screen !== "home" &&
    screen !== "service" &&
    screen !== "history" &&
    screen !== "inbox" &&
    screen !== "notifications";
  // Only chats the active role can see in Meddelanden count, and only messages still shown there
  // (deleted or hidden-for-me messages never light the dot). Counted after mount: read markers are device-local.
  const unread = useVelio((state) => {
    if (!navUnreadReady || !state.loggedIn) return false;
    const mode = state.accountMode === "business" ? "business" : "customer";
    return Object.keys(state.chats).some((key) => {
      if (!key || state.blockedIds.includes(key)) return false;
      if (!chatVisibleInMode(chatRoleForPeer(key, state.accountId || "", { offers: state.jobOffers }), mode)) return false;
      const messages = applyHiddenForMe(key, state.chats[key] ?? []).filter((message) => !message.deleted);
      return unreadCount(key, messages) > 0;
    });
  });

  if (!ready) {
    return (
      <div key="boot" className="flex min-h-dvh items-center justify-center bg-stage">
        <div className="font-serif text-2xl tracking-[0.28em] text-ink">VELIO</div>
        <span className="sr-only" role="status">Laddar VELIO…</span>
      </div>
    );
  }

  return (
    // Distinct keys: React must mount a fresh app frame instead of growing the splash's text node into it,
    // which Chrome counted as one huge layout shift (CLS 0.38–0.48 on /?app=1).
    <div key="app" className="flex min-h-dvh justify-center bg-stage md:items-center md:p-4">
      <div className={cn("velio-frame relative flex h-dvh w-full max-w-phone flex-col overflow-hidden bg-cream md:h-[calc(100dvh-2rem)] md:rounded-[2rem] md:shadow-2xl lg:max-w-5xl lg:rounded-[1.75rem] lg:shadow-[0_24px_60px_rgba(17,17,17,0.10)] xl:max-w-6xl", accountMode === "business" && "velio-biz")}>
        <LegalHost />
        <PreregistrationEffect />
        <HelperEntryEffect />
        {!loggedIn && loginOpen ? (
          <LoginScreen key={loginOpen} start={loginOpen} onClose={closeLogin} />
        ) : (
          <>
            {!loggedIn ? (
              <div className="z-30 flex items-center gap-2 border-b border-line bg-white px-3 py-2">
                <p className="min-w-0 flex-1 text-[1rem] leading-tight text-ink">
                  <span className="font-semibold">Välkommen!</span>
                </p>
                <button type="button" onClick={() => openLogin("methods")} className="h-11 shrink-0 rounded-full bg-brown px-4 text-[1rem] font-semibold text-white">
                  Logga in
                </button>
                <button type="button" onClick={() => openLogin("signup")} className="h-11 shrink-0 rounded-full border border-ink px-3 text-[1rem] font-semibold text-ink">
                  Skapa konto
                </button>
              </div>
            ) : null}
            {showChrome && sheet !== "onboard" && sheet !== "helper-status" && sheet !== "job" && screen !== "wallet" ? <AppHeader /> : null}

            <main
              key={`${screen}-${accountMode}`}
              ref={mainRef}
              className={cn("velio-screen-in min-h-0 flex-1", fullMap ? "flex flex-col overflow-hidden" : "overflow-y-auto pb-[calc(10rem+env(safe-area-inset-bottom))]")}
            >
              {screen === "home" ? (accountMode === "business" ? <BusinessHome /> : <HomeScreen />) : null}
              {screen === "search" ? <SearchScreen /> : null}
              {screen === "inbox" ? <InboxScreen /> : null}
              {screen === "notifications" ? <NotificationsScreen /> : null}
              {screen === "service" ? <ServiceScreen /> : null}
              {screen === "history" ? <HistoryScreen /> : null}
              {screen === "wallet" ? <WalletScreen /> : null}
              {screen !== "wallet" && profileScreens.includes(screen) ? <ProfileScreens /> : null}
            </main>

            {sheet ? null : (
            <nav className="velio-card-in absolute inset-x-4 bottom-3 z-20 flex items-stretch justify-around rounded-[1.6rem] border border-[#ECEEF1] bg-white px-1 py-1 shadow-[0_8px_28px_rgba(17,17,17,0.08)] lg:inset-x-auto lg:bottom-4 lg:left-1/2 lg:w-[30rem] lg:-translate-x-1/2" style={{ marginBottom: "env(safe-area-inset-bottom)" }}>
              {nav.map((item) => {
                const Icon = item.icon;
                const active = navActive(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => go(item.id)}
                    className={cn(
                      "velio-tap flex min-h-14 min-w-16 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-2 text-[1rem] font-medium text-[#4B5563] active:bg-[#F3F4F6]",
                      active && "font-bold text-[#111111]",
                    )}
                  >
                    <span className={cn("relative transition-transform duration-300 [transition-timing-function:var(--ease-pop)]", active ? "scale-105" : "scale-100")}>
                      <Icon className="size-6" strokeWidth={active ? 2.2 : 1.8} />
                      {item.id === "inbox" && unread ? (
                        <span className="absolute -top-0.5 -right-1 grid size-2.5 place-items-center rounded-full bg-white">
                          <span className="size-2 rounded-full bg-[#0052FF]" />
                        </span>
                      ) : null}
                      {item.id === "profile" ? <ProfileTabNotificationBadge /> : null}
                    </span>
                    {item.label}
                  </button>
                );
              })}
            </nav>
            )}

            <Toast />
            {sheetParked && openSheet ? (
              <div hidden aria-hidden="true">
                {openSheet === "book" ? <BookSheet /> : null}
              </div>
            ) : null}
            {sheet === "provider" ? <ProviderSheet /> : null}
            {sheet === "chat" ? <ChatSheet /> : null}
            {sheet === "book" ? <BookSheet /> : null}
            {sheet === "request" ? <RequestSheet /> : null}
            {sheet === "sort" ? <SortSheet /> : null}
            {sheet === "cart" ? <CartSheet /> : null}
            {sheet === "receipt" ? <ReceiptSheet /> : null}
            {sheet === "track" ? <TrackSheet /> : null}
            {sheet === "pay" && !paymentsConnected() ? <PaySheet /> : null}
            {sheet === "rate" ? <RateSheet /> : null}
            <AdultGate />
            {addressOpen ? (
              <div className="absolute inset-0 z-50">
                <PlaceSheet />
              </div>
            ) : null}
            {sheet === "bankid" ? <BankIdSheet /> : null}
            {bankIdGate && loggedIn ? <BankIdGateSheet /> : null}
            {needsFirstName && loggedIn ? <FirstNameSheet /> : null}
            {sheet === "onboard" ? <BusinessSetup /> : null}
            {sheet === "helper-status" ? <HelperStatus /> : null}
            <TaxGuideHost />
            <EmployerGuideHost />
            <HomeSheets />
            <CallHost />
            <RatingHost />
            <SupportHost />
            <JobAlertHost />
            {checkoutOpen && checkout ? (
              <PaymentSheet
                contained
                open
                order={{
                  offerId: checkout.offerId,
                  jobId: checkout.jobId,
                  jobTitle: checkout.jobTitle,
                  workerName: checkout.workerName,
                  whenLabel: checkout.whenLabel,
                  priceSek: checkout.priceSek,
                  extraChargeId: checkout.extraChargeId,
                  tipRequestId: checkout.tipRequestId,
                }}
                onClose={() => closeCheckout()}
                onPaid={() => {
                  if (checkout.offerId !== "demo" && !checkout.extraChargeId && !checkout.tipRequestId) acceptOffer(checkout.offerId);
                  useVelio.getState().checkoutAfter?.();
                }}
              />
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
