"use client";

import { createContext, useContext } from "react";
import { Banknote, Briefcase, CreditCard, Flag, Headphones, Landmark, ShieldAlert, Cpu, Clock } from "lucide-react";
import { kr, type AdminAlert, type AdminJob } from "./types";

export type AlertGroup = "reports" | "support";
export interface DetailNav {
  openJob: (job: AdminJob | string) => void;
  openAlert: (alert: AdminAlert) => void;
  openCritical: () => void;
  openGroup: (group: AlertGroup) => void;
  openAllAlerts: () => void;
  openResolved: () => void;
}
export const DetailContext = createContext<DetailNav>({
  openJob: () => {}, openAlert: () => {}, openCritical: () => {}, openGroup: () => {}, openAllAlerts: () => {}, openResolved: () => {},
});
export const useDetailNav = () => useContext(DetailContext);

const pos = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function adminStatus(s?: string): string {
  const map: Record<string, string> = {
    open: "Öppet", assigned: "Tilldelat", worker_completed: "Utfört", completed: "Klart",
    cancelled: "Avbokat", canceled: "Avbokat", archived: "Arkiverat",
  };
  return map[s || "open"] || s || "—";
}

export function adminDate(v: unknown): string {
  if (!v) return "";
  let d: Date;
  if (typeof v === "object") {
    const o = v as { seconds?: number; _seconds?: number };
    const sec = o.seconds ?? o._seconds;
    if (typeof sec !== "number") return "";
    d = new Date(sec * 1000);
  } else {
    d = new Date(v as string | number);
  }
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm", day: "numeric", month: "short", year: "numeric" }) + " " +
    d.toLocaleTimeString("sv-SE", { timeZone: "Europe/Stockholm", hour: "2-digit", minute: "2-digit" });
}

export interface PriceInfo {
  label: string;
  fee: string;
  total: string;
  agreed: boolean;
}

/** Display only. Refunds always use the stored payment amount (amountOre). */
export function adminPrice(j: AdminJob): PriceInfo {
  const none = { fee: "—", total: "—" };
  const amount = pos(j.amountOre);
  if (amount) {
    const fee = typeof j.feeOre === "number" && Number.isFinite(j.feeOre) && (j.feeOre > 0 || pos(j.workOre) === amount) ? j.feeOre : null;
    const work = pos(j.workOre);
    return {
      label: kr(work || amount),
      fee: fee !== null ? kr(fee) : work && amount >= work ? kr(amount - work) : "—",
      total: kr(amount),
      agreed: true,
    };
  }
  const offer = pos(j.agreedOffer);
  const listed = j.priceType === "quote" ? 0 : pos(j.price) || pos(j.budget);
  const work = pos(j.workOre);
  if (work || offer) {
    const w = work || Math.round(offer * 100);
    const fee = typeof j.feeOre === "number" && j.feeOre > 0 ? j.feeOre : Math.round(w * 0.1);
    return { label: kr(w), fee: "~" + kr(fee), total: "~" + kr(w + fee), agreed: true };
  }
  if (listed) {
    const w = Math.round(listed * 100);
    if (j.priceType === "hourly" || (!j.priceType && typeof j.schedule === "object" && j.schedule?.rate === "hour")) {
      const hours = pos(j.estHours);
      const fee = hours ? Math.round(w * hours * 0.1) : Math.round(w * 0.1);
      return {
        label: kr(w) + "/tim",
        fee: "~" + kr(fee) + (hours ? "" : "/tim"),
        total: hours ? "~" + kr(Math.round(w * hours) + fee) : "—",
        agreed: false,
      };
    }
    const fee = Math.round(w * 0.1);
    const prefix = j.priceType === "budget" ? "Max " : "";
    return { label: prefix + kr(w), fee: "~" + kr(fee), total: "~" + kr(w + fee), agreed: false };
  }
  const from = pos(j.priceFrom) || pos(j.lowestOffer);
  if (from) {
    const w = Math.round(from * 100);
    const fee = Math.round(w * 0.1);
    return { label: "från " + kr(w), fee: "~" + kr(fee), total: "~" + kr(w + fee), agreed: false };
  }
  const legacy = pos(j.amount);
  if (legacy) {
    const w = Math.round(legacy * 100);
    const fee = Math.round(w * 0.1);
    return { label: kr(w), fee: "~" + kr(fee), total: "~" + kr(w + fee), agreed: false };
  }
  return { label: "—", ...none, agreed: false };
}

export function imageSrc(v: unknown): string {
  const s = typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { url?: unknown }).url === "string" ? (v as { url: string }).url : "";
  return /^https:\/\//i.test(s) || /^data:image\/(jpeg|png|webp|gif);base64,/i.test(s) ? s : "";
}

export function reportLabel(v?: string): string {
  const m: Record<string, string> = {
    noshow: "Dök inte upp", late: "Försenad", quality: "Dålig kvalitet", pay: "Betalning",
    abuse: "Olagligt eller kränkande", illegal: "Olagligt", off_platform: "Betalning utanför appen",
    other: "Övrigt", spam: "Spam", fraud: "Bedrägeri",
  };
  return m[v || ""] || v || "";
}

export function alertView(a: AdminAlert) {
  const type = a.type || (a.key || a.id || "").split(":")[0];
  let reason = a.reason || a.title || "Larm";
  let detail = a.detail ?? (typeof a.body === "string" ? a.body : "");
  let source = a.source || "system";
  let kind = a.kind || "";
  if (!a.reason) {
    if (type === "payment_failed") { reason = "Betalning misslyckad"; source = "payment"; kind = "payment"; }
    else if (type === "payout_failed") { reason = "Utbetalning misslyckad"; source = "payment"; kind = "payout"; }
    else if (/reversal_failed|refund.*failed/.test(type)) { reason = "Återföring misslyckad"; source = "payment"; kind = "payment"; }
    else if (type.startsWith("dispute")) { reason = type === "dispute_lost" ? "Tvist förlorad" : "Betalning bestriden"; source = "payment"; kind = "dispute"; }
    else if (type === "connect_requirements") { reason = "Utbetalningsuppgifter saknas"; source = "payment"; kind = "connect"; }
    else if (type === "problem_reported" || type.includes("report")) { reason = "Ny rapport"; source = "report"; kind = "report"; }
    else if (type === "support_waiting") { reason = "Support väntar"; source = "support"; kind = "support"; }
    else if (type === "booking_stuck") { reason = /utan betalning/.test(a.body || "") ? "Ingen betalning 24h" : "Uppdrag har fastnat"; kind = "stuck"; }
    else if (type === "no_helper" || type === "no_worker") { reason = "Ingen hjälpare 24h"; kind = "stuck"; }
  }
  if (type === "connect_requirements") {
    const names: Record<string, string> = {
      "business_profile.url": "Webbplats saknas", external_account: "Bankkonto saknas",
      "individual.address.city": "Ort i adressen saknas", "individual.address.line1": "Gatuadress saknas",
      "individual.address.postal_code": "Postnummer saknas", "individual.verification.document": "ID-dokument saknas",
      rejected: "Kontot avvisades",
    };
    detail = detail.split(/, | · |,/).filter(Boolean).map((x) => names[x.trim()] || x.trim()).join(" · ");
  }
  if (detail === a.body && type === "payment_failed" && a.body === "Betalningen gick inte igenom") detail = a.body;
  const icons: Record<string, typeof Flag> = {
    payment: CreditCard, payout: Banknote, dispute: ShieldAlert, connect: Landmark,
    report: Flag, support: Headphones, stuck: Clock, system: Cpu,
  };
  const Icon = icons[kind] || Briefcase;
  const tone: "danger" | "warn" | "info" = a.severity === "critical" ? "danger" : a.severity === "warning" ? "warn" : "info";
  const colors = tone === "danger"
    ? { box: "bg-[#FEE2E2]", text: "text-[#DC2626]", border: "border-l-[#DC2626]" }
    : tone === "warn"
      ? { box: "bg-[#FEF3C7]", text: "text-[#B45309]", border: "border-l-[#D97706]" }
      : { box: "bg-[#EDF2FF]", text: "text-[#0052FF]", border: "border-l-[#0052FF]" };
  const sourceLabel = ({ report: "Rapport", payment: "Betalning", support: "Support", system: "System", stripe: "Stripe" } as Record<string, string>)[source] || source;
  return { reason, detail, source, sourceLabel, Icon, tone, colors, kind };
}

export function inferAlertLinks(a: AdminAlert): { jobId: string; userId: string } {
  const key = a.key || a.id || "";
  const m = key.match(/^([a-z_]+):(.+)$/);
  let jobId = a.jobId || "";
  let userId = a.userId || "";
  if (!jobId && m && ["payment_failed", "payout_failed", "booking_stuck", "problem_reported", "dispute_opened", "dispute_lost", "refund_reversal_failed", "dispute_reversal_failed"].includes(m[1])) jobId = m[2];
  if (!userId && m && m[1] === "connect_requirements") userId = m[2];
  return { jobId, userId };
}
