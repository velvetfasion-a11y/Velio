import type { Metadata } from "next";
import { PublicPage, Prose } from "@/components/public/chrome";
import { href } from "@/lib/velio/seo";
import { LEGAL_UPDATED, SUPPORT_EMAIL, companyLine } from "@/lib/velio/legal-entity";

export const metadata: Metadata = {
  title: "Användarvillkor",
  description: "Villkor för att använda Velio: Velios roll som marknadsplats, bokning, betalning via Stripe, avbokning, hjälpares ansvar och regler för unga hjälpare.",
  alternates: { canonical: href("/terms") },
  openGraph: { title: "Användarvillkor | Velio", url: href("/terms") },
};

export default function TermsPage() {
  return (
    <PublicPage>
      <Prose
        title="Användarvillkor"
        updated={LEGAL_UPDATED}
        lead="De här villkoren gäller när du använder velio.nu och Velio-appen, som kund eller som hjälpare. Genom att skapa ett konto godkänner du villkoren."
      >
        <h2>1. Velios roll</h2>
        <p>
          Velio drivs av {companyLine()}. Velio är en digital marknadsplats som kopplar ihop personer som behöver hjälp i hemmet (kunder) med personer och företag som utför uppdrag (hjälpare). Avtalet om själva uppdraget ingås direkt mellan kund och hjälpare. Velio är inte arbetsgivare åt hjälparna och utför inte uppdragen, men tillhandahåller tjänsten, betalningslösningen och supporten.
        </p>

        <h2>2. Konto</h2>
        <ul>
          <li>Du ansvarar för att uppgifterna i ditt konto är korrekta och för att hålla dina inloggningsuppgifter hemliga.</li>
          <li>Vissa funktioner, till exempel att boka eller publicera uppdrag, kan kräva att du verifierar dig med ID-handling och selfie (eller med BankID när det finns).</li>
          <li>Kunder ska vara minst 16 år. För hjälpare under 18 år gäller reglerna i avsnitt 7.</li>
          <li>Du kan radera ditt konto när du vill under Inställningar i appen.</li>
        </ul>

        <h2>3. Uppdrag, erbjudanden och bokning</h2>
        <ul>
          <li>Kunden beskriver uppdraget. Hjälpare kan svara med ett erbjudande med pris.</li>
          <li>En bokning är bindande när kunden har godkänt ett erbjudande och betalningen är genomförd eller reserverad. Uppdraget gäller den tid och det pris som båda har bekräftat.</li>
          <li>Priser som visas på velio.nu innan ett erbjudande är uppskattningar och inte offerter.</li>
        </ul>

        <h2>4. Betalning</h2>
        <ul>
          <li>Betalning sker i appen via vår betalpartner Stripe. Kunden ser totalbeloppet, inklusive Velios serviceavgift, innan betalningen.</li>
          <li>Hjälparens belopp läggs till i hjälparens saldo när kunden betalar. Av säkerhetsskäl kan beloppet tas ut efter 30 minuter. Hjälpare som tar emot utbetalningar måste lämna de uppgifter Stripe och svensk lag kräver och godkänna <a href="https://stripe.com/se/legal/connect-account">Stripes avtal för anslutna konton (Connected Account Agreement)</a>. Väljer hjälparen direktutbetalning dras en avgift på 15 kr + 1,5 % av beloppet från utbetalningen.</li>
          <li>Identitetskontrollen görs av Stripe (Stripe Identity). Se integritetspolicyn för vad som behandlas.</li>
          <li>Betalning för uppdrag som förmedlats via Velio ska ske genom Velio och inte vid sidan av tjänsten.</li>
          <li>Dricks är frivillig och betalas separat när uppdraget är godkänt. En avgift för kortbetalningen dras från dricksen innan den betalas ut till hjälparen. Om dricksen återbetalas eller bestrids dras den tillbaka från hjälparen.</li>
          <li>Om en kund bestrider eller återkräver en betalning (chargeback) efter att hjälparen har fått betalt, står Velio för förlusten. Har hjälparen orsakat det genom bedrägeri eller brott mot villkoren får Velio dra beloppet från hjälparens kommande utbetalningar.</li>
        </ul>

        <h2>5. Avbokning</h2>
        <ul>
          <li>Avbokning görs från uppdraget i appen, av kunden eller hjälparen.</li>
          <li>Ett uppdrag kan avbokas så länge betalningen inte har genomförts och utbetalningen inte har startat. En reserverad betalning släpps då automatiskt.</li>
          <li>Har betalningen redan genomförts, eller om du är missnöjd med ett utfört uppdrag, kontaktar du oss via Hjälp &amp; support så hjälper vi till.</li>
        </ul>

        <h2>6. Hjälparens ansvar</h2>
        <ul>
          <li>Hjälparen ansvarar för att utföra uppdraget fackmässigt och enligt överenskommelse, och för att ha de tillstånd, behörigheter och försäkringar som krävs för tjänsten, till exempel behörighet för elarbete.</li>
          <li>Hjälparen ansvarar för sin egen skatt och, för företag oavsett bolagsform (aktiebolag, enskild firma, handelsbolag, kommanditbolag eller ekonomisk förening), för F-skatt och moms. Velio kan vara skyldigt att lämna uppgifter om hjälpares försäljning till Skatteverket.</li>
          <li>RUT- och ROT-avdrag gäller bara när reglerna hos Skatteverket är uppfyllda. Uppgifter om avdrag på velio.nu är en vägledning, inte ett bindande besked.</li>
        </ul>

        <h2>7. Unga hjälpare</h2>
        <ul>
          <li>Hjälpare ska vara minst 16 år. Personer under 16 år kan inte bli hjälpare.</li>
          <li>Hjälpare som är 16 eller 17 år (unga hjälpare) kan skicka erbjudanden och ta uppdrag först när en vårdnadshavare har godkänt det. Vårdnadshavaren får en personlig länk via e-post eller sms, läser vilka uppdrag och regler som gäller och godkänner eller avböjer. Velio sparar svaret, tidpunkten och vem som svarade. Vårdnadshavaren kan när som helst återkalla godkännandet via samma länk eller genom att kontakta oss, och då döljs profilen. Godkännande med BankID kan senare ersätta länken.</li>
          <li>Unga hjälpare får bara ta lätta uppdrag som är lämpliga för åldern, till exempel handla och ärenden, städning, lättare trädgårdsarbete, enkel montering, barnvakt, läxhjälp, djurpassning och hjälp med teknik. Arbete med el, VVS, bygg och renovering, arbete på höjd, farliga maskiner, kemikalier, flytt och tunga lyft samt körning är inte tillåtet. Velio stoppar sådana uppdrag i tjänsten.</li>
          <li>Unga hjälpare får inte arbeta mellan klockan 22 och 06 och högst 8 timmar per dag och 40 timmar per vecka. Arbetet får inte hindra skolgången.</li>
          <li>Unga hjälpare använder Velio som privatpersoner och kan inte vara hjälpare genom ett företag eller med F-skatt.</li>
          <li>Utbetalningskonto för hjälpare under 18 år kan inte öppnas ännu, eftersom Stripe kräver att en vårdnadshavare står som ansvarig för kontot. Velio informerar när det går.</li>
        </ul>

        <h2>8. Uppförande</h2>
        <p>
          Var schysst och ärlig. Det är inte tillåtet att lämna falska uppgifter eller omdömen, trakassera andra användare, använda tjänsten för olagliga uppdrag eller försöka kringgå betalningen. Velio kan pausa eller stänga konton som bryter mot villkoren.
        </p>
        <p>
          Du kan blockera en användare och rapportera problem direkt i chatten. En blockerad användare kan inte skriva till dig eller skicka offerter på dina uppdrag.
        </p>

        <h2>9. Ansvarsbegränsning</h2>
        <p>
          Velio ansvarar för att tjänsten fungerar med skälig omsorg. Velio ansvarar inte för hur ett uppdrag utförs av hjälparen, men hjälper till att lösa tvister via supporten. Ingenting i villkoren begränsar dina rättigheter som konsument enligt tvingande lag.
        </p>

        <h2>10. Personuppgifter</h2>
        <p>
          Hur vi behandlar personuppgifter beskrivs i vår <a href={href("/privacy")}>integritetspolicy</a>.
        </p>

        <h2>11. Ändringar och tvister</h2>
        <p>
          Vi kan uppdatera villkoren. Väsentliga ändringar meddelas i appen innan de börjar gälla. Svensk lag gäller. Som konsument kan du också vända dig till Allmänna reklamationsnämnden (ARN),{" "}
          <a href="https://www.arn.se">arn.se</a>.
        </p>

        <h2>Kontakt</h2>
        <p>
          Frågor om villkoren skickar du till <a href={"mailto:" + SUPPORT_EMAIL}>{SUPPORT_EMAIL}</a> eller via <strong>Hjälp &amp; support</strong> i appen under Profil.
        </p>
      </Prose>
    </PublicPage>
  );
}
