import { HELPER_ENTRY_PATH } from "@/lib/velio/helper-entry-link";
import { ArrowRight, BadgeCheck, CreditCard, Home as HomeIcon, MessageCircle } from "lucide-react";
import { preload } from "react-dom";
import { BASE_PATH, href, seoCategories } from "@/lib/velio/seo";
import { DownloadCta, DownloadSection, Faq, H2, PhoneMock, Points, Section, Steps, TextLink, WRAP } from "@/components/marketing/parts";
import { MarketingShell } from "@/components/marketing/shell";
import { SUPPORT_EMAIL } from "@/lib/velio/legal-entity";

export const trustPoints = [
  { icon: <BadgeCheck className="size-6" aria-hidden="true" />, title: "ID-kontroll", body: "Alla gör en ID-kontroll innan de publicerar." },
  { icon: <CreditCard className="size-6" aria-hidden="true" />, title: "Säker betalning", body: "Du betalar med kort via Stripe." },
  { icon: <BadgeCheck className="size-6" aria-hidden="true" />, title: "Betala säkert", body: "Du betalar i appen via Stripe." },
  { icon: <HomeIcon className="size-6" aria-hidden="true" />, title: "Din adress skyddas", body: "Exakt adress visas först efter betalning." },
];

export const homeFaq = [
  { q: "Vad är VELIO?", a: "En app där du hittar hjälpare nära dig. Du kan också ta uppdrag själv och tjäna pengar." },
  { q: "Vad kostar det?", a: "Du ser en exakt summa innan du betalar. Den är hjälparens pris plus en serviceavgift." },
  { q: "Är det säkert att betala?", a: "Ja. Betalningen går via Stripe. Hjälparens belopp syns i hjälparens saldo när du betalar." },
  { q: "Hur vet jag att hjälparen är på riktigt?", a: "Hjälpare gör en ID-kontroll innan de publicerar sin profil. Du ser också betyg och omdömen." },
  { q: "Kan jag boka på webben?", a: "Ja, men appen är enklast. Där chattar du med hjälparen och får besked direkt." },
  { q: "Hur får jag hjälp om något går fel?", a: `Skriv till ${SUPPORT_EMAIL}. Vi svarar så snart vi kan.` },
];

export function CategoryGrid({ limit = 8 }: { limit?: number }) {
  const featured = seoCategories.filter((c) => c.slug !== "ekonomi" && c.slug !== "personal-event").slice(0, limit);
  return (
    <ul className="mt-10 grid grid-cols-2 gap-4 md:grid-cols-4">
      {featured.map((category) => (
        <li key={category.slug}>
          <a href={href(category.slug)} className="group block overflow-hidden rounded-3xl border border-line bg-white">
            <img src={BASE_PATH + category.image.replace(/\.webp$/, "-thumb.webp")} alt="" width={600} height={400} loading="lazy" className="aspect-[3/2] w-full object-cover" />
            <span className="flex min-h-14 items-center justify-between gap-2 px-4 py-3 text-[1.0625rem] font-semibold">
              {category.name}
              <ArrowRight className="size-5 shrink-0" aria-hidden="true" />
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function AudienceCard({ to, image, title, body, cta, alt }: { to: string; image: string; title: string; body: string; cta: string; alt: string }) {
  return (
    <a href={to} className="group relative block overflow-hidden rounded-[2rem] bg-ink text-white">
      <img src={BASE_PATH + image} alt={alt} width={1152} height={864} loading="lazy" className="aspect-[4/3] w-full object-cover opacity-90 transition group-hover:opacity-100 sm:aspect-[16/11]" />
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink via-ink/85 to-transparent p-6 pt-24 sm:p-8 sm:pt-28">
        <h3 className="ios-title text-[1.9rem] sm:text-[2.25rem]">{title}</h3>
        <p className="mt-2 max-w-md text-[1.125rem] leading-snug text-white/90">{body}</p>
        <span className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-6 text-[1.0625rem] font-semibold text-ink">
          {cta}
          <ArrowRight className="size-5" aria-hidden="true" />
        </span>
      </div>
    </a>
  );
}

export async function HomePage() {
  preload(BASE_PATH + "/velio/site/hem-800.webp", { as: "image", type: "image/webp", fetchPriority: "high", media: "(max-width: 768px)" });
  preload(BASE_PATH + "/velio/site/hem-full.webp", { as: "image", type: "image/webp", fetchPriority: "high", media: "(min-width: 769px)" });
  return (
    <MarketingShell>
      <section className="bg-white">
        <div className={WRAP + " grid items-center gap-10 py-10 sm:py-16 lg:grid-cols-[1.05fr_1fr] lg:gap-14"}>
          <div>
            <p className="text-[1rem] font-semibold tracking-[0.14em] text-muted uppercase">Hemhjälp i Stockholm</p>
            <h1 className="ios-title mt-3 text-[2.75rem] sm:text-[4.25rem]">Hjälp hemma. Direkt i appen.</h1>
            <p className="mt-5 max-w-xl text-[1.25rem] leading-snug text-muted">Städning, trädgård, flytt och mer. Hjälpare nära dig.</p>
            <DownloadCta notify className="mt-8" />
            <p className="mt-8 text-[1.0625rem]">
              Vill du tjäna pengar? <TextLink href={HELPER_ENTRY_PATH}>Bli hjälpare</TextLink>
            </p>
          </div>
          <div className="relative">
            <picture>
              <source media="(max-width: 768px)" srcSet={BASE_PATH + "/velio/site/hem-800.webp"} type="image/webp" />
              <img src={BASE_PATH + "/velio/site/hem-full.webp"} alt="Ljust hem med stege och målarrulle, redo för hjälp" width={1280} height={720} fetchPriority="high" decoding="async" className="aspect-[4/3] w-full rounded-[2rem] object-cover" />
            </picture>
            <div className="absolute -bottom-6 left-4 hidden sm:block lg:-left-8">
              <PhoneMock className="-rotate-3" />
            </div>
          </div>
        </div>
      </section>

      <Section tone="soft" id="valj">
        <H2 sub="Välj det som passar dig.">Vad vill du göra?</H2>
        <div className="mt-10 grid gap-6 md:grid-cols-2">
          <AudienceCard to={href("/fa-hjalp")} image="/velio/site/kund-full.webp" title="Få hjälp" body="Beskriv jobbet. Få erbjudanden. Betala i appen." cta="Så får du hjälp" alt="Ett ljust hem med hink och verktygslåda på golvet" />
          <AudienceCard to={href("/tjana-pengar")} image="/velio/site/utforare-full.webp" title="Tjäna pengar med VELIO" body="Ta uppdrag när det passar dig. Du sätter priset." cta="Så tjänar du pengar" alt="Händer som håller en mobil bredvid en verktygslåda" />
        </div>
      </Section>

      <Section id="sa-funkar-det">
        <H2>Så funkar det</H2>
        <Steps
          items={[
            { title: "Beskriv jobbet", body: "Välj tjänst och tid." },
            { title: "Få erbjudanden", body: "Hjälpare nära dig svarar med pris." },
            { title: "Boka och betala", body: "Du betalar i appen. Pengarna går automatiskt till hjälparen." },
          ]}
        />
      </Section>

      <Section tone="dark" id="trygghet">
        <H2 tone="dark" sub="Det här gäller alltid.">Tryggt från start</H2>
        <Points tone="dark" items={trustPoints} />
      </Section>

      <Section id="tjanster">
        <H2 sub="Välj en tjänst.">Vad behöver du hjälp med?</H2>
        <CategoryGrid />
        <p className="mt-8 flex items-center gap-2 text-[1.0625rem] text-muted">
          <MessageCircle className="size-5" aria-hidden="true" /> Chatta med hjälparen i appen innan du bokar.
        </p>
      </Section>

      <DownloadSection />

      <Section id="fragor">
        <H2>Vanliga frågor</H2>
        <Faq items={homeFaq} />
        <p className="mt-8 text-[1.0625rem]">
          Fler frågor? Skriv till{" "}
          <a href={"mailto:" + SUPPORT_EMAIL} className="font-semibold underline underline-offset-4">
            {SUPPORT_EMAIL}
          </a>
        </p>
      </Section>
    </MarketingShell>
  );
}
