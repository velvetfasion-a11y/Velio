import { HELPER_ENTRY_PATH } from "@/lib/velio/helper-entry-link";
import { Clock, Coins, ShieldCheck, Wallet } from "lucide-react";
import { BASE_PATH, href } from "@/lib/velio/seo";
import { storeIsLive } from "@/lib/velio/app-store";
import { Checks, DownloadCta, DownloadSection, Faq, H2, Points, Section, Steps, TextLink, WRAP, PhoneMock, Button } from "@/components/marketing/parts";
import { MarketingShell } from "@/components/marketing/shell";
import { CategoryGrid, trustPoints } from "@/components/marketing/home";

function AudienceHero({ eyebrow, title, lead, image, alt, variant, other }: { eyebrow: string; title: string; lead: string; image: string; alt: string; variant: "customer" | "worker"; other: React.ReactNode }) {
  return (
    <section className="bg-white">
      <div className={WRAP + " grid items-center gap-10 py-10 sm:py-16 lg:grid-cols-[1fr_1fr] lg:gap-14"}>
        <div>
          <p className="text-[1rem] font-semibold tracking-[0.14em] text-muted uppercase">{eyebrow}</p>
          <h1 className="ios-title mt-3 text-[2.75rem] sm:text-[4.25rem]">{title}</h1>
          <p className="mt-5 max-w-xl text-[1.25rem] leading-snug text-muted">{lead}</p>
          <DownloadCta notify className="mt-8" />
          <p className="mt-8 text-[1.0625rem]">{other}</p>
        </div>
        <div className="relative">
          <img src={BASE_PATH + image} alt={alt} width={1152} height={864} fetchPriority="high" decoding="async" className="aspect-[4/3] w-full rounded-[2rem] object-cover" />
          <div className="absolute -bottom-6 -left-2 hidden sm:block lg:-left-8">
            <PhoneMock variant={variant} className="rotate-3" />
          </div>
        </div>
      </div>
    </section>
  );
}

const customerFaq = [
  { q: "Vad kostar det?", a: "Du ser en exakt summa innan du betalar. Den är hjälparens pris plus en serviceavgift." },
  { q: "När får hjälparen pengarna?", a: "Beloppet syns i hjälparens saldo när du betalar. Du kan avboka så länge betalningen inte är genomförd." },
  { q: "Kan jag se vem som kommer?", a: "Ja. Du ser profil, betyg och omdömen innan du bokar. Du kan chatta i appen först." },
  { q: "Vem ser min adress?", a: "Hjälparen ser bara ditt område. Exakt adress visas först efter betalning." },
  { q: "Kan jag få RUT-avdrag?", a: "För vissa tjänster, ja. Läs mer på sidan för varje tjänst." },
];

const workerFaq = [
  { q: "Hur får jag betalt?", a: "Via Stripe. Beloppet syns i ditt saldo när kunden betalar och kan tas ut efter 30 minuter. Du kopplar ditt konto i appen." },
  { q: "Vad kostar det för mig?", a: "Du sätter ditt pris. Kunden betalar ditt pris plus en serviceavgift." },
  { q: "Måste jag ha ett företag?", a: "Du ansvarar för din egen skatt. Företag ansvarar för F-skatt och moms. Läs villkoren för detaljer." },
  { q: "Är jag anställd av VELIO?", a: "Nej. VELIO är en marknadsplats. Du och kunden gör upp om jobbet." },
  { q: "Vilka jobb kan jag ta?", a: "Du väljer själv. Du ser jobb nära dig och skickar offert på dem du vill ha." },
];

export async function CustomerPage() {
  return (
    <MarketingShell>
      <AudienceHero
        eyebrow="Få hjälp"
        title="Få hjälp hemma"
        lead="Beskriv jobbet i appen. Hjälpare nära dig svarar med pris."
        image="/velio/site/kund-full.webp"
        alt="Ett ljust hem med hink och verktygslåda på golvet"
        variant="customer"
        other={
          <>
            Vill du tjäna pengar istället? <TextLink href={HELPER_ENTRY_PATH}>Bli hjälpare</TextLink>
          </>
        }
      />
      <Section tone="soft" id="sa-funkar-det">
        <H2>Så får du hjälp</H2>
        <Steps
          items={[
            { title: "Ladda ner appen", body: "Skapa ditt konto." },
            { title: "Beskriv jobbet", body: "Välj tjänst och tid. Gör ID-kontrollen när du publicerar." },
            { title: "Välj erbjudande", body: "Jämför pris och profiler. Chatta först om du vill." },
            { title: "Betala", body: "Du betalar i appen. Beloppet syns i hjälparens saldo när du betalar." },
          ]}
        />
      </Section>
      <Section tone="dark" id="trygghet">
        <H2 tone="dark">Tryggt för dig</H2>
        <Points tone="dark" items={trustPoints} />
      </Section>
      <Section id="tjanster">
        <H2 sub="Välj en tjänst.">Det här kan du boka</H2>
        <CategoryGrid limit={8} />
      </Section>
      <DownloadSection />
      <Section id="fragor">
        <H2>Vanliga frågor</H2>
        <Faq items={customerFaq} />
      </Section>
    </MarketingShell>
  );
}

export async function WorkerPage() {
  return (
    <MarketingShell>
      <AudienceHero
        eyebrow="Tjäna pengar med VELIO"
        title="Tjäna pengar på det du kan"
        lead="Ta uppdrag när det passar dig. Du sätter priset."
        image="/velio/site/utforare-full.webp"
        alt="Händer som håller en mobil bredvid en verktygslåda och en borrmaskin"
        variant="worker"
        other={
          <>
            Behöver du hjälp själv? <TextLink href={href("/fa-hjalp")}>Få hjälp</TextLink>
          </>
        }
      />
      <Section tone="soft" id="fordelar">
        <H2>Du bestämmer</H2>
        <Points
          items={[
            { icon: <Clock className="size-6" aria-hidden="true" />, title: "När du jobbar", body: "Gå online när det passar. Gå offline när du vill vila." },
            { icon: <Coins className="size-6" aria-hidden="true" />, title: "Vad du tar betalt", body: "Skicka offert med ditt eget pris." },
            { icon: <Wallet className="size-6" aria-hidden="true" />, title: "Betalt via Stripe", body: "Kunden har redan betalat. Beloppet syns i ditt saldo." },
            { icon: <ShieldCheck className="size-6" aria-hidden="true" />, title: "Trygga kunder", body: "Du ser kundens område. Exakt adress får du efter betalning." },
          ]}
        />
      </Section>
      <Section id="sa-funkar-det">
        <H2>Kom igång</H2>
        <Steps
          items={[
            { title: "Ladda ner appen", body: "Skapa ditt konto." },
            { title: "Gör din profil", body: "Berätta vad du kan. Gör ID-kontrollen innan du publicerar." },
            { title: "Hitta jobb", body: "Se jobb nära dig. Skicka offert på de du vill ha." },
            { title: "Få betalt", body: "Gör jobbet. Beloppet syns i ditt saldo när kunden betalar." },
          ]}
        />
      </Section>
      <Section tone="soft" id="jobb">
        <H2 sub="Det här söker kunderna hjälp med.">Jobb du kan ta</H2>
        <CategoryGrid limit={8} />
      </Section>
      <DownloadSection variant="worker" title="Ladda ner VELIO och kom igång" />
      <Section id="fragor">
        <H2>Vanliga frågor</H2>
        <Faq items={workerFaq} />
      </Section>
    </MarketingShell>
  );
}

export async function DownloadPage() {
  const live = storeIsLive();
  return (
    <MarketingShell>
      <section className="bg-white">
        <div className={WRAP + " grid items-center gap-10 py-10 sm:py-16 lg:grid-cols-[1.1fr_1fr]"}>
          <div>
            <h1 className="ios-title text-[2.75rem] sm:text-[4.25rem]">{live ? "Ladda ner VELIO" : "VELIO-appen kommer snart"}</h1>
            <p className="mt-5 max-w-xl text-[1.25rem] leading-snug text-muted">
              {live ? "Appen är för iPhone." : "Appen är för iPhone och finns snart i App Store. Du kan använda webbversionen redan nu."}
            </p>
            <DownloadCta notify className="mt-8" />
            {!live ? (
              <div className="mt-6">
                <Button href={href("/app")} tone="outline">
                  Boka på webben
                </Button>
              </div>
            ) : null}
          </div>
          <div className="flex justify-center">
            <PhoneMock />
          </div>
        </div>
      </section>
      <Section tone="soft" id="sa-funkar-det">
        <H2>Så kommer du igång</H2>
        <Steps
          items={[
            { title: "Ladda ner appen", body: "Öppna den på din iPhone." },
            { title: "Skapa konto", body: "Logga in med e-post eller Google." },
            { title: "Gör ID-kontrollen", body: "Den behövs när du publicerar ett jobb eller en profil." },
          ]}
        />
        <div className="mt-8">
          <Checks items={["Chatta med hjälparen i appen", "Betala tryggt med kort", "Få besked direkt"]} />
        </div>
      </Section>
    </MarketingShell>
  );
}

