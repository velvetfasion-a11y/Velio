import type { Metadata } from "next";
import { CustomerPage } from "@/components/marketing/audience";

export const metadata: Metadata = {
  title: "Få hjälp hemma – ladda ner appen",
  description: "Beskriv jobbet i VELIO-appen och få erbjudanden från hjälpare nära dig. Städning, trädgård, flytt och mer. Betala tryggt i appen.",
  alternates: { canonical: "/fa-hjalp/" },
};

export default function Page() {
  return <CustomerPage />;
}
