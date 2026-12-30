"use client";

import { useState } from "react";
import { useVelio, type PostedJob } from "@/lib/velio/store";

const LOCKED = ["processing", "succeeded", "partially_refunded", "refunded", "disputed", "dispute_lost"];
export function RefreshMission({ job, onDone }: { job: PostedJob; onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const accountId = useVelio((s) => s.accountId);
  const archived = job.status === "archived" || job.status === "expired";
  const open = !job.status || job.status === "open";
  if ((!archived && !open) || job.ownerId !== accountId || job.workerId || job.assignedWorkerId || LOCKED.includes(job.paymentStatus || "")) return null;

  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          try {
            const { refreshCloudJob } = await import("@/lib/firebase/cloud");
            await refreshCloudJob(job.id);
            onDone?.();
            useVelio.getState().showToast(archived ? "Uppdraget är publicerat igen." : "Uppdraget är uppdaterat.");
          } catch (error) {
            useVelio.getState().showToast(error instanceof Error && error.message === "Uppdraget kan inte uppdateras längre." ? error.message : "Uppdraget kunde inte uppdateras. Försök igen.");
          } finally {
            setBusy(false);
          }
        }}
        className="min-h-10 rounded-full border border-line bg-paper px-4 py-2 text-[0.9375rem] font-semibold text-ink disabled:opacity-50"
      >
        {busy ? "Uppdaterar…" : archived ? "Publicera igen" : "Uppdatera uppdrag"}
      </button>
    </div>
  );
}

export function StaleMissionNotificationAction({ jobId, onDone }: { jobId: string; onDone: () => void }) {
  const job = useVelio((s) => s.posted.find((item) => item.id === jobId));
  return job ? <RefreshMission job={job} onDone={onDone} /> : null;
}
