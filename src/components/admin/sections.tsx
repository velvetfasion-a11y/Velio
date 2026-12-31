"use client";

import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Ban,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Flag,
  Headphones,
  Info,
  Link2,
  MessageSquare,
  PauseCircle,
  Phone,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  User,
  Users,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  fmtShortDate,
  kr,
  type AdminAlert,
  type AdminAuditEntry,
  type AdminJob,
  type AdminOverview,
  type AdminReport,
  type AdminSupportThread,
  type AdminUser,
  type Dac7Report,
  type MoreSubTab,
  type RevenueRange,
  type RevenueReport,
  type UserInvestigation,
} from "./types";
import {
  CountUp,
  MiniBarChart,
  StatusPill,
  type ConfirmActionConfig,
} from "./ui";

/* ──────────────────────────── 1. HEM (OVERVIEW) ──────────────────────────── */

function jobStatusSv(s: string) {
  if (s === "completed") return "Klart";
  if (s === "assigned") return "Tilldelat";
  if (s === "cancelled") return "Avbokat";
  if (s === "open") return "Öppet";
  return s || "Öppet";
}

export function HomeSection({
  overview,
  onAckAlert,
  onOpenUser,
  onOpenTab,
}: {
  overview: AdminOverview;
  onAckAlert: (id: string, status: "acked" | "resolved") => void;
  onOpenUser: (uid: string) => void;
  onOpenTab: (tab: "users" | "revenue" | "dac7" | "more", sub?: MoreSubTab) => void;
}) {
  const { kpis, counts, alerts } = overview;

  return (
    <div className="space-y-4">
      {/* Status strip */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => onOpenTab("more", "jobs")}
          className="flex flex-col items-start rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-left transition active:scale-[0.98]"
        >
          <div className="flex w-full items-center justify-between">
            <AlertCircle className="size-4 text-[#DC2626]" />
            {counts.alertsCritical > 0 ? <span className="size-2 rounded-full bg-[#DC2626] animate-pulse" /> : null}
          </div>
          <CountUp value={counts.alertsCritical} className="mt-1.5 text-[1.375rem] font-extrabold leading-none text-[#DC2626]" />
          <span className="mt-1 text-[0.75rem] font-semibold text-[#991B1B]">Akut</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenTab("more", "reports")}
          className="flex flex-col items-start rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-left transition active:scale-[0.98]"
        >
          <Flag className="size-4 text-[#D97706]" />
          <CountUp value={counts.openReports} className="mt-1.5 text-[1.375rem] font-extrabold leading-none text-[#B45309]" />
          <span className="mt-1 text-[0.75rem] font-semibold text-[#92400E]">Rapporter</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenTab("more", "support")}
          className="flex flex-col items-start rounded-2xl border border-[#DCE5FF] bg-[#EDF2FF] p-3 text-left transition active:scale-[0.98]"
        >
          <Headphones className="size-4 text-[#0052FF]" />
          <CountUp value={counts.waitingSupport} className="mt-1.5 text-[1.375rem] font-extrabold leading-none text-[#0052FF]" />
          <span className="mt-1 text-[0.75rem] font-semibold text-[#1E40AF]">Support</span>
        </button>
      </div>

      {/* Hero KPI 2x2 grid */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onOpenTab("revenue")}
          className="rounded-2xl bg-[#111111] p-3.5 text-left text-white shadow-sm transition active:scale-[0.98]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[0.75rem] font-semibold text-white/70">Intäkt 7d</span>
            <TrendingUp className="size-4 text-[#4ADE80]" />
          </div>
          <CountUp value={kpis.feeWeekOre} format={(v) => kr(v)} className="mt-2 block text-[1.25rem] font-extrabold tracking-tight" />
          <span className="mt-1 block text-[0.6875rem] text-white/60">30d · {kr(kpis.feeMonthOre)}</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenTab("revenue")}
          className="rounded-2xl border border-[#E8EAEE] bg-white p-3.5 text-left transition active:scale-[0.98]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[0.75rem] font-semibold text-[#6B7280]">GMV 7d</span>
            <Wallet className="size-4 text-[#0052FF]" />
          </div>
          <CountUp value={kpis.gmvWeekOre} format={(v) => kr(v)} className="mt-2 block text-[1.25rem] font-extrabold tracking-tight text-[#111111]" />
          <span className="mt-1 block text-[0.6875rem] text-[#6B7280]">Idag · {kr(kpis.gmvTodayOre)}</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenTab("more", "jobs")}
          className="rounded-2xl border border-[#E8EAEE] bg-white p-3.5 text-left transition active:scale-[0.98]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[0.75rem] font-semibold text-[#6B7280]">Uppdrag</span>
            <Briefcase className="size-4 text-[#15803D]" />
          </div>
          <CountUp value={kpis.jobsToday} className="mt-2 block text-[1.375rem] font-extrabold leading-none text-[#111111]" />
          <span className="mt-1.5 block text-[0.6875rem] text-[#6B7280]">Idag · {kpis.jobsWeek} / 7d</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenTab("users")}
          className="rounded-2xl border border-[#E8EAEE] bg-white p-3.5 text-left transition active:scale-[0.98]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[0.75rem] font-semibold text-[#6B7280]">Nya konton</span>
            <Users className="size-4 text-[#D97706]" />
          </div>
          <CountUp value={kpis.usersToday} className="mt-2 block text-[1.375rem] font-extrabold leading-none text-[#111111]" />
          <span className="mt-1.5 block text-[0.6875rem] text-[#6B7280]">Idag · {kpis.usersWeek} / 7d</span>
        </button>
      </div>

      {/* Quick shortcut pill to DAC7 */}
      <button
        type="button"
        onClick={() => onOpenTab("dac7")}
        className="flex w-full items-center justify-between rounded-2xl border border-[#E8EAEE] bg-white px-4 py-3 text-left transition active:scale-[0.99]"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#EDF2FF] text-[#0052FF]">
            <FileSpreadsheet className="size-4.5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[0.9375rem] font-bold text-[#111111]">DAC7 · Skatteverket</p>
            <p className="truncate text-[0.75rem] text-[#6B7280]">KU90 · 31 jan</p>
          </div>
        </div>
        <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
      </button>

      {/* Open alerts list */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[0.875rem] font-bold uppercase tracking-wider text-[#6B7280]">Larm ({alerts.length})</h2>
        </div>
        {alerts.length === 0 ? (
          <div className="flex items-center gap-2.5 rounded-2xl border border-[#BBF7D0] bg-[#E8F8EE] px-4 py-3.5 text-[#15803D]">
            <CheckCircle2 className="size-5 shrink-0" />
            <span className="text-[0.9375rem] font-semibold">Inga öppna larm</span>
          </div>
        ) : (
          <div className="space-y-2">
            {alerts.map((a) => {
              const tone = a.severity === "critical" ? "danger" : a.severity === "warning" ? "warn" : "info";
              const border =
                tone === "danger" ? "border-l-[#DC2626]" : tone === "warn" ? "border-l-[#D97706]" : "border-l-[#0052FF]";
              return (
                <div
                  key={a.id}
                  className={`rounded-2xl border border-[#E8EAEE] border-l-4 ${border} bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[0.9375rem] font-bold text-[#111111]">{a.title}</p>
                      <p className="mt-0.5 truncate text-[0.8125rem] text-[#5B6168]">{a.body}</p>
                    </div>
                    <StatusPill tone={tone} label={tone === "danger" ? "Akut" : tone === "warn" ? "Varning" : "Info"} pulse={tone === "danger"} />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {a.userId ? (
                      <button
                        type="button"
                        onClick={() => onOpenUser(a.userId!)}
                        className="inline-flex h-8 items-center gap-1 rounded-full bg-[#111111] px-3 text-[0.75rem] font-semibold text-white"
                      >
                        <User className="size-3.5" /> Öppna
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onAckAlert(a.id, "resolved")}
                      className="inline-flex h-8 items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[0.75rem] font-semibold text-[#111111]"
                    >
                      <Check className="size-3.5 text-[#15803D]" /> Löst
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* ──────────────────────────── 2. USERS & INVESTIGATION ──────────────────────────── */

export function UsersSection({
  users,
  onSelectUser,
}: {
  users: AdminUser[];
  onSelectUser: (uid: string) => void;
}) {
  const [filter, setFilter] = useState<"all" | "helper" | "customer" | "blocked">("all");
  const filtered = users.filter((u) => {
    if (filter === "helper") return u.role === "helper" || Boolean(u.stripeAccountId);
    if (filter === "customer") return u.role !== "helper" && !u.stripeAccountId;
    if (filter === "blocked") return u.status === "blocked" || u.status === "suspended";
    return true;
  });

  const pills: { id: typeof filter; label: string }[] = [
    { id: "all", label: "Alla" },
    { id: "helper", label: "Utförare" },
    { id: "customer", label: "Kunder" },
    { id: "blocked", label: "Spärrade" },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-1.5">
        {pills.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setFilter(p.id)}
            className={`h-9 rounded-full text-[0.75rem] font-semibold transition ${filter === p.id ? "bg-[#111111] text-white" : "border border-[#E5E7EB] bg-white text-[#4B5563]"}`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-[#E8EAEE] bg-white p-6 text-center text-[0.875rem] text-[#6B7280]">
            Inga träffar
          </div>
        ) : (
          filtered.map((u) => {
            const tone = u.status === "blocked" ? "danger" : u.status === "suspended" ? "warn" : "ok";
            const statusLabel = u.status === "blocked" ? "Spärrad" : u.status === "suspended" ? "Pausad" : "Aktiv";
            return (
              <button
                key={u.uid}
                type="button"
                onClick={() => onSelectUser(u.uid)}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E8EAEE] bg-white px-3.5 py-3 text-left transition active:scale-[0.99]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#111111] text-[0.875rem] font-bold text-white">
                    {(u.displayName || u.email || "U").slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[0.9375rem] font-bold text-[#111111]">{u.displayName || u.email}</span>
                      {u.idVerified ? <BadgeCheck className="size-4 shrink-0 text-[#0052FF]" /> : null}
                    </div>
                    <p className="truncate text-[0.75rem] text-[#6B7280]">
                      {u.phone || u.email} {u.city ? "· " + u.city : ""}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <StatusPill tone={tone} label={statusLabel} />
                  <ChevronRight className="size-4 text-[#9CA3AF]" />
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export function UserDetailView({
  user,
  investigation,
  onBack,
  onRevealId,
  onConfirm,
  onOpenChat,
  onExportCase,
  onSelectUser,
  onBlockUser,
  onUnsuspendUser,
  onRefundJob,
  onCancelJob,
  onRetryPayout,
}: {
  user: AdminUser;
  investigation: UserInvestigation | null;
  onBack: () => void;
  onRevealId: (uid: string) => void;
  onConfirm: (cfg: ConfirmActionConfig) => void;
  onOpenChat: (chatId: string, title: string) => void;
  onExportCase: (uid: string, format: "json" | "csv") => void;
  onSelectUser: (uid: string) => void;
  onBlockUser: (uid: string, mode: "block" | "suspend", reason: string) => Promise<void>;
  onUnsuspendUser: (uid: string) => Promise<void>;
  onRefundJob: (job: AdminJob, amountSek: number, reason: string) => Promise<void>;
  onCancelJob: (job: AdminJob, reason: string) => Promise<void>;
  onRetryPayout: (job: AdminJob) => Promise<void>;
}) {
  const [sub, setSub] = useState<"jobs" | "chats" | "timeline">("jobs");
  const isRestricted = user.status === "blocked" || user.status === "suspended";
  const tone = user.status === "blocked" ? "danger" : user.status === "suspended" ? "warn" : "ok";
  const jobs = [...(investigation?.customerJobs || []), ...(investigation?.workerJobs || [])];

  return (
    <div className="space-y-3.5">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-[0.875rem] font-semibold text-[#111111]">
        <ArrowLeft className="size-4" /> Tillbaka
      </button>

      {/* Identity card */}
      <div className="rounded-3xl border border-[#E8EAEE] bg-white p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[#111111] text-[1.125rem] font-bold text-white">
              {(user.displayName || user.email || "U").slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-[1.125rem] font-extrabold text-[#111111]">{user.displayName || user.email}</h2>
                {user.idVerified ? <BadgeCheck className="size-4.5 shrink-0 text-[#0052FF]" /> : null}
              </div>
              <p className="truncate text-[0.8125rem] text-[#6B7280]">{user.email}</p>
            </div>
          </div>
          <StatusPill tone={tone} label={user.status === "blocked" ? "Spärrad" : user.status === "suspended" ? "Pausad" : "Aktiv"} />
        </div>

        {/* Contact & ID chips */}
        <div className="mt-3.5 grid grid-cols-2 gap-2 text-[0.8125rem]">
          <div className="flex items-center gap-2 rounded-xl bg-[#F7F8FA] px-3 py-2">
            <Phone className="size-3.5 shrink-0 text-[#6B7280]" />
            <span className="truncate font-medium text-[#111111]">{user.phone || "—"}</span>
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-[#F7F8FA] px-3 py-2">
            <Building2 className="size-3.5 shrink-0 text-[#6B7280]" />
            <span className="truncate font-medium text-[#111111]">{user.orgNumber || user.city || "Privat"}</span>
          </div>
        </div>

        {/* Masked national ID + audited reveal */}
        {(user.nationalIdMasked || user.nationalId) ? (
          <div className="mt-2 flex items-center justify-between rounded-xl bg-[#F7F8FA] px-3 py-2">
            <div className="flex items-center gap-2 text-[0.8125rem]">
              <ShieldCheck className="size-4 text-[#0052FF]" />
              <span className="font-mono font-semibold text-[#111111]">{user.nationalId || user.nationalIdMasked}</span>
            </div>
            {!user.nationalId ? (
              <button
                type="button"
                onClick={() => onRevealId(user.uid)}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-white px-2.5 text-[0.75rem] font-semibold text-[#111111] shadow-xs"
              >
                <Eye className="size-3.5" /> Visa
              </button>
            ) : null}
          </div>
        ) : null}

        {user.statusReason ? (
          <div className="mt-2 rounded-xl bg-[#FEF2F2] px-3 py-2 text-[0.8125rem] font-medium text-[#DC2626]">
            Anledning: {user.statusReason}
          </div>
        ) : null}

        {/* Action buttons */}
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          {isRestricted ? (
            <button
              type="button"
              onClick={() =>
                onConfirm({
                  title: "Aktivera konto",
                  tone: "ok",
                  summary: `Aktiverar ${user.displayName} igen.`,
                  confirmLabel: "Aktivera",
                  onConfirm: () => onUnsuspendUser(user.uid),
                })
              }
              className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-[#15803D] text-[0.875rem] font-bold text-white"
            >
              <CheckCircle2 className="size-4" /> Aktivera
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() =>
                  onConfirm({
                    title: "Pausa konto",
                    tone: "warn",
                    summary: `Pausar ${user.displayName} och avpublicerar profil.`,
                    confirmLabel: "Pausa",
                    requireReason: true,
                    onConfirm: ({ reason }) => onBlockUser(user.uid, "suspend", reason),
                  })
                }
                className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-[#FEF3C7] text-[0.875rem] font-bold text-[#B45309]"
              >
                <PauseCircle className="size-4" /> Pausa
              </button>
              <button
                type="button"
                onClick={() =>
                  onConfirm({
                    title: "Spärra konto",
                    tone: "danger",
                    summary: `Spärrar ${user.displayName} permanent och stänger av inloggning.`,
                    confirmLabel: "Spärra",
                    requireReason: true,
                    onConfirm: ({ reason }) => onBlockUser(user.uid, "block", reason),
                  })
                }
                className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-[#DC2626] text-[0.875rem] font-bold text-white"
              >
                <Ban className="size-4" /> Spärra
              </button>
            </>
          )}
        </div>

        {/* Police / authority export row */}
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onExportCase(user.uid, "json")}
            className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white text-[0.75rem] font-semibold text-[#111111]"
          >
            <Download className="size-3.5" /> Ärende JSON
          </button>
          <button
            type="button"
            onClick={() => onExportCase(user.uid, "csv")}
            className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white text-[0.75rem] font-semibold text-[#111111]"
          >
            <Download className="size-3.5" /> Ärende CSV
          </button>
        </div>
      </div>

      {/* Linked accounts alert */}
      {investigation && investigation.linkedAccounts.length > 0 ? (
        <div className="rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5">
          <div className="flex items-center gap-2 text-[0.8125rem] font-bold text-[#B45309]">
            <Link2 className="size-4" /> Kopplade konton ({investigation.linkedAccounts.length})
          </div>
          <div className="mt-2 space-y-1.5">
            {investigation.linkedAccounts.map((la) => (
              <button
                key={la.uid}
                type="button"
                onClick={() => onSelectUser(la.uid)}
                className="flex w-full items-center justify-between rounded-xl bg-white px-3 py-2 text-left"
              >
                <div className="min-w-0">
                  <p className="truncate text-[0.8125rem] font-bold text-[#111111]">{la.displayName}</p>
                  <p className="truncate text-[0.75rem] text-[#B45309]">{la.reasons.join(" · ")}</p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Sub-tabs */}
      <div className="grid grid-cols-3 gap-1.5">
        {([
          ["jobs", "Uppdrag", jobs.length],
          ["chats", "Chattar", investigation?.chats.length || 0],
          ["timeline", "Tidslinje", investigation?.timeline.length || 0],
        ] as const).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSub(id)}
            className={`h-10 rounded-full text-[0.8125rem] font-semibold ${sub === id ? "bg-[#111111] text-white" : "border border-[#E5E7EB] bg-white text-[#4B5563]"}`}
          >
            {label} ({count})
          </button>
        ))}
      </div>

      {/* Sub-tab content */}
      {sub === "jobs" ? (
        <div className="space-y-2">
          {jobs.length === 0 ? (
            <div className="rounded-2xl border border-[#E8EAEE] bg-white p-5 text-center text-[0.875rem] text-[#6B7280]">Inga uppdrag</div>
          ) : (
            jobs.map((j) => {
              const leftOre = Math.max(0, (j.amountOre || 0) - (j.refundedOre || 0));
              return (
                <div key={j.id} className="rounded-2xl border border-[#E8EAEE] bg-white p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[0.9375rem] font-bold text-[#111111]">{j.title}</p>
                      <p className="mt-0.5 text-[0.8125rem] font-semibold text-[#111111]">
                        {kr(j.amountOre)}
                        {j.refundedOre ? <span className="ml-1.5 text-[#DC2626]">· Återbetalt {kr(j.refundedOre)}</span> : null}
                      </p>
                    </div>
                    <StatusPill
                      tone={j.payoutStatus === "failed" ? "danger" : j.status === "completed" ? "ok" : "info"}
                      label={j.payoutStatus === "failed" ? "Utbet. fel" : jobStatusSv(j.status)}
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {j.paymentIntentId && leftOre > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: "Återbetala kund",
                            tone: "danger",
                            summary: `Återbetalar kunden för "${j.title}" (max ${Math.round(leftOre / 100)} kr) och justerar utförarens transfer.`,
                            confirmLabel: "Återbetala",
                            requireReason: true,
                            defaultAmountSek: Math.round(leftOre / 100),
                            maxAmountSek: Math.round(leftOre / 100),
                            onConfirm: ({ amountSek, reason }) => onRefundJob(j, amountSek || Math.round(leftOre / 100), reason),
                          })
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#FEE2E2] px-3 text-[0.75rem] font-bold text-[#DC2626]"
                      >
                        <RotateCcw className="size-3.5" /> Återbetala
                      </button>
                    ) : null}
                    {j.status !== "cancelled" && j.status !== "completed" ? (
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: "Avboka uppdrag",
                            tone: "warn",
                            summary: `Avbokar "${j.title}" och återbetalar om betalt.`,
                            confirmLabel: "Avboka",
                            requireReason: true,
                            onConfirm: ({ reason }) => onCancelJob(j, reason),
                          })
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 text-[0.75rem] font-bold text-[#B45309]"
                      >
                        <XCircle className="size-3.5" /> Avboka
                      </button>
                    ) : null}
                    {j.payoutStatus === "failed" || j.payoutStatus === "on_hold" ? (
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: "Försök utbetalning igen",
                            tone: "ok",
                            summary: `Kör om utbetalningen för "${j.title}".`,
                            confirmLabel: "Utbetala",
                            onConfirm: () => onRetryPayout(j),
                          })
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#E8F8EE] px-3 text-[0.75rem] font-bold text-[#15803D]"
                      >
                        <RefreshCw className="size-3.5" /> Utbetala igen
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : null}

      {sub === "chats" ? (
        <div className="space-y-2">
          {!investigation || investigation.chats.length === 0 ? (
            <div className="rounded-2xl border border-[#E8EAEE] bg-white p-5 text-center text-[0.875rem] text-[#6B7280]">Inga chattar</div>
          ) : (
            investigation.chats.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onOpenChat(c.id, c.peerName || c.peerId || "Chatt")}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E8EAEE] bg-white p-3.5 text-left"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EDF2FF] text-[#0052FF]">
                    <MessageSquare className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[0.9375rem] font-bold text-[#111111]">{c.peerName || c.peerId || c.id}</p>
                    <p className="truncate text-[0.75rem] text-[#6B7280]">{c.lastMessagePreview || "Öppna chatt"}</p>
                  </div>
                </div>
                <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
              </button>
            ))
          )}
        </div>
      ) : null}

      {sub === "timeline" ? (
        <div className="space-y-2">
          {!investigation || investigation.timeline.length === 0 ? (
            <div className="rounded-2xl border border-[#E8EAEE] bg-white p-5 text-center text-[0.875rem] text-[#6B7280]">Ingen historik</div>
          ) : (
            investigation.timeline.map((ev, i) => {
              const dot =
                ev.kind === "refund" || ev.kind === "report" || ev.kind === "status"
                  ? "bg-[#DC2626]"
                  : ev.kind === "verify"
                    ? "bg-[#0052FF]"
                    : ev.kind === "job"
                      ? "bg-[#15803D]"
                      : "bg-[#6B7280]";
              return (
                <div key={i} className="flex items-start gap-3 rounded-2xl border border-[#E8EAEE] bg-white px-3.5 py-3">
                  <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${dot}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[0.875rem] font-bold text-[#111111]">{ev.title}</p>
                      <span className="shrink-0 text-[0.6875rem] text-[#6B7280]">{fmtShortDate(ev.at)}</span>
                    </div>
                    {ev.detail ? <p className="mt-0.5 truncate text-[0.75rem] text-[#6B7280]">{ev.detail}</p> : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

/* ──────────────────────────── 3. INTÄKTER (REVENUE) ──────────────────────────── */

export function RevenueSection({
  revenue,
  range,
  appleRate,
  onChangeRange,
  onChangeAppleRate,
  onOpenInfo,
  degraded,
}: {
  revenue: RevenueReport;
  range: RevenueRange;
  appleRate: number;
  onChangeRange: (r: RevenueRange) => void;
  onChangeAppleRate: (rate: number) => void;
  onOpenInfo: (title: string, items: { label: string; value: string }[]) => void;
  degraded?: boolean;
}) {
  const ranges: { id: RevenueRange; label: string }[] = [
    { id: "day", label: "Idag" },
    { id: "week", label: "7d" },
    { id: "month", label: "30d" },
    { id: "year", label: "I år" },
  ];

  return (
    <div className="space-y-4">
      {degraded ? (
        <div className="flex items-center gap-2 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-[0.8125rem] font-semibold text-[#B45309]">
          <Clock className="size-4 shrink-0" />
          <span>Full intäktsvy aktiveras vid serveruppdatering</span>
        </div>
      ) : null}

      {/* Period pills */}
      <div className="grid grid-cols-4 gap-1.5">
        {ranges.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onChangeRange(r.id)}
            className={`h-9 rounded-full text-[0.8125rem] font-bold transition ${range === r.id ? "bg-[#111111] text-white" : "border border-[#E5E7EB] bg-white text-[#4B5563]"}`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* Total Net Hero */}
      <div className="rounded-3xl bg-[#111111] p-4 text-white">
        <div className="flex items-center justify-between">
          <span className="text-[0.75rem] font-semibold uppercase tracking-wider text-white/65">Netto VELIO</span>
          <StatusPill tone="ok" label="Efter avgifter" />
        </div>
        <CountUp value={revenue.totalNetRevenueOre} format={(v) => kr(v)} className="mt-2 block text-[2rem] font-extrabold tracking-tight" />
        <div className="mt-3 flex items-center gap-3 text-[0.75rem] text-white/75">
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-white" /> Tjänster {kr(revenue.services.netRevenueOre)}</span>
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[#F59E0B]" /> Guldram {kr(revenue.guldram.netRevenueOre)}</span>
        </div>
      </div>

      {/* Chart */}
      <div className="rounded-3xl border border-[#E8EAEE] bg-white p-4">
        <div className="flex items-center justify-between">
          <span className="text-[0.8125rem] font-bold text-[#111111]">Trend</span>
          <div className="flex items-center gap-3 text-[0.6875rem] font-semibold text-[#6B7280]">
            <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-[#111111]" /> Tjänster</span>
            <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-[#D97706]" /> Guldram</span>
          </div>
        </div>
        <MiniBarChart
          bars={revenue.series.map((s) => ({
            label: s.label,
            primary: Math.max(0, s.serviceNetOre),
            secondary: Math.max(0, s.guldramNetOre),
          }))}
        />
      </div>

      {/* Card A: Stripe Service Fees */}
      <div className="rounded-3xl border border-[#E8EAEE] bg-white p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-xl bg-[#EDF2FF] text-[#0052FF]">
              <CreditCard className="size-4" />
            </span>
            <div>
              <h3 className="text-[0.9375rem] font-extrabold text-[#111111]">Tjänster · Stripe</h3>
              <p className="text-[0.75rem] text-[#6B7280]">{revenue.services.jobsCount} uppdrag</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Info tjänsteavgifter"
            onClick={() =>
              onOpenInfo("Tjänsteavgifter", [
                { label: "Apple 0 kr", value: "Verkliga hushållstjänster betalas via Stripe (ej Apple IAP), så Apple tar 0 kr." },
                { label: "Stripe-avgift", value: "Hämtas från riktiga Stripe balanceTransactions." },
              ])
            }
            className="grid size-8 place-items-center rounded-full bg-[#F3F4F6] text-[#4B5563]"
          >
            <Info className="size-4" />
          </button>
        </div>

        <div className="mt-3 space-y-2 text-[0.875rem]">
          <Row label="Brutto (GMV)" value={kr(revenue.services.grossVolumeOre)} />
          <Row label="VELIO-avgift (10%)" value={kr(revenue.services.platformFeeOre)} bold />
          <Row label="Stripe-avgift" value={"−" + kr(revenue.services.stripeFeeOre)} tone="danger" />
          <Row label="Återbetalningar" value={"−" + kr(revenue.services.refundedOre)} tone="warn" />
          <Row label="Apple" value="0 kr" tone="muted" />
          <div className="flex items-center justify-between border-t border-[#ECEEF1] pt-2.5 text-[0.9375rem] font-extrabold text-[#15803D]">
            <span>Netto tjänster</span>
            <span>{kr(revenue.services.netRevenueOre)}</span>
          </div>
        </div>
      </div>

      {/* Card B: Guldram (Apple IAP + Web Stripe) */}
      <div className="rounded-3xl border border-[#FDE68A] bg-[#FFFDF7] p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-xl bg-[#FEF3C7] text-[#B45309]">
              <Sparkles className="size-4" />
            </span>
            <div>
              <h3 className="text-[0.9375rem] font-extrabold text-[#111111]">Guldram</h3>
              <p className="text-[0.75rem] text-[#92400E]">{revenue.guldram.purchasesCount} köp (iOS {revenue.guldram.iosCount} · Webb {revenue.guldram.webCount})</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Info Guldram"
            onClick={() =>
              onOpenInfo("Guldram · Apple", [
                { label: "Apple-provision", value: "iOS-köp av Guldram går via Apple IAP. Standard 15 % (Small Business Program) tills App Store Connect kopplas." },
                { label: "Webb-köp", value: "Guldram köpt på webben via Stripe får Stripe-avgift (0 % Apple)." },
              ])
            }
            className="grid size-8 place-items-center rounded-full bg-[#FEF3C7] text-[#B45309]"
          >
            <Info className="size-4" />
          </button>
        </div>

        {/* Editable Apple % selector */}
        <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl bg-white px-3 py-2 border border-[#FDE68A]">
          <span className="text-[0.75rem] font-bold text-[#92400E]">Apple %</span>
          <div className="flex items-center gap-1.5">
            {[15, 30].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => onChangeAppleRate(pct)}
                className={`h-7 rounded-full px-2.5 text-[0.75rem] font-bold ${appleRate === pct ? "bg-[#111111] text-white" : "bg-[#F3F4F6] text-[#4B5563]"}`}
              >
                {pct}%
              </button>
            ))}
            <input
              type="number"
              min={0}
              max={50}
              aria-label="Apple procent"
              value={appleRate}
              onChange={(e) => onChangeAppleRate(Math.min(50, Math.max(0, Number(e.target.value) || 0)))}
              className="h-7 w-12 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] text-center text-[0.75rem] font-bold text-[#111111] outline-none"
            />
          </div>
        </div>

        <div className="mt-3 space-y-2 text-[0.875rem]">
          <Row label="Brutto Guldram" value={kr(revenue.guldram.grossOre)} />
          <Row
            label={revenue.guldram.appleFeeEstimated ? `Apple (${appleRate}% uppsk.)` : `Apple (${appleRate}%)`}
            value={"−" + kr(revenue.guldram.appleFeeOre)}
            tone="danger"
          />
          {revenue.guldram.webGrossOre > 0 ? (
            <Row label="Stripe (webb)" value={"−" + kr(revenue.guldram.stripeFeeOre)} tone="warn" />
          ) : null}
          <div className="flex items-center justify-between border-t border-[#FDE68A] pt-2.5 text-[0.9375rem] font-extrabold text-[#B45309]">
            <span>Netto Guldram</span>
            <span>{kr(revenue.guldram.netRevenueOre)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, bold, tone }: { label: string; value: string; bold?: boolean; tone?: "danger" | "warn" | "muted" }) {
  const color =
    tone === "danger" ? "text-[#DC2626]" : tone === "warn" ? "text-[#D97706]" : tone === "muted" ? "text-[#6B7280]" : "text-[#111111]";
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[#5B6168]">{label}</span>
      <span className={`${bold ? "font-bold" : "font-semibold"} ${color}`}>{value}</span>
    </div>
  );
}

/* ──────────────────────────── 4. DAC7 / SKATTEVERKET ──────────────────────────── */

export function Dac7Section({
  report,
  year,
  revealed,
  onChangeYear,
  onToggleReveal,
  onExportCsv,
  onOpenInfo,
  degraded,
}: {
  report: Dac7Report;
  year: number;
  revealed: boolean;
  onChangeYear: (y: number) => void;
  onToggleReveal: () => void;
  onExportCsv: () => void;
  onOpenInfo: (title: string, items: { label: string; value: string }[]) => void;
  degraded?: boolean;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const pctComplete =
    report.summary.sellerCount > 0
      ? Math.round((report.summary.completeCount / report.summary.sellerCount) * 100)
      : 100;

  return (
    <div className="space-y-4">
      {degraded ? (
        <div className="flex items-center gap-2 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-[0.8125rem] font-semibold text-[#B45309]">
          <Clock className="size-4 shrink-0" />
          <span>DAC7 aktiveras vid serveruppdatering</span>
        </div>
      ) : null}

      {/* Header bar */}
      <div className="rounded-3xl bg-[#111111] p-4 text-white">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="size-5 text-[#60A5FA]" />
            <h2 className="text-[1.0625rem] font-extrabold">DAC7 · KU90</h2>
          </div>
          <button
            type="button"
            aria-label="Info DAC7"
            onClick={() =>
              onOpenInfo("DAC7 · Skatteverket (KU90)", [
                { label: "Lag", value: "Lag (2022:1681) · KU90 Personliga tjänster." },
                { label: "Deadline", value: `Senast 31 januari ${year + 1} via Skatteverkets e-tjänst (XML-fil).` },
                { label: "Tröskelvärde", value: "30 försäljningar / 2 000 € gäller varor (KU91). För tjänster (KU90) rapporteras alla säljare." },
                { label: "CSV → XML", value: "CSV innehåller Skatteverkets fältkoder (203–1347) redo för redovisningsbyrå eller XML-verktyg." },
              ])
            }
            className="grid size-8 place-items-center rounded-full bg-white/15 text-white"
          >
            <Info className="size-4" />
          </button>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {[2026, 2025].map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => onChangeYear(y)}
                className={`h-8 rounded-full px-3 text-[0.8125rem] font-bold ${year === y ? "bg-white text-[#111111]" : "bg-white/15 text-white"}`}
              >
                {y}
              </button>
            ))}
          </div>
          <StatusPill tone="warn" label={`Deadline 31 jan ${year + 1}`} />
        </div>

        {/* Completeness bar */}
        <div className="mt-4">
          <div className="flex items-center justify-between text-[0.75rem] font-semibold">
            <span className="text-white/75">Kompletta säljare</span>
            <span>{report.summary.completeCount}/{report.summary.sellerCount} ({pctComplete}%)</span>
          </div>
          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-[#4ADE80] transition-all duration-500" style={{ width: `${pctComplete}%` }} />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onExportCsv}
            className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-white text-[0.875rem] font-extrabold text-[#111111]"
          >
            <Download className="size-4" /> Exportera CSV
          </button>
          <button
            type="button"
            onClick={onToggleReveal}
            className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-white/15 text-[0.8125rem] font-bold text-white"
          >
            {revealed ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            {revealed ? "Dölj ID" : "Visa ID"}
          </button>
        </div>
      </div>

      {/* Summary 3-col strip */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-[#E8EAEE] bg-white p-3">
          <p className="text-[0.6875rem] font-semibold text-[#6B7280]">Säljare</p>
          <p className="mt-1 text-[1.125rem] font-extrabold text-[#111111]">{report.summary.sellerCount}</p>
        </div>
        <div className="rounded-2xl border border-[#E8EAEE] bg-white p-3">
          <p className="text-[0.6875rem] font-semibold text-[#6B7280]">Ersättning</p>
          <p className="mt-1 truncate text-[1rem] font-extrabold text-[#111111]">{kr(report.summary.totalConsiderationOre)}</p>
        </div>
        <div className="rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-3">
          <p className="text-[0.6875rem] font-semibold text-[#B45309]">Saknar data</p>
          <p className="mt-1 text-[1.125rem] font-extrabold text-[#B45309]">{report.summary.missingDataCount}</p>
        </div>
      </div>

      {/* Seller cards */}
      <div className="space-y-2">
        {report.sellers.length === 0 ? (
          <div className="rounded-2xl border border-[#E8EAEE] bg-white p-6 text-center text-[0.875rem] text-[#6B7280]">
            Inga utbetalningar för {year}
          </div>
        ) : (
          report.sellers.map((s) => {
            const open = expanded === s.uid;
            return (
              <div key={s.uid} className="rounded-2xl border border-[#E8EAEE] bg-white p-3.5">
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : s.uid)}
                  className="flex w-full items-center justify-between gap-2 text-left"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[0.9375rem] font-bold text-[#111111]">{s.displayName}</span>
                      <StatusPill tone={s.complete ? "ok" : "warn"} label={s.complete ? "Klar" : `${s.missingFields.length} saknas`} />
                    </div>
                    <p className="mt-0.5 text-[0.8125rem] font-semibold text-[#4B5563]">
                      {kr(s.totalConsiderationOre)} · {s.totalActivities} uppdrag
                    </p>
                  </div>
                  {open ? <ChevronUp className="size-4 shrink-0 text-[#6B7280]" /> : <ChevronDown className="size-4 shrink-0 text-[#6B7280]" />}
                </button>

                {s.missingFields.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {s.missingFields.map((mf) => (
                      <span key={mf} className="rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[0.6875rem] font-semibold text-[#DC2626]">
                        {mf}
                      </span>
                    ))}
                  </div>
                ) : null}

                {open ? (
                  <div className="mt-3 space-y-2.5 border-t border-[#ECEEF1] pt-3 text-[0.75rem]">
                    <div className="grid grid-cols-2 gap-1.5">
                      <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-1.5">
                        <span className="text-[#6B7280]">ID (215)</span>
                        <p className="truncate font-mono font-bold text-[#111111]">
                          {s.sellerType === "legal_entity" ? s.orgNumber || "—" : s.nationalId || s.nationalIdMasked || "—"}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-1.5">
                        <span className="text-[#6B7280]">Bank (1251)</span>
                        <p className="truncate font-mono font-bold text-[#111111]">{s.bankIdentifier || "—"}</p>
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-1.5">
                      <span className="text-[#6B7280]">Adress (218–221)</span>
                      <p className="truncate font-semibold text-[#111111]">
                        {[s.address.line1, s.address.postalCode, s.address.city, s.address.country].filter(Boolean).join(", ") || "—"}
                      </p>
                    </div>

                    {/* Q1-Q4 grid */}
                    <div className="grid grid-cols-4 gap-1.5">
                      {s.quarters.map((q, idx) => (
                        <div key={idx} className="rounded-xl border border-[#ECEEF1] bg-white p-2 text-center">
                          <p className="font-bold text-[#6B7280]">Q{idx + 1}</p>
                          <p className="mt-0.5 truncate font-extrabold text-[#111111]">{kr(q.considerationOre)}</p>
                          <p className="text-[0.6875rem] text-[#6B7280]">{q.activities} st</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/* ──────────────────────────── 5. MER (REPORTS / SUPPORT / JOBS / AUDIT) ──────────────────────────── */

export function MoreSection({
  subTab,
  onChangeSubTab,
  reports,
  support,
  jobs,
  audit,
  onResolveReport,
  onReplySupport,
  onCloseSupport,
  onOpenUser,
  onConfirm,
  onRefundJob,
  onCancelJob,
  onRetryPayout,
}: {
  subTab: MoreSubTab;
  onChangeSubTab: (t: MoreSubTab) => void;
  reports: AdminReport[];
  support: AdminSupportThread[];
  jobs: AdminJob[];
  audit: AdminAuditEntry[];
  onResolveReport: (id: string, status: "resolved" | "dismissed", note: string) => Promise<void>;
  onReplySupport: (id: string, text: string) => Promise<void>;
  onCloseSupport: (id: string) => Promise<void>;
  onOpenUser: (uid: string) => void;
  onConfirm: (cfg: ConfirmActionConfig) => void;
  onRefundJob: (job: AdminJob, amountSek: number, reason: string) => Promise<void>;
  onCancelJob: (job: AdminJob, reason: string) => Promise<void>;
  onRetryPayout: (job: AdminJob) => Promise<void>;
}) {
  const [replyFor, setReplyFor] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");

  const tabs: { id: MoreSubTab; label: string }[] = [
    { id: "reports", label: "Rapporter" },
    { id: "support", label: "Support" },
    { id: "jobs", label: "Jobb" },
    { id: "audit", label: "Logg" },
  ];

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-4 gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onChangeSubTab(t.id)}
            className={`h-9 rounded-full text-[0.75rem] font-bold ${subTab === t.id ? "bg-[#111111] text-white" : "border border-[#E5E7EB] bg-white text-[#4B5563]"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === "reports" ? (
        <div className="space-y-2">
          {reports.length === 0 ? (
            <EmptyCard label="Inga rapporter" />
          ) : (
            reports.map((r) => (
              <div key={r.id} className="rounded-2xl border border-[#E8EAEE] bg-white p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[0.9375rem] font-bold text-[#111111]">{r.reason || "Rapport"}</p>
                    {r.details ? <p className="mt-0.5 text-[0.8125rem] text-[#5B6168]">{r.details}</p> : null}
                  </div>
                  <StatusPill tone={r.status === "open" ? "danger" : "ok"} label={r.status === "open" ? "Öppen" : r.status || "Löst"} />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.targetId ? (
                    <button type="button" onClick={() => onOpenUser(r.targetId!)} className="h-8 rounded-full bg-[#111111] px-3 text-[0.75rem] font-semibold text-white">
                      Utred
                    </button>
                  ) : null}
                  {r.status === "open" ? (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: "Markera rapport löst",
                            tone: "ok",
                            summary: `Stänger rapport "${r.reason || r.id}".`,
                            confirmLabel: "Lös",
                            requireReason: true,
                            onConfirm: ({ reason }) => onResolveReport(r.id, "resolved", reason),
                          })
                        }
                        className="h-8 rounded-full bg-[#E8F8EE] px-3 text-[0.75rem] font-bold text-[#15803D]"
                      >
                        Lös
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: "Avskriv rapport",
                            tone: "warn",
                            summary: `Avskriver rapport "${r.reason || r.id}".`,
                            confirmLabel: "Avskriv",
                            requireReason: true,
                            onConfirm: ({ reason }) => onResolveReport(r.id, "dismissed", reason),
                          })
                        }
                        className="h-8 rounded-full bg-[#F3F4F6] px-3 text-[0.75rem] font-semibold text-[#4B5563]"
                      >
                        Avskriv
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}

      {subTab === "support" ? (
        <div className="space-y-2">
          {support.length === 0 ? (
            <EmptyCard label="Inga supportärenden" />
          ) : (
            support.map((s) => (
              <div key={s.id} className="rounded-2xl border border-[#E8EAEE] bg-white p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[0.9375rem] font-bold text-[#111111]">{s.customerName || s.topic || s.id}</p>
                    <p className="mt-0.5 truncate text-[0.8125rem] text-[#5B6168]">{s.lastMessagePreview || s.topic}</p>
                  </div>
                  <StatusPill tone={s.status === "closed" ? "neutral" : "info"} label={s.status === "closed" ? "Stängd" : "Öppen"} />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {s.customerId ? (
                    <button type="button" onClick={() => onOpenUser(s.customerId!)} className="h-8 rounded-full bg-[#F3F4F6] px-3 text-[0.75rem] font-semibold text-[#111111]">
                      Konto
                    </button>
                  ) : null}
                  {s.status !== "closed" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setReplyFor(replyFor === s.id ? null : s.id)}
                        className="h-8 rounded-full bg-[#111111] px-3 text-[0.75rem] font-semibold text-white"
                      >
                        Svara
                      </button>
                      <button
                        type="button"
                        onClick={() => onCloseSupport(s.id)}
                        className="h-8 rounded-full border border-[#E5E7EB] px-3 text-[0.75rem] font-semibold text-[#4B5563]"
                      >
                        Stäng
                      </button>
                    </>
                  ) : null}
                </div>
                {replyFor === s.id ? (
                  <div className="mt-2.5 flex gap-2">
                    <input
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Skriv svar..."
                      className="h-10 min-w-0 flex-1 rounded-xl border border-[#E5E7EB] px-3 text-[0.875rem] outline-none"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!replyText.trim()) return;
                        await onReplySupport(s.id, replyText.trim());
                        setReplyText("");
                        setReplyFor(null);
                      }}
                      className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#111111] text-white"
                    >
                      <Send className="size-4" />
                    </button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : null}

      {subTab === "jobs" ? (
        <div className="space-y-2">
          {jobs.length === 0 ? (
            <EmptyCard label="Inga jobb" />
          ) : (
            jobs.map((j) => {
              const leftOre = Math.max(0, (j.amountOre || 0) - (j.refundedOre || 0));
              return (
                <div key={j.id} className="rounded-2xl border border-[#E8EAEE] bg-white p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[0.9375rem] font-bold text-[#111111]">{j.title}</p>
                      <p className="mt-0.5 text-[0.8125rem] font-semibold text-[#4B5563]">
                        {kr(j.amountOre)} · Avgift {kr(j.feeOre)}
                      </p>
                    </div>
                    <StatusPill
                      tone={j.payoutStatus === "failed" ? "danger" : j.status === "completed" ? "ok" : "info"}
                      label={j.payoutStatus === "failed" ? "Utbet. fel" : jobStatusSv(j.status)}
                    />
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {j.paymentIntentId && leftOre > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: "Återbetala kund",
                            tone: "danger",
                            summary: `Återbetalar kunden för "${j.title}".`,
                            confirmLabel: "Återbetala",
                            requireReason: true,
                            defaultAmountSek: Math.round(leftOre / 100),
                            maxAmountSek: Math.round(leftOre / 100),
                            onConfirm: ({ amountSek, reason }) => onRefundJob(j, amountSek || Math.round(leftOre / 100), reason),
                          })
                        }
                        className="h-8 rounded-full bg-[#FEE2E2] px-3 text-[0.75rem] font-bold text-[#DC2626]"
                      >
                        Återbetala
                      </button>
                    ) : null}
                    {j.payoutStatus === "failed" || j.payoutStatus === "on_hold" ? (
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: "Försök utbetalning igen",
                            tone: "ok",
                            summary: `Kör om utbetalningen för "${j.title}".`,
                            confirmLabel: "Utbetala",
                            onConfirm: () => onRetryPayout(j),
                          })
                        }
                        className="h-8 rounded-full bg-[#E8F8EE] px-3 text-[0.75rem] font-bold text-[#15803D]"
                      >
                        Utbetala igen
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : null}

      {subTab === "audit" ? (
        <div className="space-y-2">
          {audit.length === 0 ? (
            <EmptyCard label="Ingen logg" />
          ) : (
            audit.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-2 rounded-2xl border border-[#E8EAEE] bg-white px-3.5 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Shield className="size-3.5 shrink-0 text-[#0052FF]" />
                    <span className="truncate font-mono text-[0.8125rem] font-bold text-[#111111]">{a.action}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[0.75rem] text-[#6B7280]">{a.targetType} · {a.targetId}</p>
                </div>
                <span className="shrink-0 text-[0.6875rem] text-[#6B7280]">{fmtShortDate(a.createdAt)}</span>
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

function EmptyCard({ label }: { label: string }) {
  return (
    <div className="rounded-2xl border border-[#E8EAEE] bg-white p-6 text-center text-[0.875rem] text-[#6B7280]">
      {label}
    </div>
  );
}
