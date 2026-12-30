import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { safeError } from "@/lib/velio/safe-error";

export type HelperCvStatus = {
  hasCv: boolean;
  fileName?: string;
  sizeBytes?: number;
  analysisStatus?: "ready" | "pending_ai_key" | string;
  skillsCount?: number;
};

async function postCv<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const base = paymentsApiBase();
  if (!base) throw new Error("Tjänsten är inte kopplad ännu.");
  const token = await firebaseAuth().currentUser?.getIdToken();
  if (!token) throw new Error("Logga in igen.");
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(safeError(data.error, "Kunde inte hantera CV-filen just nu."));
  }
  return data;
}

export function getHelperCvStatus() {
  return postCv<HelperCvStatus>("/api/support/cv/status", {});
}

export function uploadHelperCv(input: { fileName: string; pdfBase64: string; consent: boolean }) {
  return postCv<HelperCvStatus & { ok: boolean }>("/api/support/cv/upload", input);
}

export function deleteHelperCv() {
  return postCv<{ ok: boolean; hasCv: false }>("/api/support/cv/delete", {});
}
