type Data = Record<string, unknown> | null | undefined;

export type ContactAuth = {
  email?: string | null;
  phoneNumber?: string | null;
  providerData?: ReadonlyArray<{ email?: string | null; phoneNumber?: string | null }> | null;
} | null;

const PHONE_KEYS = [
  "phone", "phoneE164", "phoneNumber", "phone_number", "phone_e164",
  "mobile", "mobilePhone", "mobileNumber", "telephone", "telefon",
  "contactPhone", "verifiedPhone", "verifiedPhoneNumber",
];
const EMAIL_KEYS = ["email", "emailLower", "contactEmail", "verifiedEmail", "emailAddress"];
const NESTED_KEYS = ["contact", "contactDetails", "verified", "verifiedData", "verifiedOutputs", "verified_outputs", "identity"];

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return String(value);
  return "";
}

function objects(data: Data): Record<string, unknown>[] {
  if (!data || typeof data !== "object") return [];
  const out: Record<string, unknown>[] = [data];
  for (const key of NESTED_KEYS) {
    const nested = data[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) out.push(nested as Record<string, unknown>);
  }
  return out;
}

function cleanEmail(value: unknown): string {
  if (typeof value !== "string") return "";
  const email = value.trim();
  return !email || /@(?:bankid\.|users\.)?velio\.local$/i.test(email) ? "" : email;
}

/** Resolve private contacts from the signed-in user's own data only. */
export function resolveProfileContacts(input: {
  users?: Data;
  profiles?: Data;
  businesses?: Data;
  auth?: ContactAuth;
  local?: Data;
  previousEmail?: string;
}) {
  const sources = [input.users, input.profiles, input.businesses].flatMap(objects);
  const providers = input.auth?.providerData ?? [];

  let phone = "";
  for (const source of sources) {
    for (const key of PHONE_KEYS) {
      phone = text(source[key]);
      if (phone) break;
    }
    if (phone) break;
  }
  if (!phone) phone = [input.auth?.phoneNumber, ...providers.map((p) => p.phoneNumber)].map(text).find(Boolean) ?? "";
  if (!phone) phone = text(input.local?.phone);

  let email = "";
  const candidates: unknown[] = [];
  for (const source of sources) for (const key of EMAIL_KEYS) candidates.push(source[key]);
  candidates.push(input.auth?.email, ...providers.map((p) => p.email), input.local?.email, input.previousEmail);
  email = candidates.map(cleanEmail).find(Boolean) ?? "";

  return { phone, email };
}
