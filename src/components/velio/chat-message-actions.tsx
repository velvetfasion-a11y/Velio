"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Copy, Pencil, Trash2, Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ChatMsg } from "@/lib/velio/store";
import { useVelio } from "@/lib/velio/store";
import { isCloudActive } from "@/lib/firebase/session";
import {
  applyHiddenForMe,
  canEditMessage,
  canUnsendMessage,
  hiddenSnapshot,
  hideMessageForMe,
  subscribeHidden,
  unsentNotice,
} from "@/lib/velio/chat-actions";

/** Messages of a thread without the ones this person deleted for themselves ("Radera"). */
export function useVisibleMessages(peerId: string, messages: ChatMsg[]): ChatMsg[] {
  useSyncExternalStore(subscribeHidden, hiddenSnapshot, () => 0);
  return applyHiddenForMe(peerId, messages).filter((message) => !message.deleted);
}

/** Re-renders while an own recent message can still be edited or unsent, so the limits expire on time. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function updateLocal(peerId: string, messageId: string, change: (message: ChatMsg) => ChatMsg) {
  const state = useVelio.getState();
  const thread = state.chats[peerId] ?? [];
  useVelio.setState({ chats: { ...state.chats, [peerId]: thread.map((message) => (message.id === messageId ? change(message) : message)) } });
}

async function saveEdit(peerId: string, message: ChatMsg, text: string) {
  const body = text.trim().slice(0, 4000);
  if (!body) return;
  if (isCloudActive()) {
    const { editPeerMessage } = await import("@/lib/firebase/cloud");
    await editPeerMessage(peerId, message.id, body);
    return;
  }
  updateLocal(peerId, message.id, (item) => ({
    ...item,
    text: body,
    edited: true,
    editCount: (item.editCount ?? 0) + 1,
    history: [...(item.history ?? []), item.text ?? ""],
  }));
}

async function unsend(peerId: string, message: ChatMsg) {
  if (isCloudActive()) {
    const { unsendPeerMessage } = await import("@/lib/firebase/cloud");
    await unsendPeerMessage(peerId, message.id);
    return;
  }
  updateLocal(peerId, message.id, (item) => ({ ...item, text: undefined, history: undefined, unsent: true }));
}

async function errorText(error: unknown) {
  const { cloudErrorSv } = await import("@/lib/firebase/cloud");
  const message = error instanceof Error ? error.message : "";
  if (/permission|insufficient/i.test(message) || (error as { code?: string })?.code === "permission-denied") {
    return "Det går inte längre att ändra det här meddelandet.";
  }
  return cloudErrorSv(error);
}

/**
 * A plain text chat bubble with iMessage-style actions.
 * Long-press (or right-click) on your own message: Redigera, Ångra skicka, Kopiera, Radera.
 * Others' messages: Kopiera. Shows "Redigerat" (tap to see earlier versions) and the unsent notice.
 */
export function TextBubble({
  peerId,
  peerName,
  message,
  meta,
}: {
  peerId: string;
  peerName?: string;
  message: ChatMsg;
  meta?: string;
}) {
  const mine = message.from === "me";
  const showToast = useVelio((state) => state.showToast);
  const recent = mine && typeof message.sentAt === "number" && Date.now() - message.sentAt <= 15 * 60 * 1000 + 10000;
  const now = useNow(recent);
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const pressTimer = useRef<number | null>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const pressed = useRef(false);

  const clearPress = () => {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
    pressStart.current = null;
  };

  if (message.unsent) {
    return (
      <p className={cn("px-1 text-[0.8125rem] italic text-[#8A8F98]", mine ? "text-right" : "text-left")}>
        {unsentNotice(mine, peerName)}
      </p>
    );
  }

  const editable = canEditMessage(message, now);
  const unsendable = canUnsendMessage(message, now);

  const openMenu = () => {
    pressed.current = true;
    setMenu(true);
    try {
      navigator.vibrate?.(10);
    } catch {
      /* no haptics */
    }
  };

  const copy = async () => {
    setMenu(false);
    try {
      await navigator.clipboard.writeText(message.text ?? "");
      showToast("Kopierat");
    } catch {
      showToast("Kunde inte kopiera");
    }
  };

  const doUnsend = async () => {
    setMenu(false);
    if (!canUnsendMessage(message)) {
      showToast("Det går bara att ångra inom 2 minuter.");
      return;
    }
    try {
      await unsend(peerId, message);
    } catch (error) {
      showToast(await errorText(error));
    }
  };

  const commitEdit = async () => {
    const body = draft.trim();
    if (!body || body === (message.text ?? "")) {
      setEditing(false);
      return;
    }
    if (!canEditMessage(message)) {
      showToast("Det går bara att redigera inom 15 minuter.");
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await saveEdit(peerId, message, body);
      setEditing(false);
    } catch (error) {
      showToast(await errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const item = "flex w-full items-center justify-between gap-6 px-4 py-3 text-left text-[1rem] text-[#0B0B0C] active:bg-[#F3F4F6] hover:bg-[#F3F4F6]";

  let bubble: ReactNode;
  if (editing) {
    bubble = (
      <div className="w-[85%] rounded-2xl border border-[#0B0B0C] bg-white p-2.5 shadow-sm">
        <textarea
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={Math.min(6, Math.max(2, draft.split("\n").length + 1))}
          maxLength={4000}
          aria-label="Redigera meddelande"
          className="w-full resize-none rounded-xl bg-[#F3F4F6] px-3 py-2 text-[1rem] text-[#0B0B0C] outline-none"
        />
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" onClick={() => setEditing(false)} className="h-9 rounded-full px-4 text-[0.9375rem] font-semibold text-[#0B0B0C]">
            Avbryt
          </button>
          <button
            type="button"
            disabled={busy || !draft.trim()}
            onClick={() => void commitEdit()}
            className="h-9 rounded-full bg-[#0B0B0C] px-4 text-[0.9375rem] font-semibold text-white disabled:opacity-40"
          >
            Spara
          </button>
        </div>
      </div>
    );
  } else {
    bubble = (
      <div
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button !== 0) return;
          pressed.current = false;
          pressStart.current = { x: event.clientX, y: event.clientY };
          pressTimer.current = window.setTimeout(openMenu, 450);
        }}
        onPointerMove={(event) => {
          const start = pressStart.current;
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) clearPress();
        }}
        onPointerUp={clearPress}
        onPointerCancel={clearPress}
        onPointerLeave={clearPress}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu();
        }}
        className={cn(
          "max-w-[80%] select-none rounded-2xl px-3.5 py-2.5 text-[1rem] leading-snug [-webkit-touch-callout:none]",
          mine ? "rounded-br-sm bg-[#111111] text-white" : "rounded-bl-sm bg-[#F3F4F6] text-[#0B0B0C]",
        )}
      >
        <p className="whitespace-pre-line [overflow-wrap:anywhere]">{message.text}</p>
        {meta ? <p className={cn("mt-0.5 text-right text-[0.8125rem]", mine ? "text-white/65" : "text-[#6B7280]")}>{meta}</p> : null}
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
      <div className={cn("flex w-full", mine ? "justify-end" : "justify-start")}>{bubble}</div>
      {message.edited && !editing ? (
        <button
          type="button"
          onClick={() => setShowHistory((value) => !value)}
          className="mt-0.5 px-1 text-[0.75rem] text-[#8A8F98]"
          aria-expanded={showHistory}
        >
          Redigerat
        </button>
      ) : null}
      {message.edited && showHistory && (message.history?.length ?? 0) > 0 ? (
        <div className={cn("mt-1 max-w-[80%] space-y-1", mine ? "text-right" : "text-left")}>
          <p className="px-1 text-[0.75rem] text-[#8A8F98]">Tidigare versioner</p>
          {message.history!.map((version, index) => (
            <p key={index} className="inline-block rounded-2xl bg-[#F3F4F6] px-3 py-1.5 text-[0.875rem] text-[#5B6168] [overflow-wrap:anywhere]">
              {version}
            </p>
          ))}
        </div>
      ) : null}
      {menu ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/25 px-8" onClick={() => setMenu(false)} role="presentation">
          <div
            role="menu"
            aria-label="Meddelande"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-[260px] overflow-hidden rounded-[1.1rem] bg-white/95 shadow-[0_12px_40px_rgba(0,0,0,0.18)] backdrop-blur"
          >
            <p className="line-clamp-2 border-b border-[#ECEEF1] px-4 py-2.5 text-[0.8125rem] text-[#6B7280]">{message.text}</p>
            {editable ? (
              <button
                type="button"
                role="menuitem"
                className={item}
                onClick={() => {
                  setMenu(false);
                  setDraft(message.text ?? "");
                  setEditing(true);
                }}
              >
                Redigera <Pencil className="size-[1.1rem]" />
              </button>
            ) : null}
            {unsendable ? (
              <button type="button" role="menuitem" className={cn(item, "border-t border-[#ECEEF1]")} onClick={() => void doUnsend()}>
                Ångra skicka <Undo2 className="size-[1.1rem]" />
              </button>
            ) : null}
            <button type="button" role="menuitem" className={cn(item, "border-t border-[#ECEEF1]")} onClick={() => void copy()}>
              Kopiera <Copy className="size-[1.1rem]" />
            </button>
            {mine ? (
              <button
                type="button"
                role="menuitem"
                className={cn(item, "border-t border-[#ECEEF1] text-[#D70015]")}
                onClick={() => {
                  setMenu(false);
                  hideMessageForMe(peerId, message.id);
                }}
              >
                Radera <Trash2 className="size-[1.1rem]" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
