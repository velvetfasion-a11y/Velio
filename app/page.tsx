import type { Metadata } from "next";
import { AppGate } from "@/components/public/app-gate";
import { Landing } from "@/components/public/landing";
import { JsonLd } from "@/components/public/chrome";
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, organizationJsonLd, SITE_URL, websiteJsonLd } from "@/lib/velio/seo";

export const metadata: Metadata = {
  title: { absolute: DEFAULT_TITLE },
  description: DEFAULT_DESCRIPTION,
  alternates: { canonical: "/" },
};

/**
 * Runs before first paint. Returning visitors, installed PWAs and app deep links (?tjanst=, ?app=1,
 * Stripe redirect_status, Firebase auth returns) skip the landing page and see the app splash instead.
 * Marketing parameters such as utm_* alone keep the landing page.
 */
const bootScript = `(function(){try{var d=document.documentElement,l=window.location,app=false,ls=null;try{ls=window.localStorage}catch(e){}
var p=new URLSearchParams(l.search),skip=/^(utm_.*|fbclid|gclid|gbraid|wbraid|msclkid|ttclid|igshid|ref|source)$/;p.forEach(function(v,k){if(!skip.test(k))app=true});
if(l.hash&&l.hash.length>1)app=true;
if(!app&&ls&&(ls.getItem("velio-entered")==="1"||ls.getItem("velio-v6")))app=true;
if(!app&&((window.matchMedia&&window.matchMedia("(display-mode: standalone)").matches)||window.navigator.standalone))app=true;
if(app){d.setAttribute("data-velio","app");try{ls&&ls.setItem("velio-entered","1")}catch(e){}}}catch(e){}})();`;

export default function Page() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      <JsonLd
        data={[
          organizationJsonLd(),
          websiteJsonLd(),
          {
            "@type": "Service",
            "@id": `${SITE_URL}/#service`,
            name: "Hemhjälp via Velio",
            serviceType: "Hemtjänster: städning, trädgård, flytt, montering, el, VVS och mer",
            provider: { "@id": `${SITE_URL}/#organization` },
            areaServed: { "@type": "City", name: "Stockholm" },
            url: `${SITE_URL}/`,
          },
        ]}
      />
      <AppGate>
        <Landing />
      </AppGate>
    </>
  );
}
