import { paymentsApiBase } from "@/lib/stripe/config";

// Legal entity, support email and terms version live in legal-entity.ts (no imports, so server pages and node tests can load it).
// Re-exported here so company.ts is the one place to look.
export * from "./legal-entity";

/** Swedish bolagsformer. Enskild firma is a sole proprietorship; the rest are legal entities. */
export const COMPANY_FORMS = [
  { id: "aktiebolag", label: "Aktiebolag" },
  { id: "enskild_firma", label: "Enskild firma" },
  { id: "handelsbolag", label: "Handelsbolag" },
  { id: "kommanditbolag", label: "Kommanditbolag" },
  { id: "ekonomisk_forening", label: "Ekonomisk förening" },
] as const;

export type CompanyFormId = (typeof COMPANY_FORMS)[number]["id"];

export function isCompanyFormId(value: string): value is CompanyFormId {
  return COMPANY_FORMS.some((item) => item.id === value);
}

export function companyFormLabel(value: string | undefined) {
  return COMPANY_FORMS.find((item) => item.id === value)?.label || "";
}

export type CompanyRecord = {
  orgNumber: string;
  name: string;
  street: string;
  city: string;
  postalCode?: string;
  fTax: "yes" | "no" | "unsure" | null;
  source: "bolagsverket" | "manual";
};

export type CompanySearch = {
  configured: boolean;
  nameSearch: boolean;
  results: Omit<CompanyRecord, "fTax">[];
  message: string;
};

/** 10-digit org or person number. 12 digits drop the century (19/20) or the 16-prefix. */
export function orgDigits(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length >= 12) return digits.slice(0, 12).slice(2);
  return digits.slice(0, 10);
}

/** Legal entity (aktiebolag, handelsbolag, kommanditbolag, ekonomisk förening): third digit 2-9. */
export function isLegalEntityOrgNumber(value: string) {
  const core = orgDigits(value);
  return core.length === 10 && Number(core[2]) >= 2;
}

/** Enskild firma: the org number is a personnummer (YYMMDD-XXXX), third digit 0-1. Not a 55-check. */
export function isPersonnummerShaped(value: string) {
  const core = orgDigits(value);
  return core.length === 10 && Number(core[2]) <= 1;
}

/** Org number safe to show on a public profile. Personnummer stays off the profile. */
export function publicOrgNumber(value: string | undefined) {
  if (!value || isPersonnummerShaped(value)) return "";
  return value;
}

export function formatOrg(digits: string) {
  if (digits.length < 7) return digits;
  return `${digits.slice(0, 6)}-${digits.slice(6)}`;
}

/** Luhn check. Accepts both 55XXXX company numbers and YYMMDD personnummer. No prefix requirement. */
export function validOrg(digits: string) {
  if (!/^\d{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    let n = Number(digits[i]);
    if (i % 2 === 0) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/** Real companies from the API. An empty list means manual entry, never a fake register. */
export async function searchCompanies(query: string, signal?: AbortSignal): Promise<CompanySearch> {
  const base = paymentsApiBase();
  if (!base) {
    return { configured: false, nameSearch: false, results: [], message: "Vi hämtar företagsuppgifterna automatiskt." };
  }
  const response = await fetch(`${base}/api/companies/search?q=${encodeURIComponent(query)}`, { signal });
  const data = (await response.json().catch(() => ({}))) as Partial<CompanySearch>;
  if (!response.ok) {
    return { configured: true, nameSearch: false, results: [], message: "Vi hämtar företagsuppgifterna automatiskt." };
  }
  return {
    configured: Boolean(data.configured),
    nameSearch: Boolean(data.nameSearch),
    results: Array.isArray(data.results) ? data.results : [],
    message: data.message || "",
  };
}
