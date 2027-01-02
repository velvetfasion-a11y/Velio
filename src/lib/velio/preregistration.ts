import areasData from "@/components/website/areas.json";
import categoryData from "@/lib/velio/categories.json";

const areas = areasData as Record<string, (string | number)[]>;

/** Stored at users/{uid}.preregistration. The latest pre-registration replaces the previous one. */
export type Preregistration = {
  id: string;
  role: "customer" | "helper";
  services: string[];
  details: string;
  street: string;
  zip: string;
  city: string;
  area: string;
  budgetSek: number | null;
  updatedAt?: unknown;
};

export function parsePreregistration(value: unknown): Preregistration | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== "string" || !v.id) return null;
  if (v.role !== "customer" && v.role !== "helper") return null;
  if (typeof v.zip !== "string" || !/^\d{5}$/.test(v.zip)) return null;
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  return {
    id: v.id,
    role: v.role,
    services: Array.isArray(v.services) ? v.services.filter((x): x is string => typeof x === "string") : [],
    details: str(v.details),
    street: str(v.street),
    zip: v.zip,
    city: str(v.city),
    area: v.zip.slice(0, 3),
    budgetSek: typeof v.budgetSek === "number" ? v.budgetSek : null,
    updatedAt: v.updatedAt,
  };
}

export async function savePreregistration(f: {
  category: string; details: string; role: string; street: string; zip: string; city: string; budget: string;
}): Promise<void> {
  const [{ firebaseAuth, firebaseDb }, { doc, runTransaction, serverTimestamp }] = await Promise.all([
    import("@/lib/firebase/client"),
    import("firebase/firestore"),
  ]);
  const user = firebaseAuth().currentUser;
  if (!user) throw Object.assign(new Error("Logga in först."), { code: "signed-out" });
  const role = f.role === "help" ? "helper" : "customer";
  const budget = role === "customer" && f.budget !== "offer" ? Number(f.budget) : null;
  if (budget !== null && (!Number.isInteger(budget) || budget < 1 || budget > 9999999)) throw new Error("Kontrollera din budget.");
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);
  // A server transaction confirms the save and fails promptly when the person is offline.
  const db = firebaseDb();
  const ref = doc(db, "users", user.uid);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Ditt konto kunde inte hittas.");
    if (firebaseAuth().currentUser?.uid !== user.uid) throw Object.assign(new Error("Logga in först."), { code: "signed-out" });
    tx.update(ref, {
    preregistration: {
      id,
      role,
      services: f.category ? f.category.split("|") : [],
      details: f.details.trim(),
      street: f.street.trim().slice(0, 200),
      zip: f.zip,
      city: f.city.trim().slice(0, 120),
      area: f.zip.slice(0, 3),
      budgetSek: budget,
      updatedAt: serverTimestamp(),
    },
    updatedAt: serverTimestamp(),
    });
  });
  // The previous website saved the draft only in this browser. It is now on the account.
  try { localStorage.removeItem("velio-website-draft"); } catch { /* optional */ }
}

export function preregistrationLocation(p: Preregistration) {
  const a = areas[p.area];
  if (!a) return null;
  const town = String(a[0]).split(", ")[0];
  return { lat: Number(a[2]), lng: Number(a[1]), label: town, accuracy: null };
}

export function preregistrationServiceIds(p: Preregistration): string[] {
  return p.services
    .map((name) => categoryData.categories.find((c) => c.name === name)?.id)
    .filter((id): id is string => Boolean(id));
}

export function preregistrationAppliedKey(uid: string) {
  return "velio-preregistration-applied:" + uid;
}
