"use client";

import { useEffect } from "react";
import { ownBusiness, useVelio } from "@/lib/velio/store";

/**
 * "Att betala" dead end -> a clear next step when the helper cannot receive payouts yet.
 * Customer paying another helper: open the chat with that helper with a polite reminder pre-filled (never auto-sent).
 * The signed-in person IS the helper (own offer / mode switch while testing): go straight to VELIO Business -> Få betalt.
 */

import { GET_PAID_ANCHOR_ID, PAYOUT_REMINDER_MESSAGE } from "@/lib/velio/payout-cta-copy";
export { GET_PAID_ANCHOR_ID, PAYOUT_REMINDER_MESSAGE, helperPayoutPendingSentence, isHelperPayoutPendingMessage, isOwnHelper } from "@/lib/velio/payout-cta-copy";

// ---------------------------------------------------------------- chat draft pre-fill

const DRAFT_EVENT = "velio:chat-draft";
let queuedDraft: { peerId: string; text: string } | null = null;

export function queueChatDraft(peerId: string, text: string) {
  queuedDraft = { peerId, text };
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(DRAFT_EVENT));
}

function takeQueuedDraft(peerId: string) {
  if (!queuedDraft || queuedDraft.peerId !== peerId) return "";
  const text = queuedDraft.text;
  queuedDraft = null;
  return text;
}

/** Chat composer: picks up a queued pre-fill for this thread (on mount or while already open). Never overwrites typed text. */
export function useQueuedChatDraft(peerId: string | null | undefined, setDraft: (update: (current: string) => string) => void) {
  useEffect(() => {
    if (!peerId || typeof window === "undefined") return;
    const apply = () => {
      const text = takeQueuedDraft(peerId);
      if (text) setDraft((current) => (current.trim() ? current : text));
    };
    apply();
    window.addEventListener(DRAFT_EVENT, apply);
    return () => window.removeEventListener(DRAFT_EVENT, apply);
  }, [peerId, setDraft]);
}

// ---------------------------------------------------------------- actions

/** Customer: close payment, open the chat with the helper, pre-fill the reminder. The customer taps Skicka. */
export function remindHelperInChat(workerId: string) {
  const state = useVelio.getState();
  state.closeCheckout();
  if (!workerId) {
    state.go("inbox");
    return;
  }
  queueChatDraft(workerId, PAYOUT_REMINDER_MESSAGE);
  state.openThread(workerId);
}

function scrollToGetPaid(attempt = 0) {
  if (typeof document === "undefined") return;
  const node = document.getElementById(GET_PAID_ANCHOR_ID);
  if (node) {
    node.scrollIntoView({ block: "start", behavior: "smooth" });
    return;
  }
  if (attempt < 20) window.setTimeout(() => scrollToGetPaid(attempt + 1), 150);
}

/** Own helper account: switch to VELIO Business and open the Få betalt (payout setup) card. */
export function openOwnPayoutSetup() {
  const state = useVelio.getState();
  state.closeCheckout();
  state.closeSheet();
  const own = ownBusiness({ accountId: state.accountId, directory: state.directory, loggedIn: true });
  if (own) state.setAccountMode("business");
  useVelio.getState().go("business");
  if (typeof window !== "undefined") window.setTimeout(() => scrollToGetPaid(), 200);
}
