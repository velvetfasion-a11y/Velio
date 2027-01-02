import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";

/**
 * Real push notifications (iOS app). The app asks for permission after sign-in, registers its APNs device
 * token with velio-api, and tells velio-api after it wrote something the other person should hear about.
 * velio-api checks the write in Firestore itself and pushes to the other party's devices (stripe-api/lib/push.js).
 */

export type PushEvent =
  | { kind: "message"; chatId: string; messageId: string }
  | { kind: "offer"; offerId: string }
  | { kind: "job"; jobId: string };

export type PushTap = { kind?: string; peer?: string; chatId?: string; jobId?: string; route?: string };

type Listener = { remove: () => Promise<void> | void };
type NativePush = {
  register: () => Promise<{ granted?: boolean; token?: string; env?: string }>;
  getPendingTap: () => Promise<{ data?: PushTap }>;
  addListener: (event: "tap", callback: (data: PushTap) => void) => Promise<Listener> | Listener;
};

async function post(path: string, body: Record<string, unknown>) {
  const base = paymentsApiBase();
  if (!base) return false;
  const token = await firebaseAuth().currentUser?.getIdToken().catch(() => undefined);
  if (!token) return false;
  const response = await fetch(base + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => null);
  return Boolean(response?.ok);
}

/** Fire and forget: a push problem must never block or fail the message itself. */
export function notifyPush(event: PushEvent) {
  if (typeof window === "undefined") return;
  void post("/api/support/push/notify", event).catch(() => undefined);
}

function nativePush(): NativePush | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  const plugin = cap?.Plugins?.VelioPush as NativePush | undefined;
  return plugin && typeof plugin.register === "function" ? plugin : null;
}

let deviceToken = "";
let tapListener: Listener | null = null;
let openHandler: ((data: PushTap) => void) | null = null;
let activeUid = "";

/** After sign-in in the iOS app: permission prompt (first time only), device registration, notification taps. */
export async function startNativePush(uid: string, onOpen: (data: PushTap) => void) {
  const plugin = nativePush();
  if (!plugin || !uid) return;
  activeUid = uid;
  openHandler = onOpen;
  try {
    if (!tapListener) {
      tapListener = await plugin.addListener("tap", (data) => {
        if (activeUid) openHandler?.(data || {});
      });
    }
    const pending = await plugin.getPendingTap().catch(() => null);
    if (pending?.data && (pending.data.peer || pending.data.jobId || pending.data.route)) onOpen(pending.data);
    const result = await plugin.register();
    if (!result?.token || activeUid !== uid) return;
    deviceToken = result.token;
    await post("/api/support/push/register", { token: result.token, env: result.env === "sandbox" ? "sandbox" : "production" });
  } catch (error) {
    console.warn("VELIO: push registration skipped", error);
  }
}

/** Before sign-out: this phone stops getting the account's notifications. */
export async function stopNativePush() {
  activeUid = "";
  const token = deviceToken;
  deviceToken = "";
  if (!token) return;
  await post("/api/support/push/unregister", { token }).catch(() => undefined);
}
