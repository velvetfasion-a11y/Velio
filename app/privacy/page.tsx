import type { Metadata } from "next";
import { PublicPage, Prose } from "@/components/public/chrome";
import { href } from "@/lib/velio/seo";

export const metadata: Metadata = {
  title: "Integritetspolicy",
  description: "Så behandlar Velio dina personuppgifter: konto, BankID-verifiering, betalningar via Stripe, chatt, plats och dina rättigheter enligt GDPR.",
  alternates: { canonical: href("/privacy") },
  openGraph: { title: "Integritetspolicy | Velio", url: href("/privacy") },
};

export default function PrivacyPage() {
  return (
    <PublicPage>
      <Prose
        title="Integritetspolicy"
        updated="11 december 2026"
        lead="Den här policyn förklarar vilka personuppgifter Velio behandlar när du använder velio.nu och Velio-appen, varför vi gör det och vilka rättigheter du har enligt dataskyddsförordningen (GDPR)."
      >
        <h2>Vem ansvarar för dina uppgifter?</h2>
        <p>
          Velio (velio.nu) är personuppgiftsansvarig för behandlingen som beskrivs här. Frågor om dina uppgifter, eller begäran om att utöva dina rättigheter, skickar du via <strong>Hjälp &amp; support</strong> i appen under Profil.
        </p>

        <h2>Vilka uppgifter vi behandlar</h2>
        <ul>
          <li><strong>Konto och profil:</strong> namn, e-postadress, telefonnummer, profilbild och de uppgifter du själv lägger till, till exempel tjänster, beskrivning och område.</li>
          <li><strong>Identitetsverifiering:</strong> för att boka, lägga ut uppdrag eller publicera en profil verifierar du dig med ID-handling och selfie hos Stripe (Stripe Identity). Stripe läser ditt förnamn och efternamn från ID-handlingen och Velio sparar det verifierade namnet på vår server. Bilder på ID-handlingen och selfien lagras hos Stripe, inte hos Velio. När BankID aktiveras kan du i stället verifiera dig med BankID via Idura Verify (Criipto A/S). Då förmedlas ditt namn och personnummer, och personnumret lagras krypterat på vår server. Personnummer visas aldrig för andra användare och skickas inte tillbaka till appen.</li>
          <li><strong>Visningsnamn:</strong> ditt namn visas för andra som ditt verifierade förnamn och första bokstaven i efternamnet, till exempel &quot;Anna S.&quot;. Namnet hämtas från din verifierade ID-handling, inte från ett konto hos Google eller från text du skriver in. Ett konto som inte är verifierat visar bara förnamn och märks som ej verifierat. Företag visas med företagsnamn, organisationsnummer och verifierad-märkning.</li>
          <li><strong>Ingen offentlig kundprofil:</strong> kunder har ingen offentlig profil. Hjälpare som är involverade i dina uppdrag ser ett kort med ditt visningsnamn, verifierad-märkning, medlem sedan, antal avslutade uppdrag och betyg. Det hela namnet och den exakta adressen visas först när bokningen är betald eller bekräftad.</li>
          <li><strong>Uppdrag och bokningar:</strong> uppdragsbeskrivningar, erbjudanden, tider, priser, bilder du laddar upp, betyg och omdömen.</li>
          <li><strong>Meddelanden och samtal:</strong> chattmeddelanden mellan kund och hjälpare samt uppgifter om samtal som kopplas via appen.</li>
          <li><strong>Plats och adress:</strong> din position används bara när du själv delar den, för att visa hjälpare eller uppdrag nära dig. Hjälpare visas med ett ungefärligt område på kartan. Adresser du sparar används för dina egna bokningar.</li>
          <li><strong>Betalningar och utbetalningar:</strong> betalningar och utbetalningar hanteras av Stripe. Velio får uppgift om att en betalning genomförts men tar aldrig emot eller sparar ditt fullständiga kortnummer. Hjälpare som tar emot utbetalningar lämnar de uppgifter Stripe kräver för kontroll av identitet och konto.</li>
          <li><strong>Företagsuppgifter:</strong> för hjälpare som är företag, oavsett bolagsform (till exempel aktiebolag eller enskild firma): organisationsnummer, företagsnamn och uppgift om F-skatt. För enskild firma är organisationsnumret samma som innehavarens personnummer. Det visas inte för andra användare.</li>
          <li><strong>Teknisk information:</strong> uppgifter som behövs för att tjänsten ska fungera och vara säker, till exempel inloggningsstatus och felloggar.</li>
        </ul>

        <h2>Varför vi behandlar uppgifterna</h2>
        <ul>
          <li>För att skapa och sköta ditt konto och koppla ihop kunder och hjälpare (avtal).</li>
          <li>För att genomföra bokningar, betalningar, utbetalningar och kvitton (avtal och rättslig förpliktelse).</li>
          <li>För att verifiera identitet och ålder, förebygga bedrägerier och skydda användare (berättigat intresse och rättslig förpliktelse).</li>
          <li>För att uppfylla krav i lag, till exempel bokföringsregler och rapportering av säljares inkomster till Skatteverket enligt reglerna för digitala plattformar (DAC7) (rättslig förpliktelse).</li>
          <li>För att ge support och hantera klagomål (avtal och berättigat intresse).</li>
        </ul>

        <h2>Vilka vi delar uppgifter med</h2>
        <p>Vi säljer aldrig dina personuppgifter. Vi delar uppgifter med:</p>
        <ul>
          <li><strong>Andra användare</strong> i den utsträckning som behövs för ett uppdrag, till exempel ditt visningsnamn (förnamn och första bokstaven i efternamnet), din profil och, efter en betald eller bekräftad bokning, ditt fullständiga namn och den adress som krävs för att utföra jobbet. Fullständigt namn står också på fakturan.</li>
          <li><strong>Leverantörer</strong> som behandlar uppgifter för vår räkning: Google Firebase (inloggning, databas och lagring), Stripe (betalningar och utbetalningar), Stripe Identity för identitetskontroll med ID-handling och selfie, Idura Verify (Criipto A/S) som kan förmedla BankID från Finansiell ID-Teknik BID AB för identifiering när BankID har aktiverats, Twilio (samtal och sms) samt Vercel (drift av vårt API).</li>
          <li><strong>Kartor:</strong> kartbilderna hämtas från OpenStreetMap, som då ser din IP-adress.</li>
          <li><strong>Myndigheter</strong> när lag kräver det, till exempel Skatteverket.</li>
        </ul>
        <p>Vissa leverantörer kan behandla uppgifter utanför EU/EES. Det sker då med stöd av EU-kommissionens standardavtalsklausuler eller annan giltig överföringsmekanism.</p>

        <h2>Hur länge vi sparar uppgifterna</h2>
        <p>
          Vi sparar uppgifterna så länge du har ett konto och därefter så länge det krävs enligt lag, till exempel underlag för betalningar enligt bokföringslagen (normalt sju år). Du kan radera ditt konto under Inställningar i appen.
        </p>

        <h2>Dina rättigheter</h2>
        <p>
          Du har rätt att få tillgång till dina uppgifter, få felaktiga uppgifter rättade, få uppgifter raderade, begränsa eller invända mot viss behandling och få ut dina uppgifter (dataportabilitet). Kontakta oss via Hjälp &amp; support i appen. Är du missnöjd med hur vi behandlar dina uppgifter kan du klaga hos Integritetsskyddsmyndigheten (IMY),{" "}
          <a href="https://www.imy.se">imy.se</a>.
        </p>

        <h2>Barn och unga</h2>
        <p>Användare under 18 år får bara använda Velio som hjälpare efter godkännande av vårdnadshavare. Se våra <a href={href("/terms")}>användarvillkor</a>.</p>

        <h2>Ändringar</h2>
        <p>Vi kan uppdatera den här policyn. Vid väsentliga ändringar informerar vi i appen. Datumet högst upp visar när policyn senast ändrades.</p>
      </Prose>
    </PublicPage>
  );
}
