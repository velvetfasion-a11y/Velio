import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Home, MessageCircle, User, Wallet } from "lucide-react";
import { cn } from "@/lib/cn";
import { useVelio, type Screen } from "@/lib/velio/store";
import { Home as HomeScreen, HomeSheets, InboxScreen, SearchScreen } from "@/components/velio/home";
import { HistoryScreen } from "@/components/velio/history";
import { NotificationsScreen } from "@/components/velio/notifications";
import { ServiceScreen } from "@/components/velio/service";
import { ProfileScreens } from "@/components/velio/profile";
import { BusinessSetup } from "@/components/velio/business-setup";
import { WalletScreen } from "@/components/velio/wallet";
import { LoginScreen } from "@/components/velio/login";
import { AppHeader } from "@/components/velio/header";
import { BusinessHome } from "@/components/velio/business-home";
import {
  BankIdSheet,
  BankIdGateSheet,
  BookSheet,
  CartSheet,
  ChatSheet,
  LocationSheet,
  PaySheet,
  ProviderSheet,
  RateSheet,
  ReceiptSheet,
  RequestSheet,
  SortSheet,
  TrackSheet,
} from "@/components/velio/flows";
import { Toast } from "@/components/velio/ui";
import { PaymentSheet } from "@/components/velio/payment-sheet";
import { paymentsConnected } from "@/lib/stripe/config";
import { CallHost } from "@/components/velio/call-host";
import { SupportHost } from "@/components/velio/support-sheet";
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

const guestScreens: Screen[] = ["home", "search", "service"];
const guestSheets = ["provider", "sort", "location", "menu", "filters", "notes"];

const profileScreens: Screen[] = ["profile", "edit", "payments", "bookings", "posted", "business", "verify-id", "settings", "help", "favorites", "addresses", "wallet"];

export function VelioApp() {
  const screen = useVelio((state) => state.screen);
  const sheet = useVelio((state) => state.sheet);
  const addressOpen = useVelio((state) => state.addressOpen);
  const go = useVelio((state) => state.go);
  const accountMode = useVelio((state) => state.accountMode);
  const mapMode = useVelio((state) => state.mapMode);
  const fullMap = screen === "service" && mapMode;
  const mainRef = useRef<HTMLElement>(null);
  const [ready, setReady] = useState(false);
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
    const deepLink = takeDeepLink();
    const connectReturn = takeConnectReturn();
    void Promise.resolve(useVelio.persist.rehydrate())
      .then(async () => {
        useVelio.getState().reconcileNotifications();
        await bootstrapAuth();
        if (deepLink) useVelio.getState().openService(deepLink);
        // The business screen's "Få betalt" card refreshes the Stripe status as soon as it mounts.
        if (connectReturn && useVelio.getState().loggedIn) useVelio.getState().go("business");
      })
      .finally(() => setReady(true));
  }, [bootstrapAuth]);

  useEffect(() => {
    if (!loggedIn) return;
    const timer = window.setInterval(() => {
      void refreshSync();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [loggedIn, refreshSync]);

  // "Fortsätt med BankID" signs in with Google or e-mail first, then opens BankID verification.
  const bankIdAfterLogin = useVelio((state) => state.bankIdAfterLogin);
  const bankIdGate = useVelio((state) => state.bankIdGate);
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
          { id: "home", label: "Hem", icon: Home },
          { id: "wallet", label: "Saldo", icon: Wallet },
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
    if (id === "profile") return profileScreens.includes(screen) && screen !== "wallet";
    return screen === id;
  };
  const showChrome =
    screen !== "home" &&
    screen !== "service" &&
    screen !== "history" &&
    screen !== "inbox" &&
    screen !== "notifications";
  const unread = useVelio((state) => Object.keys(state.chats).some((key) => (state.chats[key]?.length ?? 0) > 0));

  if (!ready) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-stage">
        <div className="font-serif text-2xl tracking-[0.28em] text-paper/80">VELIO</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh justify-center bg-stage md:items-center md:p-4">
      <div className={cn("relative flex h-dvh w-full max-w-phone flex-col overflow-hidden bg-cream md:h-[calc(100dvh-2rem)] md:rounded-[2rem] md:shadow-2xl lg:max-w-5xl lg:rounded-[1.75rem] lg:shadow-[0_24px_60px_rgba(17,17,17,0.10)] xl:max-w-6xl", accountMode === "business" && "velio-biz")}>
        {!loggedIn && loginOpen ? (
          <LoginScreen key={loginOpen} start={loginOpen} onClose={closeLogin} />
        ) : (
          <>
            {!loggedIn ? (
              <div className="z-30 flex items-center gap-2 border-b border-line bg-white px-3 py-2">
                <p className="min-w-0 flex-1 text-[12px] leading-tight text-ink">
                  <span className="font-semibold">Utforska VELIO</span>
                  <span className="text-muted"> — logga in för att boka eller jobba</span>
                </p>
                <button type="button" onClick={() => openLogin("methods")} className="h-9 shrink-0 rounded-full bg-brown px-4 text-[13px] font-semibold text-white">
                  Logga in
                </button>
                <button type="button" onClick={() => openLogin("email")} className="h-9 shrink-0 rounded-full border border-line px-3 text-[13px] font-semibold text-ink">
                  Skapa konto
                </button>
              </div>
            ) : null}
            {showChrome && sheet !== "onboard" && sheet !== "job" ? <AppHeader /> : null}

            <main
              key={`${screen}-${accountMode}`}
              ref={mainRef}
              className={cn("velio-screen-in min-h-0 flex-1", fullMap ? "flex flex-col overflow-hidden" : "overflow-y-auto pb-[calc(8rem+env(safe-area-inset-bottom))]")}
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
                      "velio-tap flex min-h-14 min-w-16 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-2 text-[11px] font-medium text-[#4B5563] active:bg-[#F3F4F6]",
                      active && "font-bold text-[#111111]",
                    )}
                  >
                    <span className={cn("relative transition-transform duration-300 [transition-timing-function:var(--ease-pop)]", active ? "scale-105" : "scale-100")}>
                      <Icon className="size-6" strokeWidth={active ? 2.2 : 1.8} />
                      {item.id === "inbox" && unread ? (
                        <span className="absolute -top-0.5 -right-1 grid size-2.5 place-items-center rounded-full bg-white">
                          <span className="velio-live size-2 text-[#2563EB]" />
                        </span>
                      ) : null}
                    </span>
                    {item.label}
                  </button>
                );
              })}
            </nav>
            )}

            <Toast />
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
            {addressOpen ? (
              <div className="absolute inset-0 z-50">
                <LocationSheet />
              </div>
            ) : null}
            {sheet === "bankid" ? <BankIdSheet /> : null}
            {bankIdGate && loggedIn ? <BankIdGateSheet /> : null}
            {sheet === "onboard" ? <BusinessSetup /> : null}
            <HomeSheets />
            <CallHost />
            <SupportHost />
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
                }}
                onClose={() => closeCheckout()}
                onPaid={() => {
                  if (checkout.offerId !== "demo") acceptOffer(checkout.offerId);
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
