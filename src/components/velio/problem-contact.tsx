"use client";

import { useState } from "react";
import { Mail } from "lucide-react";
import { SUPPORT_EMAIL } from "@/lib/velio/legal-entity";
import { isCloudActive } from "@/lib/firebase/session";
import { paymentsConnected } from "@/lib/stripe/config";
import { useVelio } from "@/lib/velio/store";

/** Short job reference shown to the customer and put in the email subject. */
export function shortJobRef(jobId: string | undefined) {
  return String(jobId || "").replace(/[^A-Za-z0-9]/g, "").slice(-6).toUpperCase();
}

export function problemMailHref(jobId: string | undefined, note = "") {
  const ref = shortJobRef(jobId);
  const subject = ref ? `Problem med uppdrag ${ref}` : "Problem med uppdrag";
  const body = note.trim() ? `${note.trim()}\n\n` : "";
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${body}Uppdrag: ${jobId || "-"}\n`)}`;
}

/**
 * "Rapportera problem" is a contact action: the customer can email VELIO or send a short note to admin.
 * It never pauses or holds the worker payout.
 */
export function ProblemContact({ jobId, fallbackTargetUid, onDone }: { jobId: string; fallbackTargetUid?: string; onDone?: () => void }) {
  const showToast = useVelio((state) => state.showToast);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const ref = shortJobRef(jobId);

  const send = async () => {
    if (!note.trim()) return showToast("Skriv något kort, eller mejla oss");
    setBusy(true);
    try {
      if (jobId && paymentsConnected() && isCloudActive()) {
        const { reportJobProblem } = await import("@/lib/stripe/api");
        await reportJobProblem({ jobId, reason: "other", note: note.trim() });
      } else {
        const { reportUser } = await import("@/lib/firebase/cloud");
        await reportUser({ targetUid: fallbackTargetUid || jobId, jobId: jobId || undefined, reason: "other", note: note.trim() });
      }
      setSent(true);
      showToast("Tack, vi har tagit emot det");
      onDone?.();
    } catch (error) {
      const { cloudErrorSv } = await import("@/lib/firebase/cloud");
      showToast(cloudErrorSv(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="text-[0.9375rem] leading-snug text-muted">
        Har något gått fel? Kontakta oss så hjälper vi dig.{ref ? ` Uppdrag ${ref}.` : ""}
      </p>
      <a
        href={problemMailHref(jobId, note)}
        className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#111111] text-[1rem] font-semibold text-white"
      >
        <Mail className="size-4" /> Mejla oss
      </a>
      {sent ? (
        <p className="mt-3 text-[0.9375rem] font-semibold">Tack, vi har tagit emot det.</p>
      ) : (
        <>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            placeholder="Beskriv kort vad som hänt (valfritt)"
            className="mt-3 w-full rounded-2xl border border-line bg-white px-3 py-2 text-[1rem] outline-none"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void send()}
            className="mt-2 h-11 w-full rounded-full border border-line bg-white text-[1rem] font-semibold disabled:opacity-50"
          >
            {busy ? "Skickar…" : "Skicka till VELIO"}
          </button>
        </>
      )}
    </div>
  );
}
