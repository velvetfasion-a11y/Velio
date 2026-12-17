"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";

function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-stage">
      <div className="font-serif text-2xl tracking-[0.28em] text-paper/80">VELIO</div>
      {/* Screen-reader status in the body font: also starts the Inter download before the app paints, so text doesn't re-render late. */}
      <span className="sr-only" role="status">Laddar VELIO…</span>
    </div>
  );
}

const loadApp = () => import("@/components/velio/VelioApp").then((mod) => mod.VelioApp);
const VelioApp = dynamic(loadApp, { ssr: false, loading: Splash });

/**
 * First-time anonymous visitors (and crawlers) get the pre-rendered landing page with no Firebase or
 * Stripe JS. Returning visitors, deep links (?tjanst=, Stripe/Firebase returns) and installed PWAs go
 * straight to the app: the inline boot script in app/page.tsx flags them before first paint.
 */
export function AppGate({ children }: { children: ReactNode }) {
  const [app, setApp] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (root.dataset.velio === "app") {
      setApp(true);
      return;
    }
    let warmed = false;
    const warm = (event: Event) => {
      if (warmed) return;
      const target = event.target as Element | null;
      if (!target?.closest?.("a[data-enter-app]")) return;
      warmed = true;
      void loadApp();
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[data-enter-app]") as HTMLAnchorElement | null;
      if (!link) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      event.preventDefault();
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
      try {
        window.localStorage.setItem("velio-entered", "1");
      } catch {
        // Private mode: the app still opens, the landing just shows again next visit.
      }
      root.dataset.velio = "app";
      window.scrollTo(0, 0);
      setApp(true);
    };
    document.addEventListener("pointerover", warm, { passive: true });
    document.addEventListener("touchstart", warm, { passive: true });
    document.addEventListener("focusin", warm);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("pointerover", warm);
      document.removeEventListener("touchstart", warm);
      document.removeEventListener("focusin", warm);
      document.removeEventListener("click", onClick);
    };
  }, []);

  if (app) return <VelioApp />;
  return (
    <>
      <div id="velio-landing">{children}</div>
      <div id="velio-boot" aria-hidden="true">
        <Splash />
      </div>
    </>
  );
}

/** The app UI on its own route (/app/): the same app as inside the iOS shell and behind the gate, with no marketing page in front. */
export function AppEntry() {
  return <VelioApp />;
}
