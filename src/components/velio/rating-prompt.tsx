"use client";

import { friendlyFailure } from "@/lib/velio/error-dialog";
import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { usePublicIdentity } from "@/components/velio/identity-card";
import { cn } from "@/lib/cn";
import { submitRating } from "@/lib/stripe/api";
import { starWord, useRatings, type RatingTask } from "@/lib/velio/ratings";
import { safeError } from "@/lib/velio/safe-error";
import { TIP_MAX_SEK, TIP_MIN_SEK, TIPS_ENABLED } from "@/lib/velio/flags";
import { useVelio } from "@/lib/velio/store";

/** Five big stars. One tap picks, nothing else is needed. 56 pt targets, labelled for screen readers. */
export function StarPicker({ value, onChange }: { value: number; onChange: (stars: number) => void }) {
  return (
    <div role="radiogroup" aria-label="Betyg" className="flex justify-center gap-1">
      {[1, 2, 3, 4, 5].map((stars) => (
        <button
          key={stars}
          type="button"
          role="radio"
          aria-checked={value === stars}
          aria-label={stars + (stars === 1 ? " stjärna" : " stjärnor")}
          onClick={() => onChange(stars)}
          className="velio-tap grid size-14 place-items-center rounded-2xl"
        >
          <Star className={cn("size-11", stars <= value ? "fill-gold text-gold" : "text-[#8A9099]")} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

function RatingSheet({ task }: { task: RatingTask }) {
  const identity = usePublicIdentity(task.rateeId);
  const later = useRatings((state) => state.later);
  const done = useRatings((state) => state.done);
  const showToast = useVelio((state) => state.showToast);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = identity?.shortName || (task.role === "customer" ? "utföraren" : "kunden");
  // Dricks: only the customer tips the helper, only when tips are switched on. Nothing is charged here;
  // the payment sheet takes the money and only its success says the tip was sent.
  const canTip = TIPS_ENABLED && task.role === "customer";
  const [tipChoice, setTipChoice] = useState<number | "custom">(0);
  const [customTip, setCustomTip] = useState("");
  const [tipRequestId] = useState(() => "tip_" + (globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + Math.random().toString(36).slice(2)));
  const tipSek = !canTip ? 0 : tipChoice === "custom" ? Math.round(Number(customTip) || 0) : tipChoice;
  const tipInvalid = tipSek !== 0 && (tipSek < TIP_MIN_SEK || tipSek > TIP_MAX_SEK);

  function openTipPayment() {
    useVelio.setState({
      sheet: null,
      checkoutOpen: true,
      checkout: {
        offerId: "tip",
        jobId: task.jobId,
        jobTitle: task.title ? "Dricks · " + task.title : "Dricks",
        workerName: name,
        workerId: task.rateeId,
        priceSek: tipSek,
        tipRequestId,
      },
      checkoutAfter: () => showToast("Dricksen är skickad till " + name),
    });
  }

  async function send() {
    if (!stars || busy || tipInvalid) return;
    setBusy(true);
    setError("");
    try {
      await submitRating(task.jobId, stars, comment.trim());
      done(task.jobId);
      if (tipSek > 0) openTipPayment();
      else showToast("Tack för ditt betyg");
    } catch (failure) {
      const message = safeError(failure, "Betyget kunde inte skickas. Försök igen.");
      // Already rated (for example on another phone): nothing more to ask.
      if (/redan betygsatt/i.test(message)) {
        done(task.jobId);
        if (tipSek > 0) openTipPayment();
        else showToast("Du har redan betygsatt");
      } else {
        setError(friendlyFailure(failure, message, { source: "rating" }));
        setBusy(false);
      }
    }
  }

  return (
    <div className="velio-backdrop-in absolute inset-0 z-[60] flex flex-col justify-end bg-ink/35 backdrop-blur-[2px]" onClick={later}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Betygsätt"
        className="velio-sheet-up max-h-[92%] overflow-y-auto rounded-t-[1.75rem] bg-paper px-5 pt-3 pb-[calc(2rem+env(safe-area-inset-bottom))] shadow-soft lg:mx-auto lg:mb-6 lg:w-full lg:max-w-lg lg:rounded-[1.75rem]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-line" />
        <h2 className="ios-section text-center text-2xl">Hur gick det?</h2>
        <p className="mt-1 text-center text-[1.125rem] text-muted">Betygsätt {name}</p>
        <div className="mt-4">
          <StarPicker value={stars} onChange={setStars} />
          <p className="mt-1 h-7 text-center text-[1.25rem] font-semibold" aria-live="polite">
            {starWord(stars)}
          </p>
        </div>
        <input
          value={comment}
          onChange={(event) => setComment(event.target.value.slice(0, 200))}
          maxLength={200}
          enterKeyHint="done"
          autoComplete="off"
          aria-label="Kommentar"
          placeholder="Något kort (valfritt)"
          className="mt-3 h-12 w-full rounded-2xl border border-line bg-white px-4 text-[1rem] outline-none focus:border-ink"
        />
        {canTip ? (
          <div className="mt-4">
            <p className="text-[1rem] font-semibold">Ge dricks till {name} (valfritt)</p>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Dricks">
              {([0, 20, 50, 100, "custom"] as const).map((choice) => (
                <button
                  key={String(choice)}
                  type="button"
                  role="radio"
                  aria-checked={tipChoice === choice}
                  onClick={() => setTipChoice(choice)}
                  className={cn(
                    "velio-tap min-h-11 rounded-full px-4 text-[1rem] font-semibold",
                    tipChoice === choice ? "bg-ink text-paper" : "border border-line bg-white text-ink",
                  )}
                >
                  {choice === 0 ? "Ingen" : choice === "custom" ? "Eget" : choice + " kr"}
                </button>
              ))}
            </div>
            {tipChoice === "custom" ? (
              <input
                inputMode="numeric"
                value={customTip}
                onChange={(event) => setCustomTip(event.target.value.replace(/[^\d]/g, "").slice(0, 4))}
                aria-label="Belopp i kr"
                placeholder={"Belopp i kr (" + TIP_MIN_SEK + "–" + TIP_MAX_SEK + ")"}
                className="mt-2 h-12 w-full rounded-2xl border border-line bg-white px-4 text-[1rem] outline-none focus:border-ink"
              />
            ) : null}
            {tipInvalid ? (
              <p className="mt-1 text-[0.9375rem] text-muted">Dricks kan vara {TIP_MIN_SEK} till {TIP_MAX_SEK} kr.</p>
            ) : tipSek > 0 ? (
              <p className="mt-1 text-[0.9375rem] text-muted">Hela dricksen går till {name}. Du betalar den i nästa steg.</p>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="mt-3 text-center text-[1rem] font-semibold text-[#B42318]">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => void send()}
          disabled={!stars || busy || tipInvalid}
          className="velio-tap mt-4 flex min-h-14 w-full items-center justify-center rounded-full bg-brown px-4 text-[1.125rem] font-semibold text-paper shadow-soft disabled:opacity-40"
        >
          {busy ? "Skickar…" : tipSek > 0 ? "Skicka betyg och ge dricks" : "Skicka betyg"}
        </button>
        <button type="button" onClick={later} className="velio-tap mt-2 flex min-h-12 w-full items-center justify-center rounded-full text-[1rem] font-semibold text-muted">
          Inte nu
        </button>
      </div>
    </div>
  );
}

/** Mounted once in the app. Opens by itself after an approval, or when a finished job still waits for your rating. */
export function RatingHost() {
  const loggedIn = useVelio((state) => state.loggedIn);
  const current = useRatings((state) => state.current);
  const task = useRatings((state) => state.tasks.find((item) => item.jobId === state.current) ?? null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || !loggedIn || !current || !task) return null;
  return <RatingSheet key={task.jobId} task={task} />;
}

/** "Betygsätt" button for a finished job that has no rating from you yet. Nothing when it is already rated. */
export function RateJobButton({ jobId, className }: { jobId: string; className?: string }) {
  const pending = useRatings((state) => state.tasks.some((task) => task.jobId === jobId));
  const open = useRatings((state) => state.open);
  if (!pending) return null;
  return (
    <button
      type="button"
      onClick={() => open(jobId)}
      className={cn("velio-tap mt-2 inline-flex min-h-11 items-center gap-2 rounded-full bg-brown px-5 text-[1rem] font-semibold text-paper", className)}
    >
      <Star className="size-5 fill-gold text-gold" aria-hidden="true" />
      Betygsätt
    </button>
  );
}
