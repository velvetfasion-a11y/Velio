import type { Metadata } from "next";

/** Internal route: never indexed, never in sitemap.xml, disallowed in robots.txt. */
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  alternates: { canonical: null },
};

export default function InternalLayout({ children }: { children: React.ReactNode }) {
  return <div data-velio-admin="" style={{ display: "contents" }}>{children}</div>;
}
