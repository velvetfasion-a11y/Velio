import type { Metadata } from "next";
import { DownloadPage } from "@/components/marketing/audience";

export const metadata: Metadata = {
  title: "Ladda ner VELIO-appen",
  description: "VELIO-appen för iPhone: hitta hjälpare nära dig eller tjäna pengar på uppdrag. Så kommer du igång.",
  alternates: { canonical: "/ladda-ner/" },
};

export default function Page() {
  return <DownloadPage />;
}
