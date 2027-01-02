export type AdminTab = "hem" | "granska" | "users" | "revenue" | "dac7" | "more";
export type MoreSubTab = "reports" | "support" | "jobs" | "audit";
export type RevenueRange = "day" | "week" | "month" | "year";

export interface AdminAlert {
  id: string;
  severity?: "critical" | "warning" | "info" | string;
  title: string;
  body: string;
  type?: string;
  status?: string;
  jobId?: string;
  userId?: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  key?: string;
  reason?: string;
  detail?: string;
  source?: string;
  kind?: string;
  creatorId?: string;
  creatorName?: string;
  people?: (AdminPerson & { role?: string })[];
  jobTitle?: string;
  jobStatus?: string;
  paymentStatus?: string;
  payoutStatus?: string;
  paymentIntentId?: string;
  connectState?: string;
  connectRequirements?: string;
  relatedJobs?: { id: string; title: string; status: string; paymentStatus?: string }[];
  resolvedAt?: unknown;
  reportId?: string;
}

export interface AdminPerson {
  uid: string;
  name: string;
  email: string;
  phone: string;
  avatar: string;
  status?: string;
}

export interface AdminOverview {
  alerts: AdminAlert[];
  counts: {
    alertsCritical: number;
    alertsWarning: number;
    alertsOpen: number;
    openReports: number;
    pendingModeration?: number;
    waitingSupport: number;
    stuckJobs: number;
  };
  kpis: {
    jobsToday: number;
    jobsWeek: number;
    usersToday: number;
    usersWeek: number;
    usersTotal: number;
    gmvTodayOre: number;
    gmvWeekOre: number;
    gmvMonthOre: number;
    feeWeekOre: number;
    feeMonthOre: number;
  };
}

export interface AdminUser {
  uid: string;
  displayName: string;
  verifiedName?: string;
  companyName?: string;
  email: string;
  phone?: string;
  role?: "helper" | "customer" | string;
  accountType?: string;
  orgNumber?: string;
  city?: string;
  status: "active" | "suspended" | "blocked" | string;
  statusReason?: string;
  stripeAccountId?: string;
  stripeOnboardingStatus?: string;
  stripeAccountState?: string;
  stripeRequirements?: string[];
  idVerified?: boolean;
  idMethod?: string;
  nationalIdMasked?: string;
  nationalId?: string;
  dob?: string;
  createdAt?: string | null;
}

export interface AdminJob {
  id: string;
  title: string;
  category?: string;
  status: string;
  paymentStatus?: string;
  payoutStatus?: string;
  amountOre?: number;
  feeOre?: number;
  workOre?: number;
  refundedOre?: number;
  paymentIntentId?: string;
  ownerId?: string;
  workerId?: string;
  createdAt?: string | null;
  paidAt?: string | null;
  assignedWorkerId?: string;
  price?: number | null;
  budget?: number | null;
  priceType?: string;
  priceFrom?: number | null;
  amount?: number | null;
  estHours?: number | null;
  agreedOffer?: number | null;
  lowestOffer?: number | null;
  description?: string;
  areaLabel?: string;
  locationLabel?: string;
  schedule?: { when?: string; date?: string; time?: string; rate?: string } | string;
  photos?: unknown[];
  images?: unknown[];
  transferId?: string;
  cancelReason?: string;
  cancelledAt?: unknown;
  completedAt?: unknown;
  workerCompletedAt?: unknown;
  assignedAt?: unknown;
  refundedAt?: unknown;
  payoutHoldReason?: string;
}

export interface AdminChatSummary {
  id: string;
  jobId?: string;
  peerId?: string;
  peerName?: string;
  participantIds?: string[];
  lastMessagePreview?: string;
  updatedAt?: string | null;
}

export interface AdminChatMessage {
  id: string;
  senderId: string;
  text: string;
  createdAt?: string | null;
}

export interface TimelineEvent {
  kind: "account" | "verify" | "status" | "job" | "refund" | "report" | "chat" | "audit" | "session" | string;
  refId?: string;
  title: string;
  detail?: string;
  at?: string | null;
}

export interface LinkedAccount {
  uid: string;
  displayName: string;
  email?: string;
  phone?: string;
  status: string;
  reasons: string[];
}

export interface UserInvestigation {
  timeline: TimelineEvent[];
  linkedAccounts: LinkedAccount[];
  chats: AdminChatSummary[];
  customerJobs: AdminJob[];
  workerJobs: AdminJob[];
}

export interface AdminModerationItem {
  id: string;
  type: "job" | "job_photo" | "chat_image" | "chat_text" | "profile_photo" | "provider_photo" | string;
  uid: string;
  userName?: string;
  userEmail?: string;
  userStatus?: string;
  jobId?: string | null;
  messageId?: string | null;
  decision: "review" | "block" | string;
  status: "pending" | "blocked" | "approved" | "rejected";
  category: "sexual_explicit" | "sexual_minors" | "illegal" | string;
  csamSuspected?: boolean;
  scores?: { sexual_explicit?: number; sexual_minors?: number; illegal?: number };
  provider?: string;
  textSnippet?: string;
  imagePreview?: string | null;
  imagePreviews?: string[];
  imageSha256?: string | null;
  createdAt?: string | null;
}

export interface AdminReport {
  note?: string;
  id: string;
  reason?: string;
  details?: string;
  status?: string;
  targetId?: string;
  reporterId?: string;
  jobId?: string;
  resolutionNote?: string;
  createdAt?: string | null;
}

export interface AdminSupportThread {
  id: string;
  customerId?: string;
  jobId?: string;
  customerName?: string;
  topic?: string;
  status?: string;
  lastMessagePreview?: string;
  updatedAt?: string | null;
}

export interface AdminAuditEntry {
  id: string;
  actorUid?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  payload?: Record<string, unknown>;
  createdAt?: string | null;
}

export interface Dac7Quarter {
  considerationOre: number;
  activities: number;
  feesOre: number;
  taxWithheldOre: number;
}

export interface Dac7Seller {
  specNo: number;
  uid: string;
  sellerType: "individual" | "legal_entity";
  displayName: string;
  firstName: string;
  lastName: string;
  companyName: string;
  email: string;
  orgNumber: string;
  nationalIdMasked: string;
  nationalId: string;
  tin: string;
  tinCountry: string;
  vatNumber: string;
  dob: string;
  residenceCountry: string;
  address: { line1: string; postalCode: string; city: string; country: string };
  bankIdentifier: string;
  bankType: string;
  quarters: Dac7Quarter[];
  totalConsiderationOre: number;
  totalActivities: number;
  totalFeesOre: number;
  missingFields: string[];
  complete: boolean;
  belowGoodsThreshold: boolean;
}

export interface Dac7Report {
  year: number;
  formType: string;
  legalBasis: string;
  deadline: string;
  summary: {
    sellerCount: number;
    completeCount: number;
    missingDataCount: number;
    totalConsiderationOre: number;
    totalActivities: number;
    totalFeesOre: number;
  };
  sellers: Dac7Seller[];
}

export interface RevenueReport {
  range: RevenueRange;
  days: number;
  appleRatePercent: number;
  services: {
    jobsCount: number;
    grossVolumeOre: number;
    platformFeeOre: number;
    refundedOre: number;
    refundedFeeOre: number;
    stripeFeeOre: number;
    stripeFeeSource: string;
    appleFeeOre: number;
    netRevenueOre: number;
  };
  guldram: {
    purchasesCount: number;
    iosCount: number;
    webCount: number;
    grossOre: number;
    iosGrossOre: number;
    webGrossOre: number;
    appleFeeOre: number;
    appleFeeEstimated: boolean;
    stripeFeeOre: number;
    netRevenueOre: number;
  };
  totalNetRevenueOre: number;
  series: { label: string; serviceNetOre: number; guldramNetOre: number }[];
}

export function kr(ore: number | undefined | null): string {
  const sek = Math.round((Number(ore) || 0) / 100);
  return sek.toLocaleString("sv-SE").replace(/[\u00a0\u202f]/g, " ") + " kr";
}

export function fmtShortDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("sv-SE", { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
}

export function parseVelioCard(text: string): { isCard: boolean; label: string; detail: string } {
  if (!text.startsWith("VELIO_CARD:")) return { isCard: false, label: "", detail: text };
  try {
    const raw = JSON.parse(text.slice("VELIO_CARD:".length)) as Record<string, unknown>;
    const kind = String(raw.kind || "");
    const amt = typeof raw.amount === "number" ? raw.amount + " kr" : typeof raw.price === "number" ? raw.price + " kr" : "";
    const when = [raw.date, raw.time, raw.when].filter(Boolean).join(" · ");
    const map: Record<string, string> = {
      request: "Bokningsförfrågan",
      rebook: "Ny förfrågan",
      confirmed: "Tid bekräftad",
      time_confirmation: "Föreslagen tid",
      slot: "Föreslagen tid",
      final_price: "Slutpris",
      quote: "Slutpris",
      paid: "Betald",
      on_the_way: "På väg",
      done: "Klart",
      cancelled: "Avbokad",
    };
    return {
      isCard: true,
      label: map[kind] || "Uppdragskort",
      detail: [amt, when, raw.status ? String(raw.status) : ""].filter(Boolean).join(" · "),
    };
  } catch {
    return { isCard: true, label: "Uppdragskort", detail: "" };
  }
}

export const DEMO_OVERVIEW: AdminOverview = {
  alerts: [
    { id: "a1", severity: "critical", title: "Betalning misslyckades", body: "Kortet nekades", type: "payment_failed", jobId: "job_105", userId: "u_ada", createdAt: "2026-12-31T08:40:00Z" },
    { id: "a2", severity: "critical", title: "Utbetalning stoppad", body: "Lind Städ AB · 1 200 kr", type: "payout_failed", jobId: "job_102", userId: "u_lind", createdAt: "2026-12-31T07:15:00Z" },
    { id: "a3", severity: "warning", title: "Rapport öppen", body: "Utföraren dök inte upp", type: "report_open", jobId: "job_103", userId: "u_oskar", createdAt: "2026-12-30T19:20:00Z" },
    { id: "a4", severity: "info", title: "Support väntar", body: "Ada Kund · Kvittofråga", type: "support_waiting", userId: "u_ada", createdAt: "2026-12-30T16:05:00Z" },
  ],
  counts: { alertsCritical: 2, alertsWarning: 1, alertsOpen: 4, openReports: 2, waitingSupport: 3, stuckJobs: 2 },
  kpis: {
    jobsToday: 14,
    jobsWeek: 86,
    usersToday: 9,
    usersWeek: 64,
    usersTotal: 412,
    gmvTodayOre: 1245000,
    gmvWeekOre: 7840000,
    gmvMonthOre: 29400000,
    feeWeekOre: 712700,
    feeMonthOre: 2672700,
  },
};

export const DEMO_USERS: AdminUser[] = [
  {
    uid: "u_ada",
    displayName: "Ada Lindholm",
    email: "ada@example.se",
    phone: "+46 70 412 88 90",
    role: "customer",
    accountType: "private",
    city: "Stockholm",
    status: "active",
    idVerified: true,
    idMethod: "bankid",
    nationalIdMasked: "920418-••••",
    dob: "1992-04-18",
    createdAt: "2026-11-12T10:15:00Z",
  },
  {
    uid: "u_lind",
    displayName: "Lind Städ AB",
    companyName: "Lind Städ AB",
    email: "kontakt@lindstad.se",
    phone: "+46 73 901 22 44",
    role: "helper",
    accountType: "business",
    orgNumber: "559312-8841",
    city: "Södermalm",
    status: "active",
    stripeAccountId: "acct_1DemoLind",
    stripeAccountState: "enabled",
    idVerified: true,
    idMethod: "bankid",
    createdAt: "2026-10-04T09:00:00Z",
  },
  {
    uid: "u_oskar",
    displayName: "Oskar Berg",
    email: "oskar.berg@example.se",
    phone: "+46 76 551 09 12",
    role: "helper",
    accountType: "private",
    city: "Solna",
    status: "suspended",
    statusReason: "Uteblev från bokat uppdrag",
    stripeAccountId: "acct_1DemoOskar",
    stripeAccountState: "restricted",
    idVerified: true,
    idMethod: "bankid",
    nationalIdMasked: "951103-••••",
    dob: "1995-11-03",
    createdAt: "2026-11-28T14:30:00Z",
  },
  {
    uid: "u_sara",
    displayName: "Sara Ek",
    email: "sara.ek@example.se",
    phone: "+46 70 882 31 05",
    role: "helper",
    accountType: "private",
    city: "Nacka",
    status: "active",
    stripeAccountId: "acct_1DemoSara",
    stripeAccountState: "enabled",
    idVerified: true,
    idMethod: "bankid",
    nationalIdMasked: "890722-••••",
    dob: "1989-07-22",
    createdAt: "2026-09-19T11:45:00Z",
  },
];

export const DEMO_JOBS: AdminJob[] = [
  { id: "job_105", title: "Flyttstäd", category: "Städning", status: "assigned", paymentStatus: "failed", priceType: "fixed", price: 500, ownerId: "u_ada", workerId: "u_lind", createdAt: "2026-12-31T08:00:00Z" },
  { id: "job_101", title: "Hemstäd 3h", category: "Städning", status: "completed", paymentStatus: "succeeded", payoutStatus: "paid", amountOre: 99000, workOre: 90000, feeOre: 9000, refundedOre: 0, paymentIntentId: "pi_demo_101", ownerId: "u_ada", workerId: "u_lind", createdAt: "2026-12-30T10:00:00Z", paidAt: "2026-12-30T13:10:00Z" },
  { id: "job_102", title: "Handla & lämna apotek", category: "Handla och hjälp", status: "completed", paymentStatus: "succeeded", payoutStatus: "failed", amountOre: 38500, workOre: 35000, feeOre: 3500, refundedOre: 0, paymentIntentId: "pi_demo_102", ownerId: "u_ada", workerId: "u_lind", createdAt: "2026-12-31T06:30:00Z", paidAt: "2026-12-31T07:10:00Z" },
  { id: "job_103", title: "Snöskottning uppfart", category: "Trädgård", status: "assigned", paymentStatus: "succeeded", payoutStatus: "on_hold", amountOre: 66000, workOre: 60000, feeOre: 6000, refundedOre: 0, paymentIntentId: "pi_demo_103", ownerId: "u_ada", workerId: "u_oskar", createdAt: "2026-12-30T15:00:00Z", paidAt: "2026-12-30T15:10:00Z" },
  { id: "job_104", title: "Körning till Arlanda", category: "Körning", status: "completed", paymentStatus: "succeeded", payoutStatus: "paid", amountOre: 88000, workOre: 80000, feeOre: 8000, refundedOre: 0, paymentIntentId: "pi_demo_104", ownerId: "u_ada", workerId: "u_sara", createdAt: "2026-12-29T08:00:00Z", paidAt: "2026-12-29T09:00:00Z" },
];

export const DEMO_INVESTIGATION: Record<string, UserInvestigation> = {
  u_ada: {
    linkedAccounts: [
      { uid: "u_ada_alt", displayName: "Ada L (gammalt konto)", email: "ada.old@example.se", phone: "+46 70 412 88 90", status: "active", reasons: ["Samma telefon"] },
    ],
    chats: [
      { id: "chat_101", jobId: "job_101", peerId: "u_lind", peerName: "Lind Städ AB", lastMessagePreview: "Tack för hjälpen!", updatedAt: "2026-12-30T13:15:00Z" },
      { id: "chat_103", jobId: "job_103", peerId: "u_oskar", peerName: "Oskar Berg", lastMessagePreview: "Var är du? Tiden var 16:00.", updatedAt: "2026-12-30T16:25:00Z" },
    ],
    customerJobs: DEMO_JOBS.slice(0, 3),
    workerJobs: [],
    timeline: [
      { kind: "report", refId: "rep_1", title: "Rapport inskickad", detail: "Utföraren dök inte upp", at: "2026-12-30T19:20:00Z" },
      { kind: "job", refId: "job_103", title: "Snöskottning uppfart (kund)", detail: "assigned · 660 kr", at: "2026-12-30T15:10:00Z" },
      { kind: "job", refId: "job_101", title: "Hemstäd 3h (kund)", detail: "completed · 990 kr", at: "2026-12-30T13:10:00Z" },
      { kind: "verify", title: "ID verifierat", detail: "BankID", at: "2026-11-12T10:18:00Z" },
      { kind: "account", title: "Konto skapat", detail: "ada@example.se", at: "2026-11-12T10:15:00Z" },
    ],
  },
};

export const DEMO_CHAT_MESSAGES: AdminChatMessage[] = [
  { id: "m1", senderId: "u_ada", text: 'VELIO_CARD:{"kind":"request","price":600,"date":"30 dec","time":"16:00","status":"accepted"}', createdAt: "2026-12-30T15:02:00Z" },
  { id: "m2", senderId: "u_oskar", text: "Hej! Jag tar det, syns kl 16.", createdAt: "2026-12-30T15:05:00Z" },
  { id: "m3", senderId: "u_ada", text: "Var är du? Klockan är 16:25.", createdAt: "2026-12-30T16:25:00Z" },
];

export const DEMO_REPORTS: AdminReport[] = [
  { id: "rep_1", reason: "Utföraren dök inte upp", details: "Väntade 40 min, inget svar i chatten.", status: "open", targetId: "u_oskar", reporterId: "u_ada", jobId: "job_103", createdAt: "2026-12-30T19:20:00Z" },
  { id: "rep_2", reason: "Felaktigt pris", details: "Begärde extra utanför appen.", status: "open", targetId: "u_oskar", reporterId: "u_sara", jobId: "job_104", createdAt: "2026-12-28T11:10:00Z" },
];

export const DEMO_SUPPORT: AdminSupportThread[] = [
  { id: "sup_1", customerId: "u_ada", customerName: "Ada Lindholm", topic: "Återbetalning snöskottning", status: "open", lastMessagePreview: "Kan ni skicka tillbaka pengarna?", updatedAt: "2026-12-30T19:25:00Z" },
  { id: "sup_2", customerId: "u_lind", customerName: "Lind Städ AB", topic: "Utbetalning stoppad", status: "open", lastMessagePreview: "Mitt bankkonto är uppdaterat nu.", updatedAt: "2026-12-31T07:30:00Z" },
];

export const DEMO_AUDIT: AdminAuditEntry[] = [
  { id: "au1", actorUid: "julia", action: "chat.access", targetType: "chat", targetId: "chat_103", createdAt: "2026-12-31T08:12:00Z" },
  { id: "au2", actorUid: "julia", action: "user.suspend", targetType: "user", targetId: "u_oskar", payload: { reason: "Uteblev" }, createdAt: "2026-12-30T20:00:00Z" },
  { id: "au3", actorUid: "julia", action: "dac7.export_csv", targetType: "dac7", targetId: "2026", createdAt: "2026-12-29T14:22:00Z" },
];

export const DEMO_DAC7: Dac7Report = {
  year: 2026,
  formType: "KU90",
  legalBasis: "Lag (2022:1681)",
  deadline: "2027-01-31",
  summary: {
    sellerCount: 3,
    completeCount: 1,
    missingDataCount: 2,
    totalConsiderationOre: 14850000,
    totalActivities: 142,
    totalFeesOre: 1485000,
  },
  sellers: [
    {
      specNo: 1,
      uid: "u_lind",
      sellerType: "legal_entity",
      displayName: "Lind Städ AB",
      firstName: "",
      lastName: "",
      companyName: "Lind Städ AB",
      email: "kontakt@lindstad.se",
      orgNumber: "559312-8841",
      nationalIdMasked: "559312-8841",
      nationalId: "",
      tin: "",
      tinCountry: "",
      vatNumber: "SE559312884101",
      dob: "",
      residenceCountry: "SE",
      address: { line1: "Götgatan 44", postalCode: "11826", city: "Stockholm", country: "SE" },
      bankIdentifier: "SE4550000000058398257466",
      bankType: "IBAN",
      quarters: [
        { considerationOre: 1800000, activities: 18, feesOre: 180000, taxWithheldOre: 0 },
        { considerationOre: 2200000, activities: 21, feesOre: 220000, taxWithheldOre: 0 },
        { considerationOre: 2450000, activities: 24, feesOre: 245000, taxWithheldOre: 0 },
        { considerationOre: 2600000, activities: 26, feesOre: 260000, taxWithheldOre: 0 },
      ],
      totalConsiderationOre: 9050000,
      totalActivities: 89,
      totalFeesOre: 905000,
      missingFields: [],
      complete: true,
      belowGoodsThreshold: false,
    },
    {
      specNo: 2,
      uid: "u_sara",
      sellerType: "individual",
      displayName: "Sara Ek",
      firstName: "Sara",
      lastName: "Ek",
      companyName: "",
      email: "sara.ek@example.se",
      orgNumber: "",
      nationalIdMasked: "890722-••••",
      nationalId: "",
      tin: "",
      tinCountry: "",
      vatNumber: "",
      dob: "1989-07-22",
      residenceCountry: "SE",
      address: { line1: "Sikla Strand 12", postalCode: "13134", city: "Nacka", country: "SE" },
      bankIdentifier: "SEB ••••4321",
      bankType: "Bankkonto (Stripe last4)",
      quarters: [
        { considerationOre: 900000, activities: 9, feesOre: 90000, taxWithheldOre: 0 },
        { considerationOre: 1100000, activities: 11, feesOre: 110000, taxWithheldOre: 0 },
        { considerationOre: 1200000, activities: 12, feesOre: 120000, taxWithheldOre: 0 },
        { considerationOre: 1400000, activities: 13, feesOre: 140000, taxWithheldOre: 0 },
      ],
      totalConsiderationOre: 4600000,
      totalActivities: 45,
      totalFeesOre: 460000,
      missingFields: ["Fullständigt IBAN (1251)"],
      complete: false,
      belowGoodsThreshold: false,
    },
    {
      specNo: 3,
      uid: "u_oskar",
      sellerType: "individual",
      displayName: "Oskar Berg",
      firstName: "Oskar",
      lastName: "Berg",
      companyName: "",
      email: "oskar.berg@example.se",
      orgNumber: "",
      nationalIdMasked: "951103-••••",
      nationalId: "",
      tin: "",
      tinCountry: "",
      vatNumber: "",
      dob: "1995-11-03",
      residenceCountry: "SE",
      address: { line1: "", postalCode: "", city: "Solna", country: "SE" },
      bankIdentifier: "",
      bankType: "",
      quarters: [
        { considerationOre: 0, activities: 0, feesOre: 0, taxWithheldOre: 0 },
        { considerationOre: 0, activities: 0, feesOre: 0, taxWithheldOre: 0 },
        { considerationOre: 400000, activities: 3, feesOre: 40000, taxWithheldOre: 0 },
        { considerationOre: 800000, activities: 5, feesOre: 80000, taxWithheldOre: 0 },
      ],
      totalConsiderationOre: 1200000,
      totalActivities: 8,
      totalFeesOre: 120000,
      missingFields: ["Adress (218–220)", "Bankkonto (1251)"],
      complete: false,
      belowGoodsThreshold: true,
    },
  ],
};

export function makeDemoRevenue(range: RevenueRange, appleRate: number): RevenueReport {
  const mult = range === "day" ? 0.08 : range === "week" ? 0.28 : range === "year" ? 9.5 : 1;
  const scale = (n: number) => Math.round(n * mult);
  const grossVol = scale(29400000);
  const platFee = scale(2672700);
  const refOre = scale(185000);
  const refFee = scale(16800);
  const stripeFee = scale(492000);
  const svcNet = platFee - refFee - stripeFee;

  const iosGross = scale(395000);
  const webGross = scale(79000);
  const appleFee = Math.round((iosGross * appleRate) / 100);
  const webStripe = scale(2400);
  const goldNet = iosGross + webGross - appleFee - webStripe;

  const labels =
    range === "day"
      ? ["04", "08", "12", "16", "20", "Nu"]
      : range === "week"
        ? ["Mån", "Tis", "Ons", "Tor", "Fre", "Lör", "Sön"]
        : range === "year"
          ? ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"]
          : ["V1", "V2", "V3", "V4", "V5", "V6", "V7"];
  const weights = [0.65, 0.85, 0.72, 1.05, 1.2, 0.95, 1.35, 1.1, 0.9, 1.15, 1.25, 1.4];
  const series = labels.map((label, i) => ({
    label,
    serviceNetOre: Math.round((svcNet / labels.length) * weights[i % weights.length]),
    guldramNetOre: Math.round((goldNet / labels.length) * weights[(i + 2) % weights.length]),
  }));

  return {
    range,
    days: range === "day" ? 1 : range === "week" ? 7 : range === "year" ? 365 : 30,
    appleRatePercent: appleRate,
    services: {
      jobsCount: Math.max(1, scale(318)),
      grossVolumeOre: grossVol,
      platformFeeOre: platFee,
      refundedOre: refOre,
      refundedFeeOre: refFee,
      stripeFeeOre: stripeFee,
      stripeFeeSource: "stripe",
      appleFeeOre: 0,
      netRevenueOre: svcNet,
    },
    guldram: {
      purchasesCount: Math.max(1, scale(60)),
      iosCount: Math.max(1, scale(50)),
      webCount: Math.max(0, scale(10)),
      grossOre: iosGross + webGross,
      iosGrossOre: iosGross,
      webGrossOre: webGross,
      appleFeeOre: appleFee,
      appleFeeEstimated: true,
      stripeFeeOre: webStripe,
      netRevenueOre: goldNet,
    },
    totalNetRevenueOre: svcNet + goldNet,
    series,
  };
}


export const DEMO_MODERATION: AdminModerationItem[] = [
  {
    id: "mod_1",
    type: "job_photo",
    uid: "u_ada",
    userName: "Ada Lindholm",
    userEmail: "ada@example.se",
    jobId: "job_pending_1",
    decision: "review",
    status: "pending",
    category: "sexual_explicit",
    csamSuspected: false,
    scores: { sexual_explicit: 0.64, sexual_minors: 0.001, illegal: 0.02 },
    provider: "openai:omni-moderation-latest",
    textSnippet: "Städa badrum och sovrum innan visning imorgon.",
    imagePreview: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMjAiIGhlaWdodD0iMTgwIj48cmVjdCB3aWR0aD0iMzIwIiBoZWlnaHQ9IjE4MCIgZmlsbD0iI0Q4RTJEQyIvPjxjaXJjbGUgY3g9IjE2MCIgY3k9IjkwIiByPSI0NiIgZmlsbD0iIzlDQjRBMyIvPjxyZWN0IHg9IjkwIiB5PSIxMzAiIHdpZHRoPSIxNDAiIGhlaWdodD0iMjIiIHJ4PSIxMSIgZmlsbD0iIzZCOEU3OCIvPjwvc3ZnPg==",
    createdAt: "2027-01-02T06:55:00Z",
  },
  {
    id: "mod_2",
    type: "job",
    uid: "u_oskar",
    userName: "Oskar Berg",
    userEmail: "oskar@example.se",
    jobId: null,
    decision: "block",
    status: "blocked",
    category: "illegal",
    csamSuspected: false,
    scores: { sexual_explicit: 0.04, sexual_minors: 0, illegal: 0.93 },
    provider: "heuristic+openai",
    textSnippet: "[Stoppat uppdrag – misstänkt olagligt innehåll]",
    imagePreview: null,
    createdAt: "2027-01-02T06:40:00Z",
  },
  {
    id: "mod_3",
    type: "chat_image",
    uid: "u_test_csam",
    userName: "Konto #9182",
    userEmail: "flagged@example.se",
    jobId: null,
    decision: "block",
    status: "blocked",
    category: "sexual_minors",
    csamSuspected: true,
    scores: { sexual_explicit: 0.96, sexual_minors: 0.89, illegal: 0.5 },
    provider: "openai:omni-moderation-latest",
    textSnippet: "",
    imagePreview: null,
    imageSha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    createdAt: "2027-01-02T06:12:00Z",
  },
];
