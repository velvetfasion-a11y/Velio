import catalog from "@/lib/velio/categories.json";

/** Public, indexable landing pages. Server-only data: nothing here ships to the browser as JS. */

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://velio.nu").replace(/\/$/, "");
export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
export const SITE_NAME = "Velio";
export const DEFAULT_TITLE = "Velio – Boka pålitlig hemhjälp i ditt område";
export const DEFAULT_DESCRIPTION =
  "Boka städning, trädgårdshjälp, flytthjälp, elektriker och andra hemtjänster nära dig i Stockholm. Jämför hjälpare i ditt område, chatta i appen och betala tryggt med kort.";
export const OG_IMAGE = { url: `${BASE_PATH}/og-image.jpg`, width: 1200, height: 630, alt: "Velio – hemhjälp nära dig" };

/** Page link that respects an optional base path. Always ends with a slash (trailingSlash export). */
export function href(path: string) {
  const clean = path === "/" ? "/" : `/${path.replace(/^\/+|\/+$/g, "")}/`;
  return `${BASE_PATH}${clean}`;
}

export function absolute(path: string) {
  return `${SITE_URL}${href(path)}`;
}

/** Web version of the app (secondary to downloading the app). VelioApp reads ?tjanst= once and strips it. */
export function appHref(serviceId?: string) {
  return `${BASE_PATH}/app/${serviceId ? `?tjanst=${encodeURIComponent(serviceId)}` : ""}`;
}

type RawCategory = (typeof catalog.categories)[number];

export type SeoCategory = {
  slug: string;
  id: string;
  name: string;
  /** Lower-case noun used in running text, e.g. "städning". */
  noun: string;
  /** Who does the work, e.g. "städare". */
  helper: string;
  desc: string;
  intro: string;
  image: string;
  imageAlt: string;
  subcategories: { name: string; desc: string }[];
  price: { unit: string; min: number; max: number; note: string; after?: { kind: string; min: number; max: number } } | null;
  taxRelief: { label: string; note: string } | null;
  /** Local pages are generated for these categories. */
  local: boolean;
};

const META: Record<string, { slug: string; noun: string; helper: string; local?: boolean }> = {
  handla: { slug: "handla-och-hjalp", noun: "hjälp att handla och vardagshjälp", helper: "hjälp att handla" },
  stad: { slug: "stadning", noun: "städning", helper: "städare", local: true },
  trad: { slug: "tradgard", noun: "trädgårdshjälp", helper: "trädgårdshjälp", local: true },
  flytt: { slug: "flytt", noun: "flytthjälp", helper: "flytthjälp", local: true },
  mon: { slug: "montering", noun: "montering och småfix", helper: "hjälp med montering", local: true },
  rep: { slug: "reparationer", noun: "reparationer", helper: "reparatör" },
  el: { slug: "elektriker", noun: "elarbete", helper: "elektriker", local: true },
  vvs: { slug: "vvs", noun: "VVS och värme", helper: "rörmokare" },
  ren: { slug: "renovering", noun: "renovering och målning", helper: "hantverkare" },
  sak: { slug: "sakerhet", noun: "lås, larm och säkerhet", helper: "hjälp med säkerhet" },
  oms: { slug: "barnvakt-omsorg", noun: "barnvakt, omsorg och djurpassning", helper: "barnvakt eller djurpassare" },
  til: { slug: "tillsyn", noun: "tillsyn av hemmet", helper: "hjälp med tillsyn" },
  it: { slug: "it-hjalp", noun: "IT- och teknikhjälp", helper: "teknikhjälp" },
  per: { slug: "personal-event", noun: "personal till event", helper: "eventpersonal" },
  eko: { slug: "ekonomi", noun: "ekonomi och administration", helper: "ekonom" },
};

function toSeo(raw: RawCategory): SeoCategory | null {
  const meta = META[raw.id];
  if (!meta) return null;
  const loose = raw as unknown as {
    priceEstimate?: { unit: string; min: number; max: number; note?: string; afterDeduction?: { kind: string; min: number; max: number } };
    taxRelief?: { status: string; label: string; note: string };
    subcategories?: { name: string; desc: string }[];
  };
  const pe = loose.priceEstimate;
  const tax = loose.taxRelief;
  return {
    slug: meta.slug,
    id: raw.id,
    name: raw.name,
    noun: meta.noun,
    helper: meta.helper,
    desc: raw.desc,
    intro: raw.intro,
    image: `/velio/categories/${raw.image.file}`,
    imageAlt: raw.image.alt,
    subcategories: (loose.subcategories || []).map((sub) => ({ name: sub.name, desc: sub.desc })),
    price:
      pe && typeof pe.min === "number" && typeof pe.max === "number" && pe.max > 0
        ? {
            unit: pe.unit,
            min: pe.min,
            max: pe.max,
            note: pe.note || "",
            after: pe.afterDeduction ? { kind: pe.afterDeduction.kind, min: pe.afterDeduction.min, max: pe.afterDeduction.max } : undefined,
          }
        : null,
    taxRelief: tax && tax.status !== "none" ? { label: tax.label, note: tax.note } : null,
    local: Boolean(meta.local),
  };
}

export const seoCategories: SeoCategory[] = catalog.categories.map(toSeo).filter((c): c is SeoCategory => Boolean(c));
export const priceDisclaimer = catalog.priceDisclaimer;
export const taxReliefDisclaimer = catalog.taxReliefDisclaimer;

export type SeoArea = { slug: string; name: string; /** "i Bromma", "på Södermalm" */ prep: string; region: string };

export const seoAreas: SeoArea[] = [
  { slug: "bromma", name: "Bromma", prep: "i Bromma", region: "Västerort" },
  { slug: "sodermalm", name: "Södermalm", prep: "på Södermalm", region: "Söderort" },
  { slug: "kungsholmen", name: "Kungsholmen", prep: "på Kungsholmen", region: "innerstaden" },
  { slug: "vasastan", name: "Vasastan", prep: "i Vasastan", region: "innerstaden" },
  { slug: "ostermalm", name: "Östermalm", prep: "på Östermalm", region: "innerstaden" },
  { slug: "solna", name: "Solna", prep: "i Solna", region: "norra Stockholm" },
  { slug: "sundbyberg", name: "Sundbyberg", prep: "i Sundbyberg", region: "norra Stockholm" },
  { slug: "nacka", name: "Nacka", prep: "i Nacka", region: "östra Stockholm" },
  { slug: "lidingo", name: "Lidingö", prep: "på Lidingö", region: "östra Stockholm" },
  { slug: "taby", name: "Täby", prep: "i Täby", region: "norra Stockholm" },
  { slug: "hagersten", name: "Hägersten", prep: "i Hägersten", region: "Söderort" },
  { slug: "farsta", name: "Farsta", prep: "i Farsta", region: "Söderort" },
];

export type SeoPage =
  | { kind: "category"; slug: string; category: SeoCategory }
  | { kind: "local"; slug: string; category: SeoCategory; area: SeoArea };

export function allSeoPages(): SeoPage[] {
  const pages: SeoPage[] = [];
  for (const category of seoCategories) {
    pages.push({ kind: "category", slug: category.slug, category });
    if (!category.local) continue;
    for (const area of seoAreas) pages.push({ kind: "local", slug: `${category.slug}-${area.slug}`, category, area });
  }
  return pages;
}

export function seoPageBySlug(slug: string): SeoPage | undefined {
  return allSeoPages().find((page) => page.slug === slug);
}

export function kr(value: number) {
  return `${new Intl.NumberFormat("sv-SE").format(value)} kr`;
}

/** Public routes that belong in sitemap.xml. Internal routes (admin, checkout, samtal) never do. */
export function sitemapPaths() {
  return ["/", "/fa-hjalp", "/tjana-pengar", "/ladda-ner", "/about", "/privacy", "/terms", ...allSeoPages().map((page) => `/${page.slug}`)];
}

export function organizationJsonLd() {
  return {
    "@type": "Organization",
    "@id": `${SITE_URL}/#organization`,
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    logo: `${SITE_URL}${BASE_PATH}/favicon.svg`,
    image: `${SITE_URL}${OG_IMAGE.url}`,
    areaServed: { "@type": "City", name: "Stockholm" },
  };
}

export function websiteJsonLd() {
  return {
    "@type": "WebSite",
    "@id": `${SITE_URL}/#website`,
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    inLanguage: "sv-SE",
    publisher: { "@id": `${SITE_URL}/#organization` },
  };
}
