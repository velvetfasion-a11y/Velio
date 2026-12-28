/**
 * Pure layout math for the iOS keyboard-aware chat thread.
 *
 * When the iOS keyboard opens, WKWebView shrinks and/or pans the visual viewport
 * and often scrolls the document so the focused input is visible. The chat shell
 * is then pinned to the visual viewport: top = visualViewport.offsetTop,
 * height = visualViewport.height, so the header stays under the status bar and
 * the composer sits right on top of the keyboard.
 */

export type ChatKeyboardViewportInput = {
  /** window.innerHeight (layout viewport). */
  innerHeight: number;
  /** visualViewport.height, or null when the API is missing. */
  visualHeight: number | null | undefined;
  /** visualViewport.offsetTop, or null when the API is missing. */
  visualOffsetTop: number | null | undefined;
  /** True while the chat composer input has focus. */
  composerFocused: boolean;
};

export type ChatKeyboardViewportLayout = {
  keyboardOpen: boolean;
  /** Pinned shell top in CSS px (visual viewport offset). 0 when closed. */
  top: number;
  /** Pinned shell height in CSS px. null when closed (use the CSS fallback). */
  height: number | null;
  /** True when the shell must be pinned with position: fixed. */
  pinned: boolean;
};

/** Height loss (px) that always means the keyboard is open. */
export const KEYBOARD_OPEN_THRESHOLD = 120;
/** Smaller height loss that counts as the keyboard only while the composer is focused. */
export const KEYBOARD_FOCUSED_THRESHOLD = 60;

const CLOSED: ChatKeyboardViewportLayout = { keyboardOpen: false, top: 0, height: null, pinned: false };

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function chatKeyboardViewportLayout(input: ChatKeyboardViewportInput): ChatKeyboardViewportLayout {
  const inner = finite(input.innerHeight) ?? 0;
  const visual = finite(input.visualHeight);
  if (inner <= 0 || visual == null || visual <= 0) return CLOSED;

  const lost = inner - visual;
  const keyboardOpen =
    lost > KEYBOARD_OPEN_THRESHOLD || (input.composerFocused && lost > KEYBOARD_FOCUSED_THRESHOLD);
  if (!keyboardOpen) return CLOSED;

  const offset = Math.max(0, finite(input.visualOffsetTop) ?? 0);
  return {
    keyboardOpen: true,
    top: Math.round(offset * 100) / 100,
    height: Math.round(visual * 100) / 100,
    pinned: true,
  };
}

/** True when the document itself has been scrolled (iOS reveal-the-input jump). */
export function shouldResetDocumentScroll(scrollX: number, scrollY: number): boolean {
  return (finite(scrollX) ?? 0) !== 0 || (finite(scrollY) ?? 0) !== 0;
}
