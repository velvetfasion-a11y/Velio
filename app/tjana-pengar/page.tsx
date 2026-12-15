import type { Metadata } from "next";
import { WorkerPage } from "@/components/marketing/audience";

export const metadata: Metadata = {
  title: "Tjäna pengar med VELIO – bli hjälpare",
  description: "Ta uppdrag när det passar dig och sätt ditt eget pris. Få betalt via Stripe när kunden godkänt jobbet. Ladda ner VELIO-appen.",
  alternates: { canonical: "/tjana-pengar/" },
};

export default function Page() {
  return <WorkerPage />;
}
