"use client";

import "./globals.css";
import { CrashScreen, ErrorDialogHost } from "@/components/velio/error-dialog";

/** Root crash (replaces the root layout): never the raw Next.js "Application error" screen. */
export default function GlobalError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="sv">
      <body>
        <CrashScreen error={error} />
        <ErrorDialogHost />
      </body>
    </html>
  );
}
