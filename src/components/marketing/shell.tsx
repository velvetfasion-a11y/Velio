import type { ReactNode } from "react";
import { PublicPage } from "@/components/public/chrome";
import { StickyDownloadBar } from "@/components/marketing/parts";

export function MarketingShell({ children }: { children: ReactNode }) {
  return (
    <PublicPage wide>
      {children}
      <StickyDownloadBar />
    </PublicPage>
  );
}
