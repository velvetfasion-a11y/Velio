import type { ReactNode } from "react";
import { appHref, href, seoAreas, seoCategories } from "@/lib/velio/seo";

/** Server-rendered chrome for public, indexable pages. No client JS. */

export function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  const graph = Array.isArray(data) ? data : [data];
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

export function PublicHeader() {
  return (
    <header className="velio-safe-pad sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-5">
        <a href={href("/")} className="font-serif text-[1.45rem] font-semibold tracking-[0.28em] text-ink" aria-label="Velio startsida">
          VELIO
        </a>
        <nav aria-label="Huvudmeny" className="flex items-center gap-1 text-[14px] font-medium">
          <a href={`${href("/")}#tjanster`} className="hidden rounded-full px-3 py-2 text-muted hover:text-ink sm:inline-block">
            Tjänster
          </a>
          <a href={href("/about")} className="hidden rounded-full px-3 py-2 text-muted hover:text-ink sm:inline-block">
            Om Velio
          </a>
          <a href={appHref()} data-enter-app="" className="rounded-full bg-ink px-4 py-2 font-semibold text-white">
            Öppna Velio
          </a>
        </nav>
      </div>
    </header>
  );
}

export function PublicFooter() {
  const popular = seoCategories.slice(0, 8);
  const local = seoAreas.slice(0, 6).map((area) => ({ slug: `stadning-${area.slug}`, label: `Städning ${area.prep}` }));
  return (
    <footer className="border-t border-line bg-soft text-[14px] text-muted">
      <div className="mx-auto grid max-w-5xl gap-8 px-5 py-10 sm:grid-cols-4">
        <div>
          <p className="font-serif text-[1.3rem] font-semibold tracking-[0.28em] text-ink">VELIO</p>
          <p className="mt-3 leading-relaxed">Boka pålitlig hemhjälp i ditt område. Hjälpare och kunder möts, chattar och gör upp i appen.</p>
          <p className="mt-3">
            <a href="https://velio.nu" className="text-ink underline-offset-2 hover:underline">
              velio.nu
            </a>
          </p>
        </div>
        <FooterColumn title="Tjänster">
          {popular.map((category) => (
            <li key={category.slug}>
              <a href={href(category.slug)} className="hover:text-ink">
                {category.name}
              </a>
            </li>
          ))}
        </FooterColumn>
        <FooterColumn title="I Stockholm">
          {local.map((item) => (
            <li key={item.slug}>
              <a href={href(item.slug)} className="hover:text-ink">
                {item.label}
              </a>
            </li>
          ))}
        </FooterColumn>
        <FooterColumn title="Velio">
          <li>
            <a href={href("/about")} className="hover:text-ink">
              Om Velio
            </a>
          </li>
          <li>
            <a href={href("/privacy")} className="hover:text-ink">
              Integritetspolicy
            </a>
          </li>
          <li>
            <a href={href("/terms")} className="hover:text-ink">
              Användarvillkor
            </a>
          </li>
          <li>
            <a href={href("/krediter")} className="hover:text-ink">
              Bildkällor
            </a>
          </li>
          <li>
            <a href={appHref()} data-enter-app="" className="hover:text-ink">
              Logga in
            </a>
          </li>
        </FooterColumn>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-5xl px-5 py-5 text-[13px]">© {new Date().getFullYear()} Velio · velio.nu</p>
      </div>
    </footer>
  );
}

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-[12px] font-semibold tracking-wide text-ink uppercase">{title}</p>
      <ul className="mt-3 space-y-2">{children}</ul>
    </div>
  );
}

export function PublicPage({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-white text-ink">
      <PublicHeader />
      <main className="flex-1">{children}</main>
      <PublicFooter />
    </div>
  );
}

/** Long-form text page (legal, about). */
export function Prose({ title, updated, lead, children }: { title: string; updated?: string; lead?: string; children: ReactNode }) {
  return (
    <article className="mx-auto max-w-3xl px-5 py-10 sm:py-14">
      <h1 className="ios-title text-[2.2rem] sm:text-[2.8rem]">{title}</h1>
      {updated ? <p className="mt-2 text-[13px] text-muted">Senast uppdaterad {updated}</p> : null}
      {lead ? <p className="mt-5 text-[17px] leading-relaxed text-muted">{lead}</p> : null}
      <div className="velio-prose mt-8">{children}</div>
    </article>
  );
}
