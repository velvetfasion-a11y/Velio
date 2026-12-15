import type { Metadata } from "next";
import { AppGate } from "@/components/public/app-gate";
import { HomePage } from "@/components/marketing/home";
import { JsonLd } from "@/components/public/chrome";
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, organizationJsonLd, SITE_URL, websiteJsonLd } from "@/lib/velio/seo";

export const metadata: Metadata = {
  title: { absolute: "VELIO – Hjälp hemma. Direkt i appen." },
  description: DEFAULT_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION, url: "/" },
};

/**
 * Runs before first paint. The public start page is a showcase that pushes the app download. These visits skip it
 * and open the app UI instead:
 *  - the iOS app (scripts/prepare-www.mjs sets data-velio="app" before this script runs),
 *  - an installed PWA (display-mode: standalone),
 *  - app deep links and returns (?tjanst=, ?app=1, Stripe redirect_status, Firebase auth returns, #hash).
 * Marketing parameters such as utm_* alone keep the showcase. The web version of the app lives at /app/.
 */
const bootScript = `(function(){try{var d=document.documentElement,l=window.location,app=d.getAttribute("data-velio")==="app";
var p=new URLSearchParams(l.search),skip=/^(utm_.*|fbclid|gclid|gbraid|wbraid|msclkid|ttclid|igshid|ref|source)$/;p.forEach(function(v,k){if(!skip.test(k))app=true});
if(l.hash&&l.hash.length>1)app=true;
if(!app&&((window.matchMedia&&window.matchMedia("(display-mode: standalone)").matches)||window.navigator.standalone))app=true;
if(app){d.setAttribute("data-velio","app");try{window.localStorage&&window.localStorage.setItem("velio-entered","1")}catch(e){}}}catch(e){}})();`;

export default async function Page() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      <JsonLd
        data={[
          organizationJsonLd(),
          websiteJsonLd(),
          {
            "@type": "Service",
            "@id": SITE_URL + "/#service",
            name: "Hemhjälp via Velio",
            serviceType: "Hemtjänster: städning, trädgård, flytt, montering, el, VVS och mer",
            provider: { "@id": SITE_URL + "/#organization" },
            areaServed: { "@type": "City", name: "Stockholm" },
            url: SITE_URL + "/",
          },
        ]}
      />
      <AppGate>
        <HomePage />
      </AppGate>
    </>
  );
}
