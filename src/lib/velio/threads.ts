import type { ChatMsg } from "@/lib/velio/store";

/**
 * One chat per pair of people can hold several jobs over time. Every message may carry the job it belongs to
 * (a Firestore job id, or "bk-…" for a direct booking). A thread is split into sections wherever that changes,
 * so status, time cards, payment and cancel always act on the job the user is looking at.
 */
export type ThreadSection = { key: string | undefined; messages: ChatMsg[]; start: number };

export const DIRECT_BOOKING_PREFIX = "bk-";

export function isDirectBookingKey(key: string | undefined) {
  return Boolean(key && key.startsWith(DIRECT_BOOKING_PREFIX));
}

/** initialKey is the job the chat was created for; older messages without a job belong to it. */
export function splitSections(messages: ChatMsg[], initialKey?: string): ThreadSection[] {
  const sections: ThreadSection[] = [];
  let current: ThreadSection = { key: initialKey || undefined, messages: [], start: 0 };
  messages.forEach((message, index) => {
    if (message.job && message.job !== current.key) {
      if (current.messages.length === 0) {
        current.key = message.job;
        current.start = index;
      } else {
        sections.push(current);
        current = { key: message.job, messages: [], start: index };
      }
    }
    current.messages.push(message);
  });
  sections.push(current);
  return sections;
}

export function lastSection(messages: ChatMsg[], initialKey?: string): ThreadSection {
  const sections = splitSections(messages, initialKey);
  return sections[sections.length - 1];
}

/** The section a given message sits in (for actions on an older card). */
export function sectionOf(messages: ChatMsg[], messageId: string | undefined, initialKey?: string): ThreadSection {
  const sections = splitSections(messages, initialKey);
  if (messageId) {
    const hit = sections.find((section) => section.messages.some((message) => message.id === messageId));
    if (hit) return hit;
  }
  return sections[sections.length - 1];
}
