import type { Metadata } from "next";
import { PublicPage } from "@/components/public/chrome";
import { GuardianConsent } from "@/components/public/guardian-consent";

export const metadata: Metadata = {
  title: "Godkännande för ung hjälpare",
  description: "Vårdnadshavare godkänner att en 16- eller 17-åring blir ung hjälpare på Velio.",
  robots: { index: false, follow: false },
};

export default function GuardianPage() {
  return (
    <PublicPage>
      <GuardianConsent />
    </PublicPage>
  );
}
