import type { ChatMsg } from "./store";
import { decodeStoredMessage, legacyCard } from "./chat-codec";

/** Apple Messages limits: edit within 15 minutes of sending, at most 5 edits; unsend within 2 minutes. */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
export const UNSEND_WINDOW_MS = 2 * 60 * 1000;
export const MAX_EDITS = 5;

export const UNSENT_PREVIEW = "Meddelandet har ångrats";

/** Plain text only: no cards (structured or encoded), no missed-call notice, not unsent, not deleted for me. */
export function isPlainTextMessage(message: ChatMsg): boolean {
  if (message.card || message.unsent || message.deleted) return false;
  const text = message.text ?? "";
  if (!text.trim()) return false;
  if (decodeStoredMessage(text).card || legacyCard(text)) return false;
  if (text === "Missat samtal") return false;
  return true;
}

function ageMs(message: ChatMsg, now: number): number | null {
  if (typeof message.sentAt !== "number" || !Number.isFinite(message.sentAt)) return null;
  return now - message.sentAt;
}

/** Own plain text message, within 15 minutes of the server send time, fewer than 5 edits. */
export function canEditMessage(message: ChatMsg, now = Date.now()): boolean {
  if (message.from !== "me" || !isPlainTextMessage(message)) return false;
  if ((message.editCount ?? 0) >= MAX_EDITS) return false;
  const age = ageMs(message, now);
  return age !== null && age <= EDIT_WINDOW_MS;
}

/** Own plain text message, within 2 minutes of the server send time. */
export function canUnsendMessage(message: ChatMsg, now = Date.now()): boolean {
  if (message.from !== "me" || !isPlainTextMessage(message)) return false;
  const age = ageMs(message, now);
  return age !== null && age <= UNSEND_WINDOW_MS;
}

/** "Du har ångrat ett meddelande" / "Anna har ångrat ett meddelande". */
export function unsentNotice(mine: boolean, peerName?: string): string {
  if (mine) return "Du har ångrat ett meddelande";
  const first = (peerName ?? "").trim().split(/\s+/)[0] ?? "";
  return first ? `${first} har ångrat ett meddelande` : "Meddelandet har ångrats";
}

/** Chat list preview text for a message. */
export function previewForMessage(message: ChatMsg): string | undefined {
  if (message.unsent) return UNSENT_PREVIEW;
  return undefined;
}

const HIDDEN_KEY = "velio.chat.hiddenForMe";

function hiddenStore(): Record<string, string[]> {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(HIDDEN_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

const hiddenListeners = new Set<() => void>();
let hiddenVersion = 0;

/** "Radera" = delete for me only. Kept on this device, never touches Firestore, so the other person still sees it. */
export function hideMessageForMe(peerId: string, messageId: string) {
  const store = hiddenStore();
  const list = new Set(store[peerId] ?? []);
  list.add(messageId);
  store[peerId] = [...list].slice(-2000);
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(store));
  } catch {
    /* Private mode: the message is hidden for this session only. */
  }
  sessionHidden.add(`${peerId}/${messageId}`);
  hiddenVersion += 1;
  hiddenListeners.forEach((listener) => listener());
}

const sessionHidden = new Set<string>();

export function isHiddenForMe(peerId: string, messageId: string): boolean {
  if (sessionHidden.has(`${peerId}/${messageId}`)) return true;
  return (hiddenStore()[peerId] ?? []).includes(messageId);
}

export function subscribeHidden(listener: () => void) {
  hiddenListeners.add(listener);
  return () => {
    hiddenListeners.delete(listener);
  };
}

export function hiddenSnapshot() {
  return hiddenVersion;
}

/** Marks messages this person deleted for themselves. */
export function applyHiddenForMe(peerId: string, messages: ChatMsg[]): ChatMsg[] {
  if (!messages.some((message) => isHiddenForMe(peerId, message.id))) return messages;
  return messages.map((message) => (isHiddenForMe(peerId, message.id) ? { ...message, deleted: true } : message));
}
