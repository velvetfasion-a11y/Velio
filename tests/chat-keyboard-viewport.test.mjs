import test from "node:test";
import assert from "node:assert/strict";
const { chatKeyboardViewportLayout, shouldResetDocumentScroll, KEYBOARD_OPEN_THRESHOLD } = await import(
  "../src/lib/velio/chat-keyboard-viewport.ts"
);

const IPHONE = 932;

test("keyboard closed: shell keeps the CSS fallback (not pinned, full height)", () => {
  const layout = chatKeyboardViewportLayout({
    innerHeight: IPHONE,
    visualHeight: IPHONE,
    visualOffsetTop: 0,
    composerFocused: false,
  });
  assert.deepEqual(layout, { keyboardOpen: false, top: 0, height: null, pinned: false });
});

test("small visual viewport changes (URL bar, rounding) do not count as the keyboard", () => {
  const layout = chatKeyboardViewportLayout({
    innerHeight: IPHONE,
    visualHeight: IPHONE - 80,
    visualOffsetTop: 0,
    composerFocused: false,
  });
  assert.equal(layout.keyboardOpen, false);
  assert.equal(layout.pinned, false);
});

test("keyboard open: shell is pinned to the visual viewport height", () => {
  const layout = chatKeyboardViewportLayout({
    innerHeight: IPHONE,
    visualHeight: 508,
    visualOffsetTop: 0,
    composerFocused: true,
  });
  assert.equal(layout.keyboardOpen, true);
  assert.equal(layout.pinned, true);
  assert.equal(layout.top, 0);
  assert.equal(layout.height, 508);
});

test("keyboard open and iOS panned the visual viewport: top follows offsetTop", () => {
  const layout = chatKeyboardViewportLayout({
    innerHeight: IPHONE,
    visualHeight: 508,
    visualOffsetTop: 143.5,
    composerFocused: true,
  });
  assert.equal(layout.keyboardOpen, true);
  assert.equal(layout.top, 143.5);
  assert.equal(layout.height, 508);
});

test("native web view shrink: remembered closed height still detects the keyboard", () => {
  // innerHeight shrank together with the visual viewport (both 508); baseline 932 is passed as innerHeight.
  const layout = chatKeyboardViewportLayout({
    innerHeight: Math.max(508, IPHONE),
    visualHeight: 508,
    visualOffsetTop: 0,
    composerFocused: true,
  });
  assert.equal(layout.keyboardOpen, true);
  assert.equal(layout.height, 508);
});

test("focused composer with a moderate viewport reduction counts as the keyboard", () => {
  const reduced = IPHONE - (KEYBOARD_OPEN_THRESHOLD - 30);
  assert.equal(
    chatKeyboardViewportLayout({ innerHeight: IPHONE, visualHeight: reduced, visualOffsetTop: 0, composerFocused: true }).keyboardOpen,
    true,
  );
  assert.equal(
    chatKeyboardViewportLayout({ innerHeight: IPHONE, visualHeight: reduced, visualOffsetTop: 0, composerFocused: false }).keyboardOpen,
    false,
  );
});

test("blur / keyboard close restores the closed layout with no leftover offset", () => {
  const open = chatKeyboardViewportLayout({ innerHeight: IPHONE, visualHeight: 508, visualOffsetTop: 120, composerFocused: true });
  assert.equal(open.pinned, true);
  const closed = chatKeyboardViewportLayout({ innerHeight: IPHONE, visualHeight: IPHONE, visualOffsetTop: 0, composerFocused: false });
  assert.deepEqual(closed, { keyboardOpen: false, top: 0, height: null, pinned: false });
  // Still focused (hardware keyboard) but viewport back to full height: closed.
  const refocused = chatKeyboardViewportLayout({ innerHeight: IPHONE, visualHeight: IPHONE, visualOffsetTop: 40, composerFocused: true });
  assert.equal(refocused.pinned, false);
  assert.equal(refocused.top, 0);
});

test("missing visualViewport API falls back to the closed layout", () => {
  const layout = chatKeyboardViewportLayout({ innerHeight: IPHONE, visualHeight: null, visualOffsetTop: null, composerFocused: true });
  assert.equal(layout.pinned, false);
});

test("negative offsetTop is clamped to 0", () => {
  const layout = chatKeyboardViewportLayout({ innerHeight: IPHONE, visualHeight: 500, visualOffsetTop: -12, composerFocused: true });
  assert.equal(layout.top, 0);
});

test("document scroll reset only when the document actually scrolled", () => {
  assert.equal(shouldResetDocumentScroll(0, 0), false);
  assert.equal(shouldResetDocumentScroll(0, 140), true);
});
