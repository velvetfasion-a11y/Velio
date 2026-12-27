import type { ReactNode } from "react";
import QRCode from "qrcode";
import { ArrowRight, Check, ChevronDown, Smartphone } from "lucide-react";
import { appHref, BASE_PATH, href } from "@/lib/velio/seo";
import { APP_STORE_URL, notifyMailto, storeIsLive } from "@/lib/velio/app-store";
import { SUPPORT_EMAIL } from "@/lib/velio/legal-entity";

/** Server-rendered building blocks for the marketing pages. No client JS. */

export const WRAP = "mx-auto w-full max-w-6xl px-5";

/** Where the main "Ladda ner appen" buttons go: the store when released, else the explainer page. */
export function downloadHref() {
  return storeIsLive() ? APP_STORE_URL : href("/ladda-ner");
}

export function Button({ href: to, children, tone = "dark", className = "" }: { href: string; children: ReactNode; tone?: "dark" | "light" | "outline" | "outline-light"; className?: string }) {
  const tones = {
    dark: "bg-[#0052FF] text-white hover:bg-[#0046E0] shadow-[0_8px_24px_rgba(0,82,255,0.28)]",
    light: "bg-white text-ink hover:bg-white/90",
    outline: "border-2 border-ink text-ink hover:bg-soft",
    "outline-light": "border-2 border-white text-white hover:bg-white/10",
  } as const;
  return (
    <a href={to} className={"inline-flex min-h-14 items-center justify-center gap-2 rounded-full px-7 text-[1.0625rem] font-semibold " + tones[tone] + " " + className}>
      {children}
    </a>
  );
}

export function TextLink({ href: to, children, tone = "dark" }: { href: string; children: ReactNode; tone?: "dark" | "light" }) {
  return (
    <a href={to} className={"inline-flex min-h-11 items-center gap-1.5 text-[1.0625rem] font-semibold underline underline-offset-4 " + (tone === "light" ? "text-white" : "text-ink")}>
      {children}
      <ArrowRight className="size-4" aria-hidden="true" />
    </a>
  );
}

async function Qr({ value }: { value: string }) {
  const svg = await QRCode.toString(value, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0b0b0c", light: "#ffffff" } });
  return <div role="img" aria-label="QR-kod till VELIO i App Store" className="size-40 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/**
 * The download call to action. One component, two states:
 * - store link set (app released): App Store button, plus a QR code on desktop (like Uber).
 * - not set yet: a "Kommer snart till App Store" button that is not a link, and a plain way forward: use the web version.
 */
export async function DownloadCta({ tone = "light", notify = false, qr = true, className = "" }: { tone?: "light" | "dark"; notify?: boolean; qr?: boolean; className?: string }) {
  const live = storeIsLive();
  const onDark = tone === "dark";
  const badge = "inline-flex whitespace-nowrap min-h-16 items-center gap-3 rounded-2xl px-6 py-3 text-left " + (onDark ? "bg-white text-ink" : "bg-[#0052FF] text-white hover:bg-[#0046E0]");
  return (
    <div className={"flex flex-col gap-5 sm:flex-row sm:items-center " + className}>
      <div className="flex flex-col items-start gap-3">
        {live ? (
          <a href={APP_STORE_URL} className={badge}>
            <Smartphone className="size-8" aria-hidden="true" />
            <span className="leading-tight">
              <span className="block text-[1rem]">Hämta i</span>
              <span className="block text-[1.5rem] font-semibold">App Store</span>
            </span>
          </a>
        ) : (
          <>
            <div className={badge + " cursor-default"} role="note">
              <Smartphone className="size-8" aria-hidden="true" />
              <span className="leading-tight">
                <span className="block text-[1rem]">Kommer snart till</span>
                <span className="block text-[1.5rem] font-semibold">App Store</span>
              </span>
            </div>
            <TextLink href={appHref()} tone={onDark ? "light" : "dark"}>
              Använd webbversionen så länge
            </TextLink>
            {notify && notifyMailto(SUPPORT_EMAIL) ? (
              <a href={notifyMailto(SUPPORT_EMAIL) ?? ""} className={"inline-flex min-h-11 items-center text-[1.0625rem] underline underline-offset-4 " + (onDark ? "text-white/90" : "text-muted")}>
                Få besked när appen är ute
              </a>
            ) : null}
          </>
        )}
      </div>
      {live && qr ? (
        <div className="hidden items-center gap-4 rounded-2xl bg-white p-3 text-ink md:flex">
          <Qr value={APP_STORE_URL} />
          <p className="max-w-[9rem] text-[1rem] leading-snug font-medium">Skanna med mobilens kamera</p>
        </div>
      ) : null}
    </div>
  );
}

/** Mobile-only bar at the bottom of the screen. Hidden inside the iOS app and the web app (class web-only). */
export function StickyDownloadBar() {
  return (
    <div className="web-only fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
      <a href={downloadHref()} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-full bg-[#0052FF] text-[1.0625rem] font-semibold text-white shadow-[0_8px_24px_rgba(0,82,255,0.28)] hover:bg-[#0046E0]">
        <Smartphone className="size-5" aria-hidden="true" />
        Ladda ner appen
      </a>
    </div>
  );
}

/** Drawn phone with a simplified app screen. Decorative: a picture of the idea, not a screenshot. */
export function PhoneMock({ variant = "customer", className = "" }: { variant?: "customer" | "worker"; className?: string }) {
  const customer = variant === "customer";
  return (
    <div aria-hidden="true" className={"w-[15.5rem] rounded-[2.6rem] border-[7px] border-ink bg-white p-3 text-ink shadow-2xl " + className}>
      <div className="mx-auto mb-3 h-1.5 w-16 rounded-full bg-ink/80" />
      <p className="font-serif text-[1.15rem] font-semibold tracking-[0.28em]">VELIO</p>
      <p className="mt-3 text-[1.05rem] leading-tight font-semibold">{customer ? "Vad behöver du hjälp med?" : "Jobb nära dig"}</p>
      {customer ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {[
            ["Städning", "stad"],
            ["Trädgård", "trad"],
            ["Flytt", "flytt"],
            ["Montering", "mon"],
          ].map(([label, id]) => (
            <div key={id} className="overflow-hidden rounded-xl border border-line">
              <img src={BASE_PATH + "/velio/categories/" + id + "-thumb-360.webp"} alt="" width={180} height={120} className="h-14 w-full object-cover" loading="lazy" />
              <p className="px-2 py-1.5 text-[0.8125rem] font-semibold">{label}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {[
            ["Flytthjälp", "Idag 15:00"],
            ["Städning", "Imorgon 09:00"],
          ].map(([t, w]) => (
            <div key={t} className="rounded-xl border border-line p-2.5">
              <p className="text-[0.9375rem] font-semibold">{t}</p>
              <p className="text-[0.8125rem] text-muted">{w}</p>
              <p className="mt-2 rounded-full bg-[#0052FF] py-1.5 text-center text-[0.8125rem] font-semibold text-white">Skicka offert</p>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 rounded-full bg-[#0052FF] py-2.5 text-center text-[0.875rem] font-semibold text-white">{customer ? "Beskriv jobbet" : "Gå online"}</div>
    </div>
  );
}

export function Section({ id, tone = "white", children, className = "" }: { id?: string; tone?: "white" | "soft" | "dark"; children: ReactNode; className?: string }) {
  const bg = tone === "dark" ? "bg-ink text-white" : tone === "soft" ? "bg-soft text-ink" : "bg-white text-ink";
  return (
    <section id={id} className={"scroll-mt-16 py-14 sm:py-20 " + bg + " " + className}>
      <div className={WRAP}>{children}</div>
    </section>
  );
}

export function H2({ children, sub, tone = "light" }: { children: ReactNode; sub?: string; tone?: "light" | "dark" }) {
  return (
    <div className="max-w-2xl">
      <h2 className="ios-title text-[2rem] sm:text-[2.75rem]">{children}</h2>
      {sub ? <p className={"mt-3 text-[1.1875rem] leading-snug " + (tone === "dark" ? "text-white/80" : "text-muted")}>{sub}</p> : null}
    </div>
  );
}

export function Steps({ items, tone = "light" }: { items: { title: string; body: string }[]; tone?: "light" | "dark" }) {
  return (
    <ol className={"mt-10 grid gap-5 " + (items.length === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-3")}>
      {items.map((item, i) => (
        <li key={item.title} className={"rounded-3xl p-6 " + (tone === "dark" ? "bg-white/10" : "bg-soft")}>
          <span className={"flex size-12 items-center justify-center rounded-full text-[1.25rem] font-bold " + (tone === "dark" ? "bg-white text-ink" : "bg-[#0052FF] text-white")}>{i + 1}</span>
          <h3 className="mt-4 text-[1.3125rem] leading-tight font-semibold">{item.title}</h3>
          <p className={"mt-2 text-[1.0625rem] leading-snug " + (tone === "dark" ? "text-white/80" : "text-muted")}>{item.body}</p>
        </li>
      ))}
    </ol>
  );
}

export function Points({ items, tone = "light" }: { items: { icon: ReactNode; title: string; body: string }[]; tone?: "light" | "dark" }) {
  return (
    <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => (
        <li key={item.title} className={"rounded-3xl p-6 " + (tone === "dark" ? "bg-white/10" : "bg-soft")}>
          <span className={"flex size-12 items-center justify-center rounded-2xl " + (tone === "dark" ? "bg-white text-ink" : "bg-[#0052FF] text-white")}>{item.icon}</span>
          <h3 className="mt-4 text-[1.25rem] leading-tight font-semibold">{item.title}</h3>
          <p className={"mt-2 text-[1.0625rem] leading-snug " + (tone === "dark" ? "text-white/80" : "text-muted")}>{item.body}</p>
        </li>
      ))}
    </ul>
  );
}

export function Faq({ items }: { items: { q: string; a: string }[] }) {
  return (
    <div className="mt-8 max-w-3xl divide-y divide-line border-y border-line">
      {items.map((item) => (
        <details key={item.q} className="group py-1">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-[1.1875rem] font-semibold [&::-webkit-details-marker]:hidden">
            {item.q}
            <ChevronDown className="size-6 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <p className="pb-4 text-[1.0625rem] leading-relaxed text-muted">{item.a}</p>
        </details>
      ))}
    </div>
  );
}

export function Checks({ items }: { items: string[] }) {
  return (
    <ul className="mt-6 space-y-3">
      {items.map((t) => (
        <li key={t} className="flex gap-3 text-[1.125rem] leading-snug">
          <Check className="mt-0.5 size-6 shrink-0" aria-hidden="true" />
          {t}
        </li>
      ))}
    </ul>
  );
}

/** Repeated near the bottom of every page, like Uber's "Det blir enklare med apparna". */
export async function DownloadSection({ variant = "customer", title = "Ladda ner VELIO" }: { variant?: "customer" | "worker"; title?: string }) {
  return (
    <Section id="ladda-ner" tone="dark">
      <div className="grid items-center gap-10 md:grid-cols-[1.2fr_1fr]">
        <div>
          <h2 className="ios-title text-[2.25rem] sm:text-[3.25rem]">{title}</h2>
          <p className="mt-3 max-w-xl text-[1.1875rem] leading-snug text-white/80">
            {variant === "customer" ? "Beskriv jobbet, jämför erbjudanden och betala tryggt. Allt i appen." : "Hitta jobb nära dig, skicka offert och få betalt. Allt i appen."}
          </p>
          <DownloadCta tone="dark" notify className="mt-8" />
          <p className="mt-6 text-[1rem] text-white/70">Appen är för iPhone.</p>
        </div>
        <div className="hidden justify-center md:flex">
          <PhoneMock variant={variant} className="rotate-3" />
        </div>
      </div>
    </Section>
  );
}
