import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { safeError } from "@/lib/velio/safe-error";
import type { HelperAge, YouthApprovalStatus } from "@/lib/velio/youth";

export type YouthStatus = {
  age: HelperAge;
  dobKnown: boolean;
  dobSource: "" | "id_check" | "self_declared";
  approval: { status: YouthApprovalStatus; method: string; guardianName: string; guardianEmail: string; requestedAt: string | null; answeredAt: string | null };
  emailConfigured: boolean;
  payoutsEnabled?: boolean;
};

export type GuardianRequestResult = {
  ok: boolean;
  emailed: boolean;
  link: string;
  shareText: string;
  guardianPhone: string;
};

export type GuardianView = {
  status: "pending" | "approved" | "declined" | "revoked" | "expired" | "replaced";
  teenFirstName: string;
  teenAge: number | null;
  guardianName: string;
  allowed: string[];
  blocked: string[];
  limits: string[];
  risks: string[];
};

async function call<T>(path: string, body: Record<string, unknown>, auth: "required" | "optional") {
  const base = paymentsApiBase();
  if (!base) throw new Error("Tjänsten är inte kopplad ännu. Försök igen senare.");
  let token = "";
  try {
    token = (await firebaseAuth().currentUser?.getIdToken()) || "";
  } catch {
    token = "";
  }
  if (auth === "required" && !token) throw new Error("Logga in igen");
  const response = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!response.ok) {
    const error = new Error(safeError(data.error, "Något gick fel. Försök igen om en stund.")) as Error & { code?: string };
    error.code = data.code;
    throw error;
  }
  return data;
}

export const youthStatus = () => call<YouthStatus>("/api/support/youth/status", {}, "required");
export const declareYouthDob = (dob: string) => call<YouthStatus>("/api/support/youth/dob", { dob }, "required");
export const requestGuardianConsent = (input: { name: string; email: string; phone: string }) =>
  call<GuardianRequestResult>("/api/support/youth/request", input, "required");
export const viewGuardianConsent = (token: string) => call<GuardianView>("/api/support/guardian/view", { token }, "optional");
export const answerGuardianConsent = (input: { token: string; decision: "approve" | "decline" | "revoke"; guardianName?: string; confirm?: boolean }) =>
  call<GuardianView>("/api/support/guardian/answer", input, "optional");

/** sms: link that opens Messages with the guardian's number and the text filled in (iOS uses "&body=", others "?body="). */
export function smsLink(phone: string, text: string) {
  const ios = typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
  return "sms:" + encodeURIComponent(phone) + (ios ? "&" : "?") + "body=" + encodeURIComponent(text);
}
