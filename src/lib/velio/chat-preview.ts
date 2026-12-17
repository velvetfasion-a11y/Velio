import type { ChatMsg } from "@/lib/velio/store";
import { cardPreviewText, decodeStoredMessage, legacyCard, presentCard, stripAddressLines } from "@/lib/velio/chat-codec";
import { unsentNotice } from "@/lib/velio/chat-actions";

/**
 * Conversation list (Meddelanden) preview: says exactly what the last message or card was,
 * instead of a generic "Uppdatering i chatten". Never includes an address (card place / "Var:" line).
 */

const GENERIC = new Set(["Uppdatering i chatten", "Meddelandet har ångrats"]);

export type ChatPreview = { text: string; /** Show the "Du: " prefix in the list. */ mine: boolean };

function plainPreview(text: string) {
  if (/^data:image\//.test(text.trim())) return "Bild";
  const extra = text.match(/^Tillägg\s+([\d\s\u00a0]+\s*kr)\b/i);
  if (extra) return `Tillägg ${extra[1].replace(/[\s\u00a0]+/g, " ").trim()}`;
  return stripAddressLines(text);
}

/**
 * Preview for the last message of a thread.
 * @param peerName name of the other person (for "{Förnamn} har ångrat ett meddelande")
 */
export function chatListPreview(message: ChatMsg | undefined, peerName?: string): ChatPreview | null {
  if (!message) return null;
  const mine = message.from === "me";
  if (message.unsent) {
    // The notice already says who unsent it, so no "Du: " prefix.
    return { text: unsentNotice(mine, peerName), mine: false };
  }
  const card = message.card ? presentCard(message.card) : undefined;
  const text = message.text ?? "";
  if (!card && text) {
    const decoded = decodeStoredMessage(text);
    if (decoded.card) return { text: cardPreviewText(decoded.card), mine };
    const legacy = legacyCard(text);
    if (legacy) return { text: cardPreviewText(legacy), mine };
  }
  const cleaned = GENERIC.has(text.trim()) ? "" : plainPreview(text);
  // Plain or edited text: the latest text wins. A card without text shows what the card says.
  if (cleaned && !card) return { text: cleaned, mine };
  if (card) return { text: cardPreviewText(card), mine };
  if (cleaned) return { text: cleaned, mine };
  return null;
}
