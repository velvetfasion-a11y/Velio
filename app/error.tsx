"use client";

import { CrashScreen } from "@/components/velio/error-dialog";

/** Route-level crash: same friendly popup as everywhere else, with "Ladda om". */
export default function Error({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  return <CrashScreen error={error} />;
}
