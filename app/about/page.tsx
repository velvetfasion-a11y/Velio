import type { Metadata } from "next";
import { JsonLd, PublicPage, Prose } from "@/components/public/chrome";
import { appHref, href, organizationJsonLd, seoCategories } from "@/lib/velio/seo";

export const metadata: Metadata = {
  title: "Om Velio",
  description: "Velio gör det enkelt att boka pålitlig hemhjälp i ditt område – städning, trädgård, flytt, montering, el och mer. Läs om hur Velio fungerar och vad vi står för.",
  alternates: { canonical: href("/about") },
  openGraph: { title: "Om Velio", url: href("/about") },
};

export default function AboutPage() {
  return (
    <PublicPage>
      <JsonLd data={organizationJsonLd()} />
      <Prose
        title="Om Velio"
        lead="Velio är en svensk tjänst som gör det lika enkelt att få hjälp hemma som att beställa en resa. Du beskriver vad du behöver, hjälpare nära dig svarar, och allt från chatt till betalning sker i appen."
      >
        <h2>Varför Velio finns</h2>
        <p>
          Det ska inte vara krångligt att hitta någon som kan klippa häcken, hjälpa till med flytten eller sätta upp en lampa. Velio samlar hjälpare i ditt närområde på ett ställe, med tydliga priser, omdömen och trygg betalning.
        </p>

        <h2>Så fungerar det</h2>
        <ul>
          <li><strong>För kunder:</strong> bläddra bland tjänster och hjälpare utan konto, skicka en förfrågan, jämför erbjudanden och betala med kort i appen.</li>
          <li><strong>För hjälpare:</strong> skapa en profil, välj vilka tjänster du erbjuder och hur långt du kan åka, svara på uppdrag och få betalt via Stripe.</li>
        </ul>

        <h2>Vad vi står för</h2>
        <ul>
          <li><strong>Trygghet:</strong> identitetsverifiering, betyg efter varje uppdrag och betalning som hanteras av Stripe.</li>
          <li><strong>Integritet:</strong> hjälpare visas med ett ungefärligt område, inte med exakt adress, och vi delar bara de uppgifter som behövs för ett uppdrag.</li>
          <li><strong>Ansvar för unga:</strong> hjälpare under 18 år behöver godkännande av vårdnadshavare och får bara ta lätta uppdrag.</li>
        </ul>

        <h2>Tjänster</h2>
        <p>
          {seoCategories.map((category, index) => (
            <span key={category.slug}>
              {index > 0 ? ", " : ""}
              <a href={href(category.slug)}>{category.name}</a>
            </span>
          ))}
          .
        </p>

        <h2>Kontakt</h2>
        <p>
          Velio finns på <a href="https://velio.nu">velio.nu</a>. Har du frågor når du oss enklast via Hjälp &amp; support i appen under Profil. Läs också vår <a href={href("/privacy")}>integritetspolicy</a> och våra{" "}
          <a href={href("/terms")}>användarvillkor</a>.
        </p>
        <p>
          <a href={appHref()} className="velio-cta">
            Öppna webbversionen
          </a>
        </p>
      </Prose>
    </PublicPage>
  );
}
