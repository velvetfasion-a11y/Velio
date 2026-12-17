import type { Metadata } from "next";
import { AppEntry } from "@/components/public/app-gate";

export const metadata: Metadata = {
  title: { absolute: "VELIO – webbversionen" },
  description: "Boka hjälp eller ta uppdrag i VELIO på webben. Appen är enklast.",
  alternates: { canonical: "/app/" },
  robots: { index: false, follow: true },
};

/** The web version of the app UI. The public start page at / only shows and sells the app; this route opens the app itself. */
const flag = `(function(){try{document.documentElement.setAttribute("data-velio","app");window.localStorage&&window.localStorage.setItem("velio-entered","1")}catch(e){}})();`;

export default function Page() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: flag }} />
      <AppEntry />
    </>
  );
}
