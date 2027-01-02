import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { safeError } from "@/lib/velio/safe-error";

export const GULDRAM_PRODUCT_ID = "nu.velio.app.guldram.weekly";
export const APPLE_MANAGE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";

// Must match stripe-api/lib/apple-iap.js byte-for-byte.
const VELIO_APP_ACCOUNT_NAMESPACE = "7b9a4f10-3e5c-4b2a-9c6e-1f8d2a4b6c8e";

export type StoreKitProduct = {
  available: boolean;
  id?: string;
  displayName?: string;
  description?: string;
  displayPrice?: string;
  price?: number;
  currency?: string;
};

type StoreKitPurchaseResult = {
  status: "purchased" | "cancelled" | "pending";
  signedTransactionInfo?: string;
  transactionId?: string;
  originalTransactionId?: string;
  productId?: string;
};

type StoreKitRestoreResult = {
  transactions: Array<{
    signedTransactionInfo: string;
    transactionId?: string;
    originalTransactionId?: string;
    productId?: string;
  }>;
};

type VelioStoreKitPlugin = {
  getProduct(options: { productId: string }): Promise<StoreKitProduct>;
  purchase(options: { productId: string; appAccountToken?: string }): Promise<StoreKitPurchaseResult>;
  restore(options: { productId: string }): Promise<StoreKitRestoreResult>;
  manageSubscriptions(): Promise<{ ok: boolean }>;
};

export type VerifiedGoldResult = {
  ok: boolean;
  isGoldActive: boolean;
  goldExpiresAt: number | null;
  goldUntil: number | null;
  productId: string;
  transactionId?: string;
  originalTransactionId?: string;
  environment?: string;
};

function getStoreKitPlugin(): VelioStoreKitPlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> };
  }).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  const plugin = cap.Plugins?.VelioStoreKit as VelioStoreKitPlugin | undefined;
  return plugin && typeof plugin.purchase === "function" ? plugin : null;
}

export function isNativeIosIapAvailable(): boolean {
  return Boolean(getStoreKitPlugin());
}

// Pure-JS SHA-1 for synchronous RFC 4122 UUIDv5 (matches Node crypto createHash("sha1")).
function sha1Bytes(input: Uint8Array): Uint8Array {
  const ml = input.length * 8;
  const withOne = input.length + 1;
  const padLen = (64 - ((withOne + 8) % 64)) % 64;
  const total = withOne + padLen + 8;
  const buf = new Uint8Array(total);
  buf.set(input);
  buf[input.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, Math.floor(ml / 0x100000000), false);
  view.setUint32(total - 4, ml >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);
  const rotl = (x: number, n: number) => ((x << n) | (x >>> (32 - n))) >>> 0;

  for (let offset = 0; offset < total; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f = 0;
      let k = 0;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return out;
}

export function appAccountTokenForUid(uid: string): string {
  const clean = String(uid || "").trim();
  if (!clean) return "";
  const nsHex = VELIO_APP_ACCOUNT_NAMESPACE.replace(/-/g, "");
  const nsBytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) nsBytes[i] = parseInt(nsHex.slice(i * 2, i * 2 + 2), 16);
  const nameBytes = new TextEncoder().encode("velio:uid:" + clean);
  const combined = new Uint8Array(nsBytes.length + nameBytes.length);
  combined.set(nsBytes, 0);
  combined.set(nameBytes, nsBytes.length);
  const hash = sha1Bytes(combined);
  const bytes = hash.slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function verifyTransactionOnServer(signedTransactionInfo: string, restored = false): Promise<VerifiedGoldResult> {
  const base = paymentsApiBase();
  if (!base) throw new Error("Betaltjänsten är inte kopplad ännu.");
  const token = await firebaseAuth().currentUser?.getIdToken();
  if (!token) throw new Error("Logga in igen för att slutföra köpet.");
  const res = await fetch(`${base}/api/iap/verify`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ signedTransactionInfo, restored }),
  });
  const data = (await res.json().catch(() => ({}))) as VerifiedGoldResult & { error?: string };
  if (!res.ok) {
    throw new Error(safeError(data.error, "Kunde inte verifiera köpet just nu."));
  }
  return data;
}

export async function getGuldramProduct(): Promise<StoreKitProduct> {
  const plugin = getStoreKitPlugin();
  if (!plugin) return { available: false };
  try {
    return await plugin.getProduct({ productId: GULDRAM_PRODUCT_ID });
  } catch {
    return { available: false };
  }
}

export async function purchaseGuldram(uid: string): Promise<
  | { outcome: "purchased"; result: VerifiedGoldResult }
  | { outcome: "cancelled" }
  | { outcome: "pending" }
> {
  const plugin = getStoreKitPlugin();
  if (!plugin) throw new Error("Guldram köps i VELIO-appen på iPhone.");
  const appAccountToken = appAccountTokenForUid(uid);
  const res = await plugin.purchase({ productId: GULDRAM_PRODUCT_ID, appAccountToken });
  if (res.status === "cancelled") return { outcome: "cancelled" };
  if (res.status === "pending") return { outcome: "pending" };
  if (!res.signedTransactionInfo) {
    throw new Error("Apple skickade inget transaktionskvitto. Prova Återställ köp.");
  }
  const verified = await verifyTransactionOnServer(res.signedTransactionInfo, false);
  return { outcome: "purchased", result: verified };
}

export async function restoreGuldramPurchases(): Promise<{
  found: boolean;
  result?: VerifiedGoldResult;
}> {
  const plugin = getStoreKitPlugin();
  if (!plugin) throw new Error("Återställ köp fungerar i VELIO-appen på iPhone.");
  const res = await plugin.restore({ productId: GULDRAM_PRODUCT_ID });
  const txs = Array.isArray(res?.transactions) ? res.transactions : [];
  if (!txs.length) return { found: false };
  let best: VerifiedGoldResult | undefined;
  for (const tx of txs) {
    if (!tx.signedTransactionInfo) continue;
    const verified = await verifyTransactionOnServer(tx.signedTransactionInfo, true);
    if (!best || (verified.goldExpiresAt || 0) > (best.goldExpiresAt || 0)) {
      best = verified;
    }
  }
  return { found: Boolean(best), result: best };
}

export async function manageGuldramSubscription(): Promise<void> {
  const plugin = getStoreKitPlugin();
  if (plugin) {
    try {
      await plugin.manageSubscriptions();
      return;
    } catch {
      // Fall back to Apple's subscription management URL
    }
  }
  if (typeof window !== "undefined") {
    window.open(APPLE_MANAGE_SUBSCRIPTIONS_URL, "_blank", "noopener,noreferrer");
  }
}
