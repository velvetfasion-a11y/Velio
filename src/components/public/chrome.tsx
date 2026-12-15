import type { ReactNode } from "react";
import { appHref, href, seoAreas, seoCategories } from "@/lib/velio/seo";
import { downloadHref } from "@/components/marketing/parts";
import { SUPPORT_EMAIL } from "@/lib/velio/legal-entity";

/** Server-rendered chrome for public, indexable pages. No client JS. */

export function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  const graph = Array.isArray(data) ? data : [data];
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

export function PublicHeader({ wide = false }: { wide?: boolean }) {
  const inner = wide ? "max-w-6xl" : "max-w-5xl";
  const link = "min-h-11 items-center rounded-full px-3 text-[1rem] font-semibold text-ink hover:bg-soft";
  return (
    <header className="velio-safe-pad sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur">
      <div className={"mx-auto flex h-16 items-center justify-between gap-3 px-5 " + inner}>
        <a href={href("/")} className="font-serif text-[1.45rem] font-semibold tracking-[0.28em] text-ink" aria-label="VELIO startsida">
          VELIO
        </a>
        <nav aria-label="Huvudmeny" className="flex items-center gap-0.5">
          <a href={href("/fa-hjalp")} className={link + " inline-flex"}>
            Få hjälp
          </a>
          <a href={href("/tjana-pengar")} className={link + " inline-flex"}>
            <span className="sm:hidden">Tjäna</span>
            <span className="hidden sm:inline">Tjäna pengar</span>
          </a>
          <a href={href("/") + "#sa-funkar-det"} className={link + " hidden lg:inline-flex"}>
            Så funkar det
          </a>
          <a href={href("/") + "#fragor"} className={link + " hidden lg:inline-flex"}>
            Frågor
          </a>
          <a href={appHref()} className="web-only ml-2 hidden min-h-11 items-center px-3 text-[1rem] text-muted underline underline-offset-4 xl:inline-flex">
            Boka på webben
          </a>
          <a href={downloadHref()} className="web-only ml-1 hidden min-h-11 items-center rounded-full bg-ink px-5 text-[1rem] font-semibold text-white md:inline-flex">
            Ladda ner appen
          </a>
        </nav>
      </div>
    </header>
  );
}

export function PublicFooter({ wide = false }: { wide?: boolean }) {
  const inner = wide ? "max-w-6xl" : "max-w-5xl";
  const popular = seoCategories.slice(0, 8);
  const local = seoAreas.slice(0, 6).map((area) => ({ slug: "stadning-" + area.slug, label: "Städning " + area.prep }));
  const a = "inline-flex min-h-11 items-center hover:text-ink hover:underline";
  return (
    <footer className="border-t border-line bg-soft text-[1rem] text-muted">
      <div className={"mx-auto grid gap-8 px-5 py-12 sm:grid-cols-2 lg:grid-cols-5 " + inner}>
        <div>
          <p className="font-serif text-[1.3rem] font-semibold tracking-[0.28em] text-ink">VELIO</p>
          <p className="mt-3 leading-relaxed">Hjälp hemma. Direkt i appen.</p>
          <p className="mt-3">
            <a href={"mailto:" + SUPPORT_EMAIL} className="inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4">
              {SUPPORT_EMAIL}
            </a>
          </p>
        </div>
        <FooterColumn title="Appen">
          <li>
            <a href={downloadHref()} className={a + " web-only"}>
              Ladda ner appen
            </a>
          </li>
          <li>
            <a href={href("/fa-hjalp")} className={a}>
              Få hjälp
            </a>
          </li>
          <li>
            <a href={href("/tjana-pengar")} className={a}>
              Tjäna pengar med VELIO
            </a>
          </li>
          <li>
            <a href={appHref()} className={a + " web-only"}>
              Boka på webben
            </a>
          </li>
        </FooterColumn>
        <FooterColumn title="Tjänster">
          {popular.map((category) => (
            <li key={category.slug}>
              <a href={href(category.slug)} className={a}>
                {category.name}
              </a>
            </li>
          ))}
        </FooterColumn>
        <FooterColumn title="I Stockholm">
          {local.map((item) => (
            <li key={item.slug}>
              <a href={href(item.slug)} className={a}>
                {item.label}
              </a>
            </li>
          ))}
        </FooterColumn>
        <FooterColumn title="VELIO">
          <li>
            <a href={href("/about")} className={a}>
              Om VELIO
            </a>
          </li>
          <li>
            <a href={href("/privacy")} className={a}>
              Integritetspolicy
            </a>
          </li>
          <li>
            <a href={href("/terms")} className={a}>
              Användarvillkor
            </a>
          </li>
          <li>
            <a href={href("/krediter")} className={a}>
              Bildkällor
            </a>
          </li>
        </FooterColumn>
      </div>
      <div className="border-t border-line">
        <p className={"mx-auto px-5 py-5 pb-24 text-[1rem] md:pb-5 " + inner}>© {new Date().getFullYear()} VELIO · velio.nu</p>
      </div>
    </footer>
  );
}

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-[1rem] font-semibold tracking-wide text-ink uppercase">{title}</p>
      <ul className="mt-3 space-y-2">{children}</ul>
    </div>
  );
}

export function PublicPage({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col bg-white text-ink">
      <PublicHeader wide={wide} />
      <main className="flex-1">{children}</main>
      <PublicFooter wide={wide} />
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
