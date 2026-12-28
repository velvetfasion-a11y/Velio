"use client";

import { ownBusiness, useVelio } from "@/lib/velio/store";
import { formatPublicName } from "@/lib/velio/person-name";
import { helperPayoutPendingSentence, isOwnHelper, openOwnPayoutSetup, remindHelperInChat } from "@/lib/velio/payout-cta";

/**
 * Shown instead of the dead-end "Hjälparen håller på att slutföra sin utbetalningsinfo" text.
 * - Customer paying another helper: "Påminn hjälparen i chatten" (opens the chat, reminder pre-filled, not sent).
 * - Signed-in person is the helper: black "Lägg till utbetalningsinfo →" straight to VELIO Business -> Få betalt.
 */
export function PayoutSetupNotice({
  workerId,
  helperName,
  compact = false,
}: {
  workerId: string | null | undefined;
  helperName?: string | null;
  compact?: boolean;
}) {
  const accountId = useVelio((state) => state.accountId);
  const directory = useVelio((state) => state.directory);
  const own = ownBusiness({ accountId, directory, loggedIn: true });
  const mine = isOwnHelper(workerId, accountId, own?.id);
  const shown = helperName ? formatPublicName(helperName) || helperName : "";
  return (
    <div className={(compact ? "mt-2 " : "mt-3 ") + "rounded-2xl border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-3 text-left"} role="status" data-payout-notice={mine ? "own" : "customer"}>
      <p className="text-[0.9375rem] leading-snug font-medium text-[#111111]">
        {mine
          ? "Du behöver först lägga till din utbetalningsinfo i VELIO Business innan betalningen kan göras."
          : helperPayoutPendingSentence(shown)}
      </p>
      {mine ? (
        <button
          type="button"
          onClick={openOwnPayoutSetup}
          className="mt-2.5 flex h-12 w-full items-center justify-center rounded-full bg-[#111111] px-4 text-[1rem] font-semibold text-white active:scale-[0.99]"
        >
          Lägg till utbetalningsinfo →
        </button>
      ) : (
        <button
          type="button"
          onClick={() => remindHelperInChat(workerId || "")}
          className="mt-2.5 flex h-12 w-full items-center justify-center rounded-full bg-[#111111] px-4 text-[1rem] font-semibold text-white active:scale-[0.99]"
        >
          Påminn hjälparen i chatten
        </button>
      )}
    </div>
  );
}
