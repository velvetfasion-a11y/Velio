import { appHref, BASE_PATH, href, kr, seoAreas, seoCategories, taxReliefDisclaimer } from "@/lib/velio/seo";
import { preload } from "react-dom";
import { PublicFooter, PublicHeader } from "@/components/public/chrome";

const steps = [
  { title: "Beskriv vad du behöver", body: "Välj tjänst, skriv några rader och när det passar. Du kan också bläddra bland hjälpare nära dig direkt." },
  { title: "Få erbjudanden nära dig", body: "Hjälpare i ditt område svarar med pris. Jämför profiler, betyg och omdömen och chatta innan du bestämmer dig." },
  { title: "Boka och betala tryggt", body: "Godkänn ett erbjudande och betala med kort i appen. Du ser totalpriset innan du betalar." },
];

const trust = [
  { title: "Ditt område, inte din adress", body: "På kartan visas hjälpare med ett ungefärligt område. Exakta adresser visas inte öppet." },
  { title: "Säker kortbetalning", body: "Betalningar hanteras av Stripe. Velio sparar aldrig ditt kortnummer." },
  { title: "Chatt i appen", body: "Ställ frågor och kom överens om detaljer utan att lämna ut ditt nummer." },
  { title: "Betyg och omdömen", body: "Efter varje uppdrag kan kunden lämna betyg, så att nästa person vet vem som levererar." },
];

export function Landing() {
  // LCP image: preload the right size in <head> so the browser fetches it before CSS and JS.
  preload(`${BASE_PATH}/velio/hero-768.webp`, { as: "image", type: "image/webp", fetchPriority: "high", media: "(max-width: 768px)" });
  preload(`${BASE_PATH}/velio/hero.webp`, { as: "image", type: "image/webp", fetchPriority: "high", media: "(min-width: 769px)" });
  const featured = seoCategories.filter((category) => category.slug !== "ekonomi" && category.slug !== "personal-event");
  return (
    <div className="flex min-h-dvh flex-col bg-white text-ink">
      <PublicHeader />
      <main className="flex-1">
        <section className="relative isolate overflow-hidden text-white">
          <picture>
            <source media="(max-width: 768px)" srcSet={`${BASE_PATH}/velio/hero-768.webp`} type="image/webp" />
            <img
              src={`${BASE_PATH}/velio/hero.webp`}
              alt=""
              width={1280}
              height={720}
              fetchPriority="high"
              decoding="async"
              className="absolute inset-0 -z-10 h-full w-full object-cover object-[center_30%]"
            />
          </picture>
          <div className="absolute inset-0 -z-10 bg-gradient-to-b from-ink/70 via-ink/45 to-ink/75" />
          <div className="mx-auto max-w-5xl px-5 pt-16 pb-14 sm:pt-24 sm:pb-20">
            <p className="text-[13px] font-semibold tracking-[0.18em] text-white/80 uppercase">Hemhjälp i Stockholm</p>
            <h1 className="ios-title mt-3 max-w-[38rem] text-[2.6rem] sm:text-[3.6rem]">Pålitlig hemhjälp i ditt område</h1>
            <p className="mt-4 max-w-[32rem] text-[17px] leading-relaxed text-white/90">
              Velio hjälper dig hitta rätt person för jobbet – städning, trädgård, flytt, montering, el och mycket mer. Snabbt, tryggt och enkelt, med hjälpare som finns nära dig.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={appHref()} data-enter-app="" className="inline-flex h-12 items-center rounded-full bg-white px-6 text-[16px] font-semibold text-ink">
                Hitta hjälp nära dig
              </a>
              <a href={appHref()} data-enter-app="" className="inline-flex h-12 items-center rounded-full border border-white/60 px-6 text-[16px] font-semibold text-white">
                Bli utförare
              </a>
            </div>
          </div>
        </section>

        <section id="tjanster" className="mx-auto max-w-5xl scroll-mt-16 px-5 py-14">
          <h2 className="ios-section text-[1.9rem]">Vad behöver du hjälp med?</h2>
          <p className="mt-2 max-w-2xl text-[16px] text-muted">Välj en tjänst för att se vad som ingår, ungefärliga priser och hjälpare i ditt område.</p>
          <ul className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {featured.map((category) => (
              <li key={category.slug}>
                <a href={href(category.slug)} className="group block overflow-hidden rounded-2xl border border-line bg-white">
                  <img
                    src={`${BASE_PATH}${category.image.replace(/\.webp$/, "-thumb.webp")}`}
                    srcSet={`${BASE_PATH}${category.image.replace(/\.webp$/, "-thumb-360.webp")} 360w, ${BASE_PATH}${category.image.replace(/\.webp$/, "-thumb.webp")} 600w`}
                    sizes="(min-width: 1024px) 240px, (min-width: 640px) 30vw, 46vw"
                    alt={category.imageAlt}
                    width={600}
                    height={400}
                    loading="lazy"
                    decoding="async"
                    className="aspect-[3/2] w-full object-cover"
                  />
                  <span className="block px-3 pt-3 text-[15px] font-semibold">{category.name}</span>
                  <span className="block px-3 pt-1 pb-3 text-[13px] leading-snug text-muted">
                    {category.price ? `Ca ${kr(category.price.min)}–${kr(category.price.max)} ${category.price.unit.replace(/^kr\//, "/ ")}` : category.desc}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="bg-soft">
          <div className="mx-auto max-w-5xl px-5 py-14">
            <h2 className="ios-section text-[1.9rem]">Så funkar Velio</h2>
            <ol className="mt-8 grid gap-4 sm:grid-cols-3">
              {steps.map((step, index) => (
                <li key={step.title} className="rounded-2xl bg-white p-5">
                  <span className="grid size-9 place-items-center rounded-full bg-ink text-[15px] font-semibold text-white">{index + 1}</span>
                  <h3 className="mt-4 text-[17px] font-semibold">{step.title}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-muted">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="mx-auto max-w-5xl px-5 py-14">
          <h2 className="ios-section text-[1.9rem]">Tryggt från första kontakt</h2>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2">
            {trust.map((item) => (
              <li key={item.title} className="rounded-2xl border border-line p-5">
                <h3 className="text-[17px] font-semibold">{item.title}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-muted">{item.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="bg-soft">
          <div className="mx-auto max-w-5xl px-5 py-14">
            <h2 className="ios-section text-[1.9rem]">Hemhjälp i hela Stockholm</h2>
            <p className="mt-2 max-w-2xl text-[16px] text-muted">Hjälpare anger själva hur långt de kan åka, så du ser vilka som tar uppdrag där du bor.</p>
            <ul className="mt-6 flex flex-wrap gap-2">
              {seoAreas.map((area) => (
                <li key={area.slug}>
                  <a href={href(`stadning-${area.slug}`)} className="inline-block rounded-full border border-line bg-white px-4 py-2 text-[14px] font-medium">
                    Städning {area.prep}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mx-auto max-w-5xl px-5 py-14">
          <h2 className="ios-section text-[1.9rem]">Vanliga frågor</h2>
          <dl className="mt-6 divide-y divide-line rounded-2xl border border-line">
            <div className="p-5">
              <dt className="text-[16px] font-semibold">Vad kostar det?</dt>
              <dd className="mt-2 text-[15px] leading-relaxed text-muted">
                Hjälparen anger sitt pris i erbjudandet. Innan du betalar ser du totalbeloppet, inklusive Velios serviceavgift. Priserna på sidan är uppskattningar, inte offerter.
              </dd>
            </div>
            <div className="p-5">
              <dt className="text-[16px] font-semibold">Gäller RUT- och ROT-avdrag?</dt>
              <dd className="mt-2 text-[15px] leading-relaxed text-muted">{taxReliefDisclaimer}</dd>
            </div>
            <div className="p-5">
              <dt className="text-[16px] font-semibold">Behöver jag ett konto för att titta?</dt>
              <dd className="mt-2 text-[15px] leading-relaxed text-muted">Nej. Du kan bläddra bland tjänster och hjälpare utan konto. Du loggar in först när du vill skicka en förfrågan, chatta eller boka.</dd>
            </div>
            <div className="p-5">
              <dt className="text-[16px] font-semibold">Kan jag tjäna pengar som hjälpare?</dt>
              <dd className="mt-2 text-[15px] leading-relaxed text-muted">
                Ja. Skapa en profil, välj tjänster och hur långt du kan åka, och svara på uppdrag nära dig. Utbetalningar sker via Stripe. Läs mer i våra{" "}
                <a href={href("/terms")} className="text-ink underline">
                  användarvillkor
                </a>
                .
              </dd>
            </div>
          </dl>
          <div className="mt-10 rounded-2xl bg-ink px-6 py-8 text-white">
            <p className="ios-section text-[1.6rem]">Redo att få något gjort?</p>
            <p className="mt-2 text-[15px] text-white/80">Det tar under en minut att beskriva vad du behöver.</p>
            <a href={appHref()} data-enter-app="" className="mt-5 inline-flex h-12 items-center rounded-full bg-white px-6 text-[16px] font-semibold text-ink">
              Kom igång
            </a>
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
