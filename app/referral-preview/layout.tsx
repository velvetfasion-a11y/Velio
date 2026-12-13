import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Värvning",
  robots: { index: false, follow: false },
};

export default function ReferralPreviewLayout({ children }: { children: React.ReactNode }) {
  return children;
}
