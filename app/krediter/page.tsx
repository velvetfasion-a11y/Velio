import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { absolute: "VELIO" },
  robots: { index: false, follow: false },
};

/** The former "Bildkällor" page was removed; the old URL now goes to the home page. */
export default function RemovedCreditsPage() {
  const base = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
  const home = `${base}/`;
  return (
    <main className="velio-safe-pad mx-auto min-h-screen max-w-lg bg-[#FAF8F5] px-5 py-8 text-[#1C1410]">
      <meta httpEquiv="refresh" content={`0;url=${home}`} />
      <link rel="canonical" href={home} />
      <script dangerouslySetInnerHTML={{ __html: `location.replace(${JSON.stringify(home)});` }} />
      <a href={home} className="text-[1rem] font-semibold text-[#6B4226]">
        Tillbaka till VELIO
      </a>
    </main>
  );
}
