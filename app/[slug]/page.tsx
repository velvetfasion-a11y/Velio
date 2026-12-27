import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JsonLd, PublicPage } from "@/components/public/chrome";
import { downloadHref } from "@/components/marketing/parts";
import {
  absolute,
  allSeoPages,
  appHref,
  BASE_PATH,
  href,
  kr,
  organizationJsonLd,
  priceDisclaimer,
  seoAreas,
  seoCategories,
  seoPageBySlug,
  SITE_URL,
  taxReliefDisclaimer,
  type SeoPage,
} from "@/lib/velio/seo";

export const dynamicParams = false;

export function generateStaticParams() {
  return allSeoPages().map((page) => ({ slug: page.slug }));
}

function copy(page: SeoPage) {
  const { category } = page;
  if (page.kind === "local") {
    const { area } = page;
    return {
      title: `${category.name} ${area.prep} – boka ${category.helper} nära dig`,
      h1: `${category.name} ${area.prep}`,
      description: `Boka ${category.noun} ${area.prep}. Jämför ${category.helper} som tar uppdrag ${area.prep}, se ungefärliga priser, chatta i appen och betala tryggt med kort via Velio.`,
      lead: `Behöver du ${category.noun} ${area.prep}? På Velio hittar du hjälpare som själva valt att ta uppdrag ${area.prep} och i ${area.region}. Beskriv vad du behöver, få erbjudanden och boka när det passar dig.`,
    };
  }
  return {
    title: `${category.name} i Stockholm – boka ${category.helper} nära dig`,
    h1: `${category.name} – boka hjälp nära dig`,
    description: `${category.desc}. Boka ${category.noun} i Stockholm via Velio: jämför hjälpare i ditt område, se ungefärliga priser och betala tryggt i appen.`,
    lead: `${category.intro} Beskriv vad du behöver, få erbjudanden från hjälpare i ditt område och boka direkt i appen.`,
  };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = seoPageBySlug(slug);
  if (!page) return {};
  const text = copy(page);
  return {
    title: text.title,
    description: text.description,
    alternates: { canonical: href(page.slug) },
    openGraph: { title: `${text.title} | Velio`, description: text.description, url: href(page.slug) },
    twitter: { title: `${text.title} | Velio`, description: text.description },
  };
}

export default async function SeoLandingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = seoPageBySlug(slug);
  if (!page) notFound();
  const { category } = page;
  const text = copy(page);
  const area = page.kind === "local" ? page.area : null;
  const others = seoCategories.filter((item) => item.slug !== category.slug).slice(0, 8);
  const nearby = category.local ? seoAreas.filter((item) => item.slug !== area?.slug) : [];
  const url = absolute(page.slug);

  const breadcrumb = [
    { name: "Velio", item: `${SITE_URL}${href("/")}` },
    { name: category.name, item: absolute(category.slug) },
    ...(area ? [{ name: `${category.name} ${area.prep}`, item: url }] : []),
  ];

  return (
    <PublicPage>
      <JsonLd
        data={[
          organizationJsonLd(),
          {
            "@type": "Service",
            "@id": `${url}#service`,
            name: text.h1,
            serviceType: category.name,
            description: text.description,
            provider: { "@id": `${SITE_URL}/#organization` },
            areaServed: area ? { "@type": "Place", name: `${area.name}, Stockholm` } : { "@type": "City", name: "Stockholm" },
            url,
            ...(category.price
              ? {
                  offers: {
                    "@type": "AggregateOffer",
                    priceCurrency: "SEK",
                    lowPrice: category.price.min,
                    highPrice: category.price.max,
                    description: `Uppskattat pris, ${category.price.unit}. ${priceDisclaimer}`,
                  },
                }
              : {}),
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: breadcrumb.map((crumb, index) => ({ "@type": "ListItem", position: index + 1, name: crumb.name, item: crumb.item })),
          },
        ]}
      />
      <section className="border-b border-line">
        <div className="mx-auto grid max-w-5xl gap-8 px-5 py-10 sm:grid-cols-[1.1fr_1fr] sm:items-center sm:py-14">
          <div>
            <nav aria-label="Brödsmulor" className="text-[0.8125rem] text-muted">
              <a href={href("/")} className="hover:text-ink">
                Velio
              </a>
              {" / "}
              {area ? (
                <>
                  <a href={href(category.slug)} className="hover:text-ink">
                    {category.name}
                  </a>
                  {" / "}
                  <span>{area.name}</span>
                </>
              ) : (
                <span>{category.name}</span>
              )}
            </nav>
            <h1 className="ios-title mt-3 text-[2.3rem] sm:text-[3rem]">{text.h1}</h1>
            <p className="mt-4 text-[1.0625rem] leading-relaxed text-muted">{text.lead}</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a href={downloadHref()} className="web-only inline-flex min-h-12 items-center rounded-full bg-[#0052FF] px-6 text-[1rem] font-semibold text-white hover:bg-[#0046E0]">
                Ladda ner appen
              </a>
              <a href={appHref(category.id)} className="inline-flex min-h-12 items-center rounded-full border border-line px-6 text-[1rem] font-semibold">
                Boka på webben
              </a>
            </div>
          </div>
          <img
            src={`${BASE_PATH}${category.image}`}
            alt={category.imageAlt}
            width={1200}
            height={800}
            fetchPriority="high"
            className="aspect-[3/2] w-full rounded-3xl object-cover"
          />
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-5 py-12">
        <div className="grid gap-8 sm:grid-cols-2">
          <div>
            <h2 className="ios-section text-[1.6rem]">Det här kan du boka</h2>
            <ul className="mt-5 space-y-3">
              {category.subcategories.map((sub) => (
                <li key={sub.name} className="rounded-2xl border border-line p-4">
                  <p className="text-[1rem] font-semibold">{sub.name}</p>
                  {sub.desc ? <p className="mt-1 text-[1rem] leading-relaxed text-muted">{sub.desc}</p> : null}
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-5">
            {category.price ? (
              <div className="rounded-2xl bg-soft p-5">
                <h2 className="ios-section text-[1.3rem]">Vad kostar {category.noun}?</h2>
                <p className="mt-3 text-[1.75rem] font-semibold tracking-[-0.02em]">
                  {kr(category.price.min)}–{kr(category.price.max)}
                  <span className="ml-1 text-[1rem] font-medium text-muted">{category.price.unit.replace(/^kr/, "").trim()}</span>
                </p>
                {category.price.after ? (
                  <p className="mt-1 text-[1rem] text-muted">
                    Efter {category.price.after.kind}: ca {kr(category.price.after.min)}–{kr(category.price.after.max)} {category.price.unit.replace(/^kr/, "").trim()}
                  </p>
                ) : null}
                {category.price.note ? <p className="mt-3 text-[1rem] leading-relaxed text-muted">{category.price.note}</p> : null}
                <p className="mt-3 text-[0.8125rem] leading-relaxed text-muted">
                  {priceDisclaimer} Hjälparen anger sitt pris i erbjudandet och du ser totalbeloppet, inklusive Velios serviceavgift, innan du betalar.
                </p>
              </div>
            ) : null}
            {category.taxRelief ? (
              <div className="rounded-2xl border border-line p-5">
                <h2 className="ios-section text-[1.3rem]">{category.taxRelief.label}-avdrag</h2>
                <p className="mt-2 text-[1rem] leading-relaxed text-muted">{category.taxRelief.note}</p>
                <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted">{taxReliefDisclaimer}</p>
              </div>
            ) : null}
            <div className="rounded-2xl border border-line p-5">
              <h2 className="ios-section text-[1.3rem]">Så bokar du</h2>
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-[1rem] leading-relaxed text-muted">
                <li>Beskriv uppdraget och när det passar{area ? ` – ange din adress ${area.prep}` : ""}.</li>
                <li>Jämför erbjudanden, profiler och omdömen. Chatta om du har frågor.</li>
                <li>Godkänn ett erbjudande och betala tryggt med kort i appen.</li>
              </ol>
            </div>
          </div>
        </div>
      </section>

      {nearby.length ? (
        <section className="bg-soft">
          <div className="mx-auto max-w-5xl px-5 py-12">
            <h2 className="ios-section text-[1.5rem]">
              {category.name} i fler områden
            </h2>
            <ul className="mt-5 flex flex-wrap gap-2">
              {nearby.map((item) => (
                <li key={item.slug}>
                  <a href={href(`${category.slug}-${item.slug}`)} className="inline-block rounded-full border border-line bg-white px-4 py-2 text-[1rem] font-medium">
                    {category.name} {item.prep}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <section className="mx-auto max-w-5xl px-5 py-12">
        <h2 className="ios-section text-[1.5rem]">Andra tjänster</h2>
        <ul className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {others.map((item) => (
            <li key={item.slug}>
              <a href={href(area && item.local ? `${item.slug}-${area.slug}` : item.slug)} className="block rounded-2xl border border-line px-4 py-3 text-[1rem] font-medium">
                {item.name}
                {area && item.local ? ` ${area.prep}` : ""}
              </a>
            </li>
          ))}
        </ul>
      </section>
    </PublicPage>
  );
}
