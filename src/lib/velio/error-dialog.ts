/**
 * Friendly error popup for unexpected failures (VE-20).
 *
 * When something breaks that the user cannot fix, the app shows one calm popup:
 * "Hoppsan, något gick fel" / "Vi har fått en notis om felet …" with "Försök igen" and "Stäng",
 * instead of a raw or technical message. Messages the user can act on (wrong password, missing field,
 * card declined, BankID cancelled, no internet) stay as clear inline Swedish text.
 *
 * Unexpected errors are reported to velio-api (POST /api/client-error) so "we have been notified" is true.
 * Reports carry no personal data beyond the signed-in uid.
 */

export const ERROR_TITLE = "Hoppsan, något gick fel";
export const ERROR_BODY = "Vi har fått en notis om felet och tittar på det. Försök igen om en liten stund.";
export const OFFLINE_TITLE = "Ingen internetanslutning";
export const OFFLINE_BODY = "Kontrollera din uppkoppling och försök igen.";
export const CRASH_BODY = "Vi har fått en notis om felet. Ladda om sidan så brukar det fungera igen.";

export type ErrorDialogState = {
  open: boolean;
  /** Changes every time a popup opens, so the dialog can re-run focus handling. */
  seq: number;
  title: string;
  body: string;
  primaryLabel: string;
  retry: (() => unknown) | null;
  /** Full-screen crash (React error boundary): cannot be dismissed, only reloaded. */
  crash: boolean;
};

export type ShowErrorOptions = {
  retry?: (() => unknown) | null;
  /** Short label for where the error happened, stored with the report (e.g. "toast", "crash"). */
  source?: string;
  title?: string;
  body?: string;
  primaryLabel?: string;
  crash?: boolean;
  /** Skip reporting (already reported elsewhere). */
  silent?: boolean;
};

const CLOSED: ErrorDialogState = {
  open: false,
  seq: 0,
  title: ERROR_TITLE,
  body: ERROR_BODY,
  primaryLabel: "Försök igen",
  retry: null,
  crash: false,
};

let state: ErrorDialogState = CLOSED;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeErrorDialog(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getErrorDialogState() {
  return state;
}

export function getServerErrorDialogState() {
  return CLOSED;
}

export function closeErrorDialog() {
  if (!state.open || state.crash) return;
  state = { ...state, open: false, retry: null };
  emit();
}

function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * Shows the popup. Several failures at once (e.g. a polling loop) show only one popup:
 * while it is open, later calls are reported but do not open another dialog.
 */
export function showError(error?: unknown, options: ShowErrorOptions = {}) {
  if (!options.silent) reportError(error, options.source || "showError");
  if (state.open) return;
  const offline = !options.crash && isOffline();
  state = {
    open: true,
    seq: state.seq + 1,
    title: options.title || (offline ? OFFLINE_TITLE : ERROR_TITLE),
    body: options.body || (offline ? OFFLINE_BODY : ERROR_BODY),
    primaryLabel: options.primaryLabel || (options.crash ? "Ladda om" : "Försök igen"),
    retry: options.retry ?? null,
    crash: options.crash === true,
  };
  emit();
}

/** Unexpected failures that the user cannot fix: these become the popup. */
const UNEXPECTED = [
  /kunde inte/i,
  /gick inte/i,
  /misslyckades/i,
  /något gick fel/i,
  /ingen kontakt/i,
  /inte tillgänglig/i,
  /svarar inte/i,
  /något har ändrats/i,
  /failed to fetch|networkerror|load failed|unexpected token|internal|permission|firebase|stripe|auth\//i,
];

/** Clear, user-actionable messages that stay where they are. */
const ACTIONABLE = [
  /logga in/i,
  /utloggad/i,
  /id-kontroll/i,
  /internet|uppkoppling/i,
  /kommer snart/i,
  /inte längre|redan tagit|redan tagits|tagits av någon annan/i,
  /avbröts|avbruten/i,
  /kort|cvc|cvc-kod|giltighet|utgånget|3d secure|bank/i,
  /lösenord|e-post/i,
  /^(skriv|välj|ange|lägg|fyll)\b/i,
];

export function isActionableMessage(message: string) {
  return ACTIONABLE.some((pattern) => pattern.test((message || "").trim()));
}

export function isUnexpectedFailure(message: string) {
  const text = (message || "").trim();
  if (!text) return false;
  if (isActionableMessage(text)) return false;
  return UNEXPECTED.some((pattern) => pattern.test(text));
}

/** Technical text that must never be shown to a user, even inline. */
export function isTechnicalText(message: string) {
  const text = (message || "").trim();
  if (!text) return false;
  if (/[åäöÅÄÖ]/.test(text) && !/firebase|auth\//i.test(text)) return false;
  return /failed to fetch|networkerror|load failed|unexpected token|firebase|auth\/|permission-denied|internal|exception|undefined|\bnull\b|typeerror|syntaxerror|https?:\/\/|\b(req|acct|pi|cus)_[A-Za-z0-9]+|\b(the|your|cannot|unable|invalid|error|failed)\b/i.test(
    text,
  );
}

/**
 * For a catch block that shows an inline error. Returns the text to show inline, or "" when the failure is
 * unexpected: then the friendly popup is shown (and the error reported) instead.
 */
export function friendlyFailure(
  reason: unknown,
  fallback: string,
  options: { retry?: (() => unknown) | null; source?: string } = {},
) {
  const raw = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "";
  const candidate = raw && !isTechnicalText(raw) ? raw : fallback;
  // A clear message the user can act on (wrong password, missing field, card problem) stays inline,
  // even though the underlying provider error text is technical English.
  if (candidate !== fallback && isActionableMessage(candidate)) return candidate;
  if (isActionableMessage(fallback) && !isTechnicalText(fallback) && !isOffline()) return fallback;
  if (isOffline() || isUnexpectedFailure(candidate) || isTechnicalText(raw)) {
    showError(reason ?? candidate, { retry: options.retry ?? null, source: options.source || "inline" });
    return "";
  }
  return candidate;
}

/** Toast texts that describe an unexpected failure open the popup instead of the small toast. */
export function routeToast(message: string) {
  if (!isUnexpectedFailure(message)) return false;
  showError(new Error(message), { source: "toast" });
  return true;
}

// ---------------------------------------------------------------- reporting

const REPORT_PATH = "/api/client-error";
const MAX_REPORTS_PER_PAGE = 8;
const recent = new Map<string, number>();
let sent = 0;

function apiBase() {
  return ((process.env.NEXT_PUBLIC_VELIO_API_BASE || "").trim() || "https://velio-api.vercel.app").replace(/\/$/, "");
}

/** Removes anything that looks like personal data before it leaves the device. */
export function scrub(value: string, max: number) {
  return String(value || "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[e-post]")
    .replace(/\b\d{6,8}[-+]?\d{4}\b/g, "[nummer]")
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[nummer]")
    .replace(/([?&](?:token|code|key|secret|password|oobCode|apiKey)=)[^&\s]+/gi, "$1[dold]")
    .slice(0, max);
}

function describe(error: unknown) {
  if (error instanceof Error) return { name: error.name, message: error.message, stack: error.stack || "", code: codeOf(error) };
  if (typeof error === "string") return { name: "", message: error, stack: "", code: "" };
  if (error && typeof error === "object") {
    const anyError = error as { message?: unknown; code?: unknown; stack?: unknown; name?: unknown };
    return {
      name: typeof anyError.name === "string" ? anyError.name : "",
      message: typeof anyError.message === "string" ? anyError.message : safeJson(error),
      stack: typeof anyError.stack === "string" ? anyError.stack : "",
      code: typeof anyError.code === "string" ? anyError.code : "",
    };
  }
  return { name: "", message: String(error ?? ""), stack: "", code: "" };
}

function codeOf(error: Error) {
  const code = (error as Error & { code?: unknown }).code;
  return typeof code === "string" ? code : "";
}

function safeJson(value: unknown) {
  try {
    return JSON.stringify(value).slice(0, 300);
  } catch {
    return "";
  }
}

async function currentUidToken() {
  try {
    // Only reads Firebase Auth if it is already running; never blocks reporting.
    const mod = await import("@/lib/firebase/client");
    const user = mod.firebaseAuth().currentUser;
    if (!user) return { uid: "", token: "" };
    return { uid: user.uid, token: await user.getIdToken().catch(() => "") };
  } catch {
    return { uid: "", token: "" };
  }
}

export function reportError(error: unknown, source = "unknown") {
  if (typeof window === "undefined") return;
  try {
    const info = describe(error);
    const key = `${source}|${info.message}`.slice(0, 300);
    const now = Date.now();
    const last = recent.get(key) || 0;
    if (now - last < 60_000) return; // same error within a minute: report once
    recent.set(key, now);
    if (sent >= MAX_REPORTS_PER_PAGE) return;
    sent += 1;
    const route = window.location.pathname + (window.location.search ? "?…" : "");
    const digest = (error as { digest?: unknown } | null)?.digest;
    void currentUidToken().then(({ uid, token }) => {
      const body = JSON.stringify({
        message: scrub(info.message, 500),
        name: scrub(info.name, 80),
        code: scrub(info.code, 80),
        stack: scrub(info.stack, 3000),
        source: scrub(source, 60),
        digest: typeof digest === "string" ? scrub(digest, 80) : "",
        route: scrub(route, 200),
        userAgent: scrub(navigator.userAgent, 300),
        app: /capacitor/i.test(navigator.userAgent) || window.location.protocol === "capacitor:" || (window as Window & { Capacitor?: unknown }).Capacitor ? "ios" : "web",
        online: navigator.onLine !== false,
        uid,
      });
      const headers: Record<string, string> = { "Content-Type": "text/plain" };
      if (token) headers.Authorization = `Bearer ${token}`;
      // text/plain keeps it a "simple" CORS request; keepalive lets it finish during unload.
      return fetch(`${apiBase()}${REPORT_PATH}`, { method: "POST", headers, body, keepalive: true, credentials: "omit" }).catch(
        () => undefined,
      );
    });
  } catch {
    // Reporting must never cause another error.
  }
}

// ---------------------------------------------------------------- chunk load after a new publish

const CHUNK_KEY = "velio-chunk-reload";

export function isChunkLoadError(error: unknown) {
  const info = describe(error);
  return (
    info.name === "ChunkLoadError" ||
    /Loading chunk [\w-]+ failed|Loading CSS chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i.test(
      info.message,
    )
  );
}

/** After a new publish, an open app can ask for an old chunk that no longer exists. Reload once to get the new one. */
export function reloadOnceForChunkError(error: unknown) {
  if (!isChunkLoadError(error) || typeof window === "undefined") return false;
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_KEY) || "0");
    if (Date.now() - last < 30_000) return false; // already reloaded: show the popup instead of looping
    window.sessionStorage.setItem(CHUNK_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

// ---------------------------------------------------------------- global handlers

let installed = false;

function isIgnorable(error: unknown) {
  const info = describe(error);
  const text = `${info.name} ${info.message}`;
  // Benign browser noise and cancelled requests are not app failures.
  return /ResizeObserver loop|AbortError|aborted|^\s*Script error\.?\s*$/i.test(text);
}

export function installGlobalErrorHandlers() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener(
    "error",
    (event) => {
      // Resource load errors (img, css) fire on the element and carry no message.
      if (!event.error && !event.message) return;
      const error = event.error ?? event.message;
      if (reloadOnceForChunkError(error)) return;
      if (isIgnorable(error)) return;
      reportError(error, "window.onerror");
    },
    true,
  );
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    if (reloadOnceForChunkError(reason)) {
      event.preventDefault();
      return;
    }
    if (isIgnorable(reason)) return;
    reportError(reason, "unhandledrejection");
    // A screen chunk that still fails after the automatic reload leaves a blank area: tell the user kindly.
    if (isChunkLoadError(reason)) showError(reason, { source: "chunk", silent: true });
  });
  // A <script> chunk that 404s after a new publish: caught in the capture phase.
  window.addEventListener(
    "error",
    (event) => {
      const target = event.target as HTMLScriptElement | null;
      if (!target || target === (window as unknown) || !(target instanceof HTMLScriptElement)) return;
      if (!/_next\/static\//.test(target.src || "")) return;
      reloadOnceForChunkError(Object.assign(new Error(`Loading chunk failed: ${target.src}`), { name: "ChunkLoadError" }));
    },
    true,
  );
}
