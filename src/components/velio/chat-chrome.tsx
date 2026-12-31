"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { chatKeyboardViewportLayout, shouldResetDocumentScroll } from "@/lib/velio/chat-keyboard-viewport";
import { ArrowLeft, BadgeCheck, ChevronDown, Ellipsis, Phone, Plus, Send } from "lucide-react";
import { cn } from "@/lib/cn";
import { isGoldActive } from "@/lib/velio/activity";
import { HelperAvatar } from "@/components/velio/helper-avatar";
import { GoldBadge } from "@/components/velio/ui";
import type { AvatarProvider } from "@/lib/velio/helper-avatar-privacy";


export type ChatKeyboardShell = {
  ref: RefObject<HTMLDivElement | null>;
  keyboardOpen: boolean;
  style: CSSProperties | undefined;
};

/**
 * iMessage-style keyboard handling for a chat thread shell.
 * While the keyboard is open the shell is pinned (position: fixed) to the visual viewport,
 * so the header stays under the status bar and the composer sits flush above the keyboard.
 * The document scroll iOS performs to reveal the input is undone.
 */
export function useChatKeyboardViewport(): ChatKeyboardShell {
  const ref = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<{ open: boolean; style?: CSSProperties }>({ open: false });

  useEffect(() => {
    const shell = ref.current;
    if (!shell || typeof window === "undefined") return;
    const vv = window.visualViewport;
    let frame = 0;
    let wasOpen = false;
    // Full height while the keyboard is closed. If the native web view itself shrinks with the keyboard,
    // window.innerHeight shrinks too, so compare against this remembered height.
    let closedHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
    const timers: number[] = [];

    const composerFocused = () => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !shell.contains(active)) return false;
      return active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable;
    };

    const scrollToLatest = () => {
      const list = shell.querySelector<HTMLElement>("[data-chat-scroll]");
      if (!list) return;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      list.scrollTo({ top: list.scrollHeight, behavior: reduce ? "auto" : "smooth" });
    };

    const update = () => {
      frame = 0;
      const focused = composerFocused();
      if (!focused && !wasOpen) closedHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
      const measure = () =>
        chatKeyboardViewportLayout({
          innerHeight: Math.max(window.innerHeight, closedHeight),
          visualHeight: vv ? vv.height : null,
          visualOffsetTop: vv ? vv.offsetTop : null,
          composerFocused: focused,
        });
      let next = measure();
      if (next.keyboardOpen || focused) {
        if (shouldResetDocumentScroll(window.scrollX, window.scrollY)) {
          window.scrollTo(0, 0);
          // Re-read: after undoing the document jump the visual viewport offset is usually 0.
          next = measure();
        }
      }
      if (next.keyboardOpen && next.height != null) {
        // Keep the phone-frame width on wide screens (fixed is relative to the viewport).
        const parent = shell.parentElement;
        const rect = parent ? parent.getBoundingClientRect() : null;
        const style: CSSProperties = {
          position: "fixed",
          top: `${next.top}px`,
          height: `${next.height}px`,
          bottom: "auto",
          ...(rect && rect.width > 0 ? { left: `${rect.left}px`, width: `${rect.width}px`, right: "auto" } : { left: 0, right: 0 }),
        };
        setLayout((prev) =>
          prev.open && prev.style && prev.style.top === style.top && prev.style.height === style.height && prev.style.left === style.left && prev.style.width === style.width
            ? prev
            : { open: true, style },
        );
        if (!wasOpen) {
          wasOpen = true;
          scrollToLatest();
          timers.push(window.setTimeout(scrollToLatest, 260));
        }
      } else {
        if (wasOpen) {
          wasOpen = false;
          if (shouldResetDocumentScroll(window.scrollX, window.scrollY)) window.scrollTo(0, 0);
        }
        setLayout((prev) => (prev.open ? { open: false } : prev));
      }
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    const scheduleSoon = () => {
      schedule();
      // iOS finishes keyboard + reveal scrolling after focus events; re-check a few times.
      timers.push(window.setTimeout(schedule, 80), window.setTimeout(schedule, 320));
    };

    vv?.addEventListener("resize", schedule);
    vv?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { passive: true });
    shell.addEventListener("focusin", scheduleSoon);
    shell.addEventListener("focusout", scheduleSoon);
    update();

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      for (const t of timers) window.clearTimeout(t);
      vv?.removeEventListener("resize", schedule);
      vv?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule);
      shell.removeEventListener("focusin", scheduleSoon);
      shell.removeEventListener("focusout", scheduleSoon);
      if (shouldResetDocumentScroll(window.scrollX, window.scrollY)) window.scrollTo(0, 0);
    };
  }, []);

  return { ref, keyboardOpen: layout.open, style: layout.style };
}

/** One compact, person-first header for every chat thread (~56px). */
export function ChatHeader({
  name,
  subtitle,
  status,
  statusTone = "ok",
  photo,
  initials,
  provider,
  verified = false,
  online = false,
  onBack,
  onCall,
  onMore,
  onProfile,
}: {
  name: string;
  subtitle?: string;
  status?: string;
  statusTone?: "ok" | "muted";
  photo?: string | null;
  initials: string;
  /** When set, an individual helper's photo follows the until-contacted rule. */
  provider?: AvatarProvider;
  verified?: boolean;
  online?: boolean;
  onBack: () => void;
  onCall?: () => void;
  onMore?: () => void;
  onProfile?: () => void;
}) {
  const Person = onProfile ? "button" : "div";
  return (
    <header className="sticky top-0 z-10 flex shrink-0 items-center gap-1.5 border-b border-[#ECEEF1] bg-white px-2 py-2">
      <button type="button" aria-label="Tillbaka" onClick={onBack} className="grid size-10 shrink-0 place-items-center rounded-full active:bg-[#F3F4F6]">
        <ArrowLeft className="size-[22px] text-[#0B0B0C]" />
      </button>
      <Person
        {...(onProfile ? { type: "button" as const, onClick: onProfile } : {})}
        className={cn("flex min-w-0 flex-1 items-center gap-2.5 text-left", isGoldActive(provider) && "velio-guldram")}
      >
        <span className="relative shrink-0">
          {provider ? (
            <HelperAvatar
              provider={provider}
              photo={photo}
              className="size-10 rounded-full"
              imgClassName="size-10 rounded-full object-cover"
              fallback={<span className="grid size-10 place-items-center rounded-full bg-[#111111] text-[0.8125rem] font-semibold text-white">{initials}</span>}
            />
          ) : photo ? (
            <img src={photo} alt="" className="size-10 rounded-full object-cover" />
          ) : (
            <span className="grid size-10 place-items-center rounded-full bg-[#111111] text-[0.8125rem] font-semibold text-white">{initials}</span>
          )}
          {online ? <span className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-white bg-ok" /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1">
            <span className="truncate text-[1rem] leading-tight font-semibold text-[#0B0B0C]">{name}</span>
            {verified ? <BadgeCheck aria-label="Verifierad" className="velio-guldram-check size-4 shrink-0 fill-[#0052FF] text-white" /> : null}
            {isGoldActive(provider) ? <GoldBadge compact /> : null}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[0.8125rem] leading-tight text-[#5B6168]">
            {subtitle ? <span className="truncate">{subtitle}</span> : null}
            {subtitle && status ? <span aria-hidden="true">·</span> : null}
            {status ? <span className={cn("shrink-0", statusTone === "ok" ? "font-medium text-ok" : "text-[#5B6168]")}>{status}</span> : null}
          </span>
        </span>
      </Person>
      {onCall ? (
        <button type="button" aria-label="Ring" onClick={onCall} className="grid size-10 shrink-0 place-items-center rounded-full active:bg-[#F3F4F6]">
          <Phone className="size-[19px] text-[#0B0B0C]" />
        </button>
      ) : null}
      {onMore ? (
        <button type="button" aria-label="Mer" onClick={onMore} className="grid size-10 shrink-0 place-items-center rounded-full active:bg-[#F3F4F6]">
          <Ellipsis className="size-5 text-[#0B0B0C]" />
        </button>
      ) : null}
    </header>
  );
}

/** Ultra-slim pinned booking strip: one row collapsed, details + actions on tap. */
export function PinnedJobStrip({
  image,
  title,
  when,
  status,
  tone = "active",
  price,
  details,
  actions,
  defaultOpen = false,
}: {
  image?: string | null;
  title: string;
  when: string;
  status: string;
  tone?: "active" | "done" | "muted" | "waiting";
  price?: string;
  details?: ReactNode;
  actions?: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const expandable = Boolean(details || actions);
  return (
    <div className="shrink-0 border-b border-[#ECEEF1] bg-[#F8F9FA]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => expandable && setOpen((value) => !value)}
        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left"
      >
        {image ? <img src={image} alt="" className="size-7 shrink-0 rounded-lg object-cover" /> : null}
        <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-[#5B6168]">
          <span className="font-semibold text-[#0B0B0C]">{title}</span>
          <span aria-hidden="true"> · </span>
          {when}
        </span>
        {price ? <span className="shrink-0 text-[0.8125rem] font-semibold text-[#0B0B0C]">{price}</span> : null}
        <span
          className={cn(
            "shrink-0 rounded-full px-2 py-0.5 text-[0.8125rem] font-semibold",
            tone === "done" ? "bg-ok-soft text-ok" : tone === "muted" ? "bg-[#ECEEF1] text-[#4B5563]" : tone === "waiting" ? "bg-soft text-[#4B5563]" : "bg-[#111111] text-white",
          )}
        >
          {status}
        </span>
        {expandable ? <ChevronDown className={cn("size-4 shrink-0 text-[#5B6168] transition-transform duration-200", open && "rotate-180")} /> : null}
      </button>
      <div className={cn("grid transition-[grid-template-rows] duration-200 ease-out", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <div className="min-h-0 overflow-hidden">
          <div className="px-3.5 pb-2.5">
            {details ? <div className="space-y-0.5 text-[0.8125rem] text-[#5B6168]">{details}</div> : null}
            {actions ? <div className="mt-2 grid grid-cols-2 gap-2">{actions}</div> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export function StripAction({ children, onClick, primary = false }: { children: ReactNode; onClick: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center justify-center gap-1.5 rounded-xl py-2 text-[0.8125rem] font-semibold",
        primary ? "bg-[#111111] text-white" : "border border-[#ECEEF1] bg-white text-[#0B0B0C]",
      )}
    >
      {children}
    </button>
  );
}

/** High-contrast message bubble. */
export function Bubble({ mine, text, meta }: { mine: boolean; text: ReactNode; meta?: string }) {
  return (
    <div className={cn("flex", mine ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] rounded-2xl px-3.5 py-2.5 text-[1rem] leading-snug",
          mine ? "rounded-br-sm bg-[#111111] text-white" : "rounded-bl-sm bg-[#F3F4F6] text-[#0B0B0C]",
        )}
      >
        <p className="whitespace-pre-line [overflow-wrap:anywhere]">{text}</p>
        {meta ? <p className={cn("mt-0.5 text-right text-[0.8125rem]", mine ? "text-white/65" : "text-[#6B7280]")}>{meta}</p> : null}
      </div>
    </div>
  );
}

export function DayDivider({ label }: { label: string }) {
  return <p className="my-1.5 text-center text-[0.8125rem] font-medium text-[#5B6168]">{label}</p>;
}

/** Slim safety caption + crisp composer, safe-area aware. */
export function ChatComposer({
  draft,
  setDraft,
  onSend,
  onAttach,
  trailing,
}: {
  draft: string;
  setDraft: (value: string) => void;
  onSend: () => void;
  onAttach?: () => void;
  trailing?: ReactNode;
}) {
  return (
    <div className="shrink-0 border-t border-[#ECEEF1] bg-white">
      <p className="velio-chat-safety pt-1 text-center text-[0.8125rem] text-[#6B7280]">🛡️ Betala alltid i VELIO för fullt skydd</p>
      <form
        className="velio-chat-composer-form flex items-center gap-2 px-3 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        onSubmit={(event) => {
          event.preventDefault();
          onSend();
        }}
      >
        {onAttach ? (
          <button type="button" aria-label="Bifoga" onClick={onAttach} className="grid size-10 shrink-0 place-items-center rounded-full text-[#0B0B0C] active:bg-[#F3F4F6]">
            <Plus className="size-[22px]" />
          </button>
        ) : null}
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Skriv ett meddelande..."
          enterKeyHint="send"
          className="min-w-0 flex-1 rounded-full bg-[#F3F4F6] px-4 py-2.5 text-[max(16px,1.0625rem)] text-[#0B0B0C] outline-none placeholder:text-[#5B6168] focus:ring-2 focus:ring-[#111111]/10"
        />
        {trailing ?? (
          <button type="submit" aria-label="Skicka" disabled={!draft.trim()} className="grid size-10 shrink-0 place-items-center rounded-full bg-[#111111] text-white transition-opacity disabled:opacity-35">
            <Send className="size-[18px]" />
          </button>
        )}
      </form>
    </div>
  );
}

/* Local, device-only read markers for the inbox unread badge (no backend state). */
const READ_KEY = "velio:chat-read:";

export function markThreadRead(threadId: string, count: number) {
  if (typeof window === "undefined" || !threadId) return;
  try {
    window.localStorage.setItem(READ_KEY + threadId, String(count));
  } catch {
    /* storage unavailable */
  }
}

export function unreadCount(threadId: string, messages: { from: string }[]) {
  if (typeof window === "undefined") return 0;
  let seen = 0;
  try {
    const raw = window.localStorage.getItem(READ_KEY + threadId);
    if (raw == null) return 0;
    seen = Number(raw) || 0;
  } catch {
    return 0;
  }
  return messages.slice(seen).filter((message) => message.from === "them").length;
}
