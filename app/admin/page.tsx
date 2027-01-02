"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FileSpreadsheet,
  LayoutGrid,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { AdminDetails, SearchJobResult } from "@/components/admin/details";
import { firebaseAuth } from "@/lib/firebase/client";
import { CountyRegistrations } from "@/components/admin/county-registrations";
import { paymentsApiBase } from "@/lib/stripe/config";
import {
  DEMO_AUDIT,
  DEMO_CHAT_MESSAGES,
  DEMO_DAC7,
  DEMO_INVESTIGATION,
  DEMO_JOBS,
  DEMO_MODERATION,
  DEMO_OVERVIEW,
  DEMO_REPORTS,
  DEMO_SUPPORT,
  DEMO_USERS,
  makeDemoRevenue,
  type AdminAuditEntry,
  type AdminChatMessage,
  type AdminJob,
  type AdminModerationItem,
  type AdminOverview,
  type AdminReport,
  type AdminSupportThread,
  type AdminTab,
  type AdminUser,
  type Dac7Report,
  type MoreSubTab,
  type RevenueRange,
  type RevenueReport,
  type UserInvestigation,
} from "@/components/admin/types";
import {
  ChatViewerModal,
  InfoSheet,
  SkeletonCards,
} from "@/components/admin/ui";
import { AdminConfirmProvider, useAdminConfirm, useAdminConfirmOpen } from "@/components/admin/confirm";
import { approveDac7Reveal, assertAdminConfirmed, assertAdminRequest, captureAdminMessage } from "@/components/admin/confirm-guard";
import { ModerationSection } from "@/components/admin/moderation";
import {
  Dac7Section,
  HomeSection,
  MoreSection,
  RevenueSection,
  UsersSection,
  UserDetailView,
} from "@/components/admin/sections";

const demoAllowed = process.env.NEXT_PUBLIC_STATIC !== "1";

export default function AdminPage() {
  return (
    <AdminConfirmProvider>
      <AdminPageContent />
    </AdminConfirmProvider>
  );
}

function AdminPageContent() {
  const confirm = useAdminConfirm();
  const confirmOpen = useAdminConfirmOpen();
  const [gate, setGate] = useState<"check" | "denied" | "demo" | "live">("check");
  const [tab, setTab] = useState<AdminTab>(() => {
    if (typeof window !== "undefined") {
      const q = new URLSearchParams(window.location.search).get("tab");
      if (q === "granska" || q === "users" || q === "revenue" || q === "dac7" || q === "more") return q;
    }
    return "hem";
  });
  const [moreSub, setMoreSub] = useState<MoreSubTab>("reports");
  const [selectedUid, setSelectedUid] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<{ users: AdminUser[]; jobs: AdminJob[] }>({ users: [], jobs: [] });

  const [overview, setOverview] = useState<AdminOverview>(DEMO_OVERVIEW);
  const [users, setUsers] = useState<AdminUser[]>(DEMO_USERS);
  const [jobs, setJobs] = useState<AdminJob[]>(DEMO_JOBS);
  const [reports, setReports] = useState<AdminReport[]>(DEMO_REPORTS);
  const [moderationItems, setModerationItems] = useState<AdminModerationItem[]>(DEMO_MODERATION);
  const [support, setSupport] = useState<AdminSupportThread[]>(DEMO_SUPPORT);
  const [audit, setAudit] = useState<AdminAuditEntry[]>(DEMO_AUDIT);

  const [pickedUser, setPickedUser] = useState<AdminUser | null>(null);
  const [investigation, setInvestigation] = useState<UserInvestigation | null>(null);

  const [revRange, setRevRange] = useState<RevenueRange>("month");
  const [appleRate, setAppleRate] = useState<number>(15);
  const [revenue, setRevenue] = useState<RevenueReport>(() => makeDemoRevenue("month", 15));
  const [revDegraded, setRevDegraded] = useState(false);

  const [dac7Year, setDac7Year] = useState<number>(2026);
  const [dac7Reveal, setDac7Reveal] = useState<boolean>(false);
  const [dac7, setDac7] = useState<Dac7Report>(DEMO_DAC7);
  const [dac7Degraded, setDac7Degraded] = useState(false);

  const [loading, setLoading] = useState(false);
  const [detailRevision, setDetailRevision] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [infoSheet, setInfoSheet] = useState<{ title: string; items: { label: string; value: string }[] } | null>(null);
  const [chatModal, setChatModal] = useState<{ open: boolean; title: string; messages: AdminChatMessage[]; highlightUid?: string }>({
    open: false,
    title: "",
    messages: [],
  });

  const showToast = useCallback((msg: string) => {
    if (captureAdminMessage(msg)) return;
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  const apiFetch = useCallback(async (path: string, init?: RequestInit) => {
    assertAdminRequest(path, init);
    const base = paymentsApiBase();
    const user = firebaseAuth().currentUser;
    if (!base || !user) throw new Error("Inte inloggad");
    const token = await user.getIdToken();
    const res = await fetch(`${base}/api/admin/${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers || {}),
      },
    });
    return res;
  }, []);

  // Sync ?tab= query param on client hydration
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("tab");
    if (q === "granska" || q === "users" || q === "revenue" || q === "dac7" || q === "more" || q === "hem") {
      setTab(q);
    }
  }, []);

  // Auth gate
  useEffect(() => {
    const isDemo = demoAllowed && new URLSearchParams(window.location.search).get("demo") === "1";
    if (isDemo) {
      setGate("demo");
      return;
    }
    const stop = firebaseAuth().onAuthStateChanged(async (user) => {
      if (!user) {
        setGate("denied");
        return;
      }
      const base = paymentsApiBase();
      if (!base) {
        setGate("denied");
        return;
      }
      try {
        const token = await user.getIdToken();
        const response = await fetch(`${base}/api/admin/alerts?status=open`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) {
          setGate("denied");
          return;
        }
        setGate("live");
      } catch {
        setGate("denied");
      }
    });
    return () => stop();
  }, []);

  // Load initial live data
  const loadLiveOverview = useCallback(async () => {
    setLoading(true);
    try {
      const ovRes = await apiFetch("overview");
      if (ovRes.ok) {
        setOverview((await ovRes.json()) as AdminOverview);
      } else {
        // Graceful fallback to existing live endpoints
        const [aRes, anRes, rRes, sRes] = await Promise.all([
          apiFetch("alerts?status=open"),
          apiFetch("analytics"),
          apiFetch("reports"),
          apiFetch("support"),
        ]);
        const alerts = aRes.ok ? ((await aRes.json()) as { alerts?: AdminOverview["alerts"] }).alerts || [] : [];
        const an = anRes.ok ? ((await anRes.json()) as Record<string, number>) : {};
        const reps = rRes.ok ? ((await rRes.json()) as { reports?: AdminReport[] }).reports || [] : [];
        const sups = sRes.ok ? ((await sRes.json()) as { threads?: AdminSupportThread[] }).threads || [] : [];
        setOverview({
          alerts,
          counts: {
            alertsCritical: alerts.filter((a) => a.severity === "critical").length,
            alertsWarning: alerts.filter((a) => a.severity === "warning").length,
            alertsOpen: alerts.length,
            openReports: reps.filter((r) => r.status === "open").length,
            waitingSupport: sups.filter((s) => s.status !== "closed").length,
            stuckJobs: 0,
          },
          kpis: {
            jobsToday: 0,
            jobsWeek: an.jobsPosted30 || 0,
            usersToday: 0,
            usersWeek: an.signups30 || 0,
            usersTotal: an.signups30 || 0,
            gmvTodayOre: 0,
            gmvWeekOre: an.gmvOre || 0,
            gmvMonthOre: an.gmvOre || 0,
            feeWeekOre: an.feeOre || 0,
            feeMonthOre: an.feeOre || 0,
          },
        });
      }
      const [uRes, jRes, rRes, sRes, auRes] = await Promise.all([
        apiFetch("users"),
        apiFetch("jobs"),
        apiFetch("reports"),
        apiFetch("support"),
        apiFetch("audit"),
      ]);
      if (uRes.ok) setUsers(((await uRes.json()) as { users?: AdminUser[] }).users || []);
      if (jRes.ok) setJobs(((await jRes.json()) as { jobs?: AdminJob[] }).jobs || []);
      if (rRes.ok) setReports(((await rRes.json()) as { reports?: AdminReport[] }).reports || []);
      if (sRes.ok) setSupport(((await sRes.json()) as { threads?: AdminSupportThread[] }).threads || []);
      if (auRes.ok) setAudit(((await auRes.json()) as { logs?: AdminAuditEntry[] }).logs || []);
      const modRes = await apiFetch("moderation").catch(() => null);
      if (modRes && modRes.ok) {
        setModerationItems(((await modRes.json()) as { items?: AdminModerationItem[] }).items || []);
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (gate === "live") {
      loadLiveOverview();
    }
  }, [gate, loadLiveOverview]);

  // Load revenue when tab/range/rate changes
  useEffect(() => {
    if (gate === "demo") {
      setRevenue(makeDemoRevenue(revRange, appleRate));
      return;
    }
    if (gate !== "live" || tab !== "revenue") return;
    let alive = true;
    (async () => {
      try {
        const res = await apiFetch(`revenue?range=${revRange}&appleRate=${appleRate}`);
        if (!alive) return;
        if (res.ok) {
          setRevDegraded(false);
          setRevenue((await res.json()) as RevenueReport);
        } else {
          setRevDegraded(true);
          setRevenue({
            range: revRange,
            days: 30,
            appleRatePercent: appleRate,
            services: {
              jobsCount: jobs.length,
              grossVolumeOre: overview.kpis.gmvMonthOre,
              platformFeeOre: overview.kpis.feeMonthOre,
              refundedOre: 0,
              refundedFeeOre: 0,
              stripeFeeOre: 0,
              stripeFeeSource: "unavailable",
              appleFeeOre: 0,
              netRevenueOre: overview.kpis.feeMonthOre,
            },
            guldram: {
              purchasesCount: 0,
              iosCount: 0,
              webCount: 0,
              grossOre: 0,
              iosGrossOre: 0,
              webGrossOre: 0,
              appleFeeOre: 0,
              appleFeeEstimated: true,
              stripeFeeOre: 0,
              netRevenueOre: 0,
            },
            totalNetRevenueOre: overview.kpis.feeMonthOre,
            series: [{ label: "Nu", serviceNetOre: overview.kpis.feeMonthOre, guldramNetOre: 0 }],
          });
        }
      } catch {
        if (alive) setRevDegraded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [gate, tab, revRange, appleRate, apiFetch, jobs.length, overview.kpis.feeMonthOre, overview.kpis.gmvMonthOre]);

  // Load DAC7 when tab/year/reveal changes
  useEffect(() => {
    if (gate === "demo") {
      setDac7({
        ...DEMO_DAC7,
        year: dac7Year,
        deadline: `${dac7Year + 1}-01-31`,
        sellers: DEMO_DAC7.sellers.map((s) => ({
          ...s,
          nationalId: dac7Reveal && s.sellerType === "individual" ? s.dob.replace(/-/g, "") + "-4812" : "",
        })),
      });
      return;
    }
    if (gate !== "live" || tab !== "dac7") return;
    let alive = true;
    (async () => {
      try {
        const res = await apiFetch(`dac7?year=${dac7Year}&reveal=${dac7Reveal ? "1" : "0"}`);
        if (!alive) return;
        if (res.ok) {
          setDac7Degraded(false);
          setDac7((await res.json()) as Dac7Report);
        } else {
          setDac7Degraded(true);
          setDac7({
            year: dac7Year,
            formType: "KU90",
            legalBasis: "Lag (2022:1681)",
            deadline: `${dac7Year + 1}-01-31`,
            summary: { sellerCount: 0, completeCount: 0, missingDataCount: 0, totalConsiderationOre: 0, totalActivities: 0, totalFeesOre: 0 },
            sellers: [],
          });
        }
      } catch {
        if (alive) setDac7Degraded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [gate, tab, dac7Year, dac7Reveal, apiFetch]);

  // Global search
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSearchResults({ users: [], jobs: [] });
      return;
    }
    if (gate === "demo") {
      const low = q.toLowerCase();
      setSearchResults({
        users: users.filter((u) => [u.uid, u.displayName, u.email, u.phone, u.orgNumber, u.city].join(" ").toLowerCase().includes(low)),
        jobs: jobs.filter((j) => [j.id, j.title, j.category, j.paymentIntentId].join(" ").toLowerCase().includes(low)),
      });
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(`search?q=${encodeURIComponent(q)}`);
        if (res.ok) {
          setSearchResults((await res.json()) as { users: AdminUser[]; jobs: AdminJob[] });
          return;
        }
        const uRes = await apiFetch(`users?q=${encodeURIComponent(q)}`);
        if (uRes.ok) {
          const body = (await uRes.json()) as { users?: AdminUser[] };
          setSearchResults({ users: body.users || [], jobs: [] });
        }
      } catch {
        // ignore search errors
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query, gate, users, jobs, apiFetch]);

  // Open user detail + investigation
  const openUser = useCallback(
    async (uid: string) => {
      setSelectedUid(uid);
      setTab("users");
      setSearchFocused(false);
      setQuery("");
      if (gate === "demo") {
        const found = users.find((u) => u.uid === uid) || users[0];
        setPickedUser(found);
        setInvestigation(
          DEMO_INVESTIGATION[uid] || {
            linkedAccounts: [],
            chats: [{ id: "chat_101", jobId: "job_101", peerId: "u_ada", peerName: "Ada Lindholm", lastMessagePreview: "Tack!", updatedAt: "2026-12-30T13:15:00Z" }],
            customerJobs: jobs.filter((j) => j.ownerId === uid),
            workerJobs: jobs.filter((j) => j.workerId === uid),
            timeline: [{ kind: "account", title: "Konto skapat", detail: found.email, at: found.createdAt }],
          },
        );
        return;
      }
      const existing = users.find((u) => u.uid === uid) || null;
      setPickedUser(existing);
      setInvestigation(null);
      try {
        const [uRes, tRes] = await Promise.all([apiFetch(`users/${encodeURIComponent(uid)}`), apiFetch(`users/${encodeURIComponent(uid)}/timeline`)]);
        if (uRes.ok) {
          const body = (await uRes.json()) as { user?: AdminUser };
          if (body.user) setPickedUser(body.user);
        }
        if (tRes.ok) {
          setInvestigation((await tRes.json()) as UserInvestigation);
        } else {
          setInvestigation({
            linkedAccounts: [],
            chats: [],
            customerJobs: jobs.filter((j) => j.ownerId === uid),
            workerJobs: jobs.filter((j) => j.workerId === uid),
            timeline: [],
          });
        }
      } catch {
        showToast("Kunde inte hämta användardata");
      }
    },
    [gate, users, jobs, apiFetch, showToast],
  );

  const handleRevealUserId = async (uid: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setPickedUser((u) => (u ? { ...u, nationalId: (u.dob || "1992-04-18").replace(/-/g, "") + "-4812" } : u));
      showToast("Loggat i granskningslogg");
      return;
    }
    const res = await apiFetch(`users/${encodeURIComponent(uid)}?reveal=1`);
    if (res.ok) {
      const body = (await res.json()) as { user?: AdminUser };
      if (!body.user) throw new Error("Kunde inte visa ID");
      setPickedUser(body.user);
      showToast("ID visat (loggat)");
    } else {
      throw new Error("Kunde inte visa ID");
    }
  };

  const handleAckAlert = async (id: string, status: "acked" | "resolved") => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setOverview((prev) => ({
        ...prev,
        alerts: prev.alerts.filter((a) => a.id !== id),
        counts: { ...prev.counts, alertsOpen: Math.max(0, prev.counts.alertsOpen - 1), alertsCritical: prev.alerts.filter((a) => a.id !== id && a.severity === "critical").length },
      }));
      showToast("Larm markerat löst");
      return;
    }
    const res = await apiFetch(`alerts/${encodeURIComponent(id)}/ack`, {
      method: "POST",
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      setOverview((prev) => {
        const remaining = prev.alerts.filter((a) => a.id !== id);
        return { ...prev, alerts: remaining, counts: { ...prev.counts, alertsOpen: remaining.length, alertsCritical: remaining.filter((a) => a.severity === "critical").length } };
      });
      showToast("Larm uppdaterat");
    } else {
      throw new Error("Kunde inte uppdatera larmet");
    }
  };

  const handleBlockUser = async (uid: string, mode: "block" | "suspend", reason: string) => {
    assertAdminConfirmed();
    const nextStatus = mode === "block" ? "blocked" : "suspended";
    if (gate === "demo") {
      setUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, status: nextStatus, statusReason: reason } : u)));
      setPickedUser((u) => (u && u.uid === uid ? { ...u, status: nextStatus, statusReason: reason } : u));
      showToast(mode === "block" ? "Konto spärrat" : "Konto pausat");
      return;
    }
    const res = await apiFetch(`users/${encodeURIComponent(uid)}/suspend`, {
      method: "POST",
      body: JSON.stringify({ mode, reason }),
    });
    if (!res.ok) throw new Error("Kunde inte uppdatera konto");
    setUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, status: nextStatus, statusReason: reason } : u)));
    setPickedUser((u) => (u && u.uid === uid ? { ...u, status: nextStatus, statusReason: reason } : u));
    showToast(mode === "block" ? "Konto spärrat" : "Konto pausat");
  };

  const handleUnsuspendUser = async (uid: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, status: "active", statusReason: "" } : u)));
      setPickedUser((u) => (u && u.uid === uid ? { ...u, status: "active", statusReason: "" } : u));
      showToast("Konto aktiverat");
      return;
    }
    const res = await apiFetch(`users/${encodeURIComponent(uid)}/unsuspend`, { method: "POST" });
    if (!res.ok) throw new Error("Kunde inte aktivera konto");
    setUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, status: "active", statusReason: "" } : u)));
    setPickedUser((u) => (u && u.uid === uid ? { ...u, status: "active", statusReason: "" } : u));
    showToast("Konto aktiverat");
  };

  const handleRefundJob = async (job: AdminJob, amountSek: number, reason: string) => {
    assertAdminConfirmed();
    const amountOre = Math.round(amountSek * 100);
    if (gate === "demo") {
      setJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, refundedOre: (j.refundedOre || 0) + amountOre } : j)));
      showToast(`Återbetalade ${amountSek} kr`);
      return;
    }
    const res = await apiFetch(`payments/${encodeURIComponent(job.paymentIntentId || "")}/refund`, {
      method: "POST",
      body: JSON.stringify({ jobId: job.id, amountOre, reason }),
    });
    if (!res.ok) throw new Error("Återbetalning misslyckades");
    showToast(`Återbetalade ${amountSek} kr`);
    loadLiveOverview();
  };

  const handleCancelJob = async (job: AdminJob, reason: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, status: "cancelled" } : j)));
      showToast("Uppdrag avbokat");
      return;
    }
    const res = await apiFetch(`jobs/${encodeURIComponent(job.id)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason, refund: true }),
    });
    if (!res.ok) throw new Error("Kunde inte avboka");
    showToast("Uppdrag avbokat");
    loadLiveOverview();
  };

  const handleRetryPayout = async (job: AdminJob, reason: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, payoutStatus: "paid" } : j)));
      showToast("Utbetalning skickad");
      return;
    }
    const res = await apiFetch(`jobs/${encodeURIComponent(job.id)}/retry-payout`, { method: "POST", body: JSON.stringify({ reason }) });
    if (!res.ok) throw new Error("Utbetalning misslyckades");
    showToast("Utbetalning körd");
    loadLiveOverview();
  };

  const handleOpenChat = async (chatId: string, title: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setChatModal({ open: true, title, messages: DEMO_CHAT_MESSAGES, highlightUid: selectedUid || undefined });
      return;
    }
    const res = await apiFetch(`chats/${encodeURIComponent(chatId)}/messages`);
    if (res.ok) {
      const body = (await res.json()) as { messages?: AdminChatMessage[] };
      setChatModal({ open: true, title, messages: body.messages || [], highlightUid: selectedUid || undefined });
    } else {
      throw new Error("Kunde inte hämta chatten");
    }
  };

  const requestOpenChat = (chatId: string, title: string) => {
    confirm({
      title: "Läs chatt", tone: "warn", icon: "chat",
      facts: [{ kind: "user", value: title }],
      confirmLabel: "Läs chatt", successMessage: "Chatt öppnad",
      onConfirm: () => handleOpenChat(chatId, title),
    });
  };

  const triggerDownload = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCase = async (uid: string, format: "json" | "csv") => {
    assertAdminConfirmed();
    if (gate === "demo") {
      const payload = { user: pickedUser, investigation };
      triggerDownload(`velio-case-${uid}.${format}`, format === "json" ? JSON.stringify(payload, null, 2) : "Typ;Titel\r\nKonto;" + (pickedUser?.displayName || uid), format === "json" ? "application/json" : "text/csv;charset=utf-8");
      showToast(`Ärende exporterat (${format.toUpperCase()})`);
      return;
    }
    const res = await apiFetch(`users/${encodeURIComponent(uid)}/export?format=${format}`);
    if (!res.ok) {
      throw new Error("Export väntar på serveruppdatering");
    }
    const text = await res.text();
    triggerDownload(`velio-case-${uid}.${format}`, text, format === "json" ? "application/json" : "text/csv;charset=utf-8");
    showToast("Ärende exporterat (loggat)");
  };

  const handleExportDac7Csv = async () => {
    assertAdminConfirmed();
    if (gate === "demo") {
      const rows = [
        "203_Inkomstar;570_Spec;215_ID;Namn;Totalt_SEK;Saknas",
        ...dac7.sellers.map((s) => [dac7.year, s.specNo, s.orgNumber || s.nationalId || s.nationalIdMasked, s.displayName, (s.totalConsiderationOre / 100).toFixed(2), s.missingFields.join(", ")].join(";")),
      ].join("\r\n");
      triggerDownload(`velio-dac7-ku90-${dac7Year}.csv`, "\uFEFF" + rows, "text/csv;charset=utf-8");
      showToast("DAC7 CSV nedladdad");
      return;
    }
    const res = await apiFetch(`dac7?year=${dac7Year}&format=csv&reveal=${dac7Reveal ? "1" : "0"}`);
    if (!res.ok) {
      throw new Error("DAC7 export väntar på serveruppdatering");
    }
    const csv = await res.text();
    triggerDownload(`velio-dac7-ku90-${dac7Year}.csv`, csv, "text/csv;charset=utf-8");
    showToast("DAC7 CSV nedladdad (loggat)");
  };

  const handleResolveReport = async (id: string, status: "resolved" | "dismissed", note: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setReports((prev) => prev.map((r) => (r.id === id ? { ...r, status, resolutionNote: note } : r)));
      showToast("Rapport uppdaterad");
      return;
    }
    const res = await apiFetch(`reports/${encodeURIComponent(id)}/resolve`, {
      method: "POST",
      body: JSON.stringify({ status, note }),
    });
    if (!res.ok) throw new Error("Kunde inte uppdatera rapport");
    setReports((prev) => prev.map((r) => (r.id === id ? { ...r, status, resolutionNote: note } : r)));
    showToast("Rapport uppdaterad");
  };

  const handleReplySupport = async (id: string, text: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setSupport((prev) => prev.map((s) => (s.id === id ? { ...s, lastMessagePreview: text } : s)));
      showToast("Svar skickat");
      return;
    }
    const res = await apiFetch(`support/${encodeURIComponent(id)}/messages`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
    if (!res.ok) throw new Error("Kunde inte skicka svaret");
    showToast("Svar skickat");
  };

  const handleCloseSupport = async (id: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setSupport((prev) => prev.map((s) => (s.id === id ? { ...s, status: "closed" } : s)));
      showToast("Tråd stängd");
      return;
    }
    const res = await apiFetch(`support/${encodeURIComponent(id)}/close`, { method: "POST" });
    if (res.ok) {
      setSupport((prev) => prev.map((s) => (s.id === id ? { ...s, status: "closed" } : s)));
      showToast("Tråd stängd");
    } else {
      throw new Error("Kunde inte stänga ärendet");
    }
  };

  const handleApproveModeration = async (id: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setModerationItems((prev) => prev.map((it) => (it.id === id ? { ...it, status: "approved" } : it)));
      showToast("Innehåll godkänt");
      return;
    }
    const res = await apiFetch(`moderation/${encodeURIComponent(id)}/approve`, { method: "POST" });
    if (!res.ok) throw new Error("Kunde inte godkänna");
    setModerationItems((prev) => prev.map((it) => (it.id === id ? { ...it, status: "approved" } : it)));
    showToast("Innehåll godkänt");
  };

  const handleRejectModeration = async (id: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setModerationItems((prev) => prev.map((it) => (it.id === id ? { ...it, status: "rejected" } : it)));
      showToast("Innehåll avvisat");
      return;
    }
    const res = await apiFetch(`moderation/${encodeURIComponent(id)}/reject`, { method: "POST" });
    if (!res.ok) throw new Error("Kunde inte avvisa");
    setModerationItems((prev) => prev.map((it) => (it.id === id ? { ...it, status: "rejected" } : it)));
    showToast("Innehåll avvisat");
  };

  const handleBlockModerationUser = async (id: string) => {
    assertAdminConfirmed();
    if (gate === "demo") {
      setModerationItems((prev) => prev.map((it) => (it.id === id ? { ...it, status: "rejected" } : it)));
      showToast("Användare blockerad");
      return;
    }
    const res = await apiFetch(`moderation/${encodeURIComponent(id)}/block-user`, { method: "POST", body: JSON.stringify({}) });
    if (!res.ok) throw new Error("Kunde inte blockera användaren");
    setModerationItems((prev) => prev.map((it) => (it.id === id ? { ...it, status: "rejected" } : it)));
    showToast("Användare blockerad");
  };

  const moderationBadge = useMemo(
    () => moderationItems.filter((it) => it.status === "pending" || it.status === "blocked").length,
    [moderationItems],
  );

  const moreBadge = useMemo(
    () => reports.filter((r) => r.status === "open").length + support.filter((s) => s.status !== "closed").length,
    [reports, support],
  );

  if (gate === "check") {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#F5F6F8]">
        <div className="text-center">
          <p className="font-serif text-[1.75rem] tracking-[0.24em] text-[#111111]">VELIO</p>
          <p className="mt-2 text-[0.75rem] font-semibold uppercase tracking-widest text-[#6B7280]">Admin</p>
        </div>
      </div>
    );
  }

  if (gate === "denied") {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#F5F6F8] px-6 text-center">
        <div className="max-w-xs">
          <p className="font-serif text-[1.75rem] tracking-[0.24em] text-[#111111]">VELIO</p>
          <h1 className="mt-4 text-[1.375rem] font-extrabold text-[#111111]">Ingen behörighet</h1>
          <p className="mt-1.5 text-[0.875rem] text-[#6B7280]">Logga in med ditt adminkonto.</p>
          <a href="/?app=1" className="mt-5 inline-flex h-11 items-center rounded-full bg-[#111111] px-6 text-[0.9375rem] font-bold text-white">
            Till VELIO
          </a>
        </div>
      </div>
    );
  }

  const navItems: { id: AdminTab; label: string; icon: typeof LayoutGrid; badge?: number }[] = [
    { id: "hem", label: "Hem", icon: LayoutGrid, badge: overview.counts.alertsCritical },
    { id: "granska", label: "Granska", icon: ShieldCheck, badge: moderationBadge },
    { id: "users", label: "Sök", icon: Users },
    { id: "revenue", label: "Intäkter", icon: TrendingUp },
    { id: "dac7", label: "DAC7", icon: FileSpreadsheet },
    { id: "more", label: "Mer", icon: ShieldAlert, badge: moreBadge },
  ];

  return (
    <div className="min-h-dvh w-full max-w-full overflow-x-hidden bg-[#F5F6F8] pb-24 text-[#111111]">
      <AdminDetails
        demo={gate === "demo"}
        apiFetch={apiFetch}
        jobs={jobs}
        users={users}
        alerts={overview.alerts || []}
        reports={reports}
        support={support}
        revision={String(detailRevision)}
        onUser={(uid) => void openUser(uid)}
        onChat={requestOpenChat}
        onJobChat={async (job) => {
          confirm({
            title: "Läs chatt", tone: "warn", icon: "chat",
            facts: [{ kind: "job", value: job.title }],
            confirmLabel: "Läs chatt",
            onConfirm: async () => {
              assertAdminConfirmed();
              const res = await apiFetch("jobs/" + encodeURIComponent(job.id) + "/chat");
              if (!res.ok) throw new Error("Kunde inte hämta chatten");
              const body = (await res.json()) as { messages?: AdminChatMessage[] };
              if (!body.messages?.length) {
                showToast("Ingen chatt");
                return;
              }
              setChatModal({ open: true, title: job.title, messages: body.messages, highlightUid: job.ownerId });
              showToast("Chatt öppnad");
            },
          });
        }}
        onConfirm={confirm}
        onRefund={async (job, sek, reason) => { await handleRefundJob(job, sek, reason); setDetailRevision((n) => n + 1); }}
        onCancel={async (job, reason) => { await handleCancelJob(job, reason); setDetailRevision((n) => n + 1); }}
        onRetry={async (job, reason) => { await handleRetryPayout(job, reason); setDetailRevision((n) => n + 1); }}
        onResolveAlert={(id) => handleAckAlert(id, "resolved")}
        onMore={(sub) => { setSelectedUid(null); setTab("more"); setMoreSub(sub); }}
        escapeBlocked={Boolean(confirmOpen || infoSheet || chatModal.open)}
      >
      {/* Sticky Top Header + Global Search */}
      <header className="sticky top-0 z-30 border-b border-[#E8EAEE] bg-white/95 backdrop-blur-md">
        <div className="mx-auto w-full max-w-lg px-4 pt-3 pb-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-serif text-[1.35rem] leading-none tracking-[0.22em] text-[#111111]">VELIO</span>
              <span className="rounded-full bg-[#111111] px-2 py-0.5 text-[0.6875rem] font-bold uppercase tracking-wider text-white">
                Admin
              </span>
            </div>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.75rem] font-bold ${gate === "live" ? "bg-[#E8F8EE] text-[#15803D]" : "bg-[#EDF2FF] text-[#0052FF]"}`}>
              <span className={`size-1.5 rounded-full ${gate === "live" ? "bg-[#15803D]" : "bg-[#0052FF]"}`} />
              {gate === "live" ? "Live" : "Demo"}
            </span>
          </div>

          {/* Sticky global search */}
          <div className="relative mt-2.5">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              value={query}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Sök namn, e-post, tel, org.nr, jobb..."
              aria-label="Global sökning"
              className="h-10 w-full rounded-2xl border border-[#E5E7EB] bg-[#F7F8FA] pr-9 pl-10 text-[0.875rem] font-medium text-[#111111] outline-none transition focus:border-[#111111] focus:bg-white"
            />
            {query ? (
              <button
                type="button"
                aria-label="Rensa sökning"
                onClick={() => {
                  setQuery("");
                  setSearchFocused(false);
                }}
                className="absolute top-1/2 right-2.5 grid size-6 -translate-y-1/2 place-items-center rounded-full bg-[#E5E7EB] text-[#111111]"
              >
                <X className="size-3.5" />
              </button>
            ) : null}

            {/* Instant search overlay */}
            {searchFocused && query.trim().length > 0 ? (
              <div className="absolute right-0 left-0 z-40 mt-1.5 max-h-72 overflow-y-auto rounded-2xl border border-[#E5E7EB] bg-white p-2 shadow-xl">
                {searchResults.users.length === 0 && searchResults.jobs.length === 0 ? (
                  <p className="p-3 text-center text-[0.8125rem] text-[#6B7280]">Inga träffar</p>
                ) : (
                  <div className="space-y-1">
                    {searchResults.users.map((u) => (
                      <button
                        key={u.uid}
                        type="button"
                        onClick={() => openUser(u.uid)}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-[#F7F8FA]"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[0.875rem] font-bold text-[#111111]">{u.displayName || u.email}</p>
                          <p className="truncate text-[0.75rem] text-[#6B7280]">{u.phone || u.email}</p>
                        </div>
                        <span className="shrink-0 rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[0.6875rem] font-semibold text-[#4B5563]">Konto</span>
                      </button>
                    ))}
                    {searchResults.jobs.map((j) => (
                      <SearchJobResult
                        key={j.id}
                        job={jobs.find((x) => x.id === j.id) || j}
                        onOpen={() => { setSearchFocused(false); setQuery(""); }}
                      />
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-lg px-4 pt-4">
        {loading ? (
          <SkeletonCards count={4} />
        ) : (
          <>
            {tab === "hem" ? (
              <HomeSection
                overview={overview}
                users={users}
                jobs={jobs}
                onOpenTab={(nextTab, sub) => {
                  setSelectedUid(null);
                  setTab(nextTab);
                  if (sub) setMoreSub(sub);
                }}
              />
            ) : null}

            {tab === "granska" ? (
              <ModerationSection
                items={moderationItems}
                onApprove={handleApproveModeration}
                onReject={handleRejectModeration}
                onBlockUser={handleBlockModerationUser}
                onOpenUser={openUser}
                onConfirm={confirm}
              />
            ) : null}

            {tab === "users" ? (
              selectedUid && pickedUser ? (
                <UserDetailView
                  user={pickedUser}
                  investigation={investigation}
                  users={users}
                  allJobs={jobs}
                  reports={reports}
                  onBack={() => setSelectedUid(null)}
                  onRevealId={handleRevealUserId}
                  onConfirm={confirm}
                  onOpenChat={requestOpenChat}
                  onExportCase={handleExportCase}
                  onSelectUser={openUser}
                  onBlockUser={handleBlockUser}
                  onUnsuspendUser={handleUnsuspendUser}
                />
              ) : (
                <div className="space-y-5">
                  <CountyRegistrations load={() => apiFetch("registrations/by-county")} />
                  <UsersSection users={users} onSelectUser={openUser} />
                </div>
              )
            ) : null}

            {tab === "revenue" ? (
              <RevenueSection
                revenue={revenue}
                range={revRange}
                appleRate={appleRate}
                onChangeRange={setRevRange}
                onChangeAppleRate={setAppleRate}
                onOpenInfo={(title, items) => setInfoSheet({ title, items })}
                degraded={revDegraded}
              />
            ) : null}

            {tab === "dac7" ? (
              <Dac7Section
                report={dac7}
                year={dac7Year}
                revealed={dac7Reveal}
                onChangeYear={(year) => {
                  approveDac7Reveal(false);
                  setDac7Reveal(false);
                  setDac7((prev) => ({ ...prev, sellers: prev.sellers.map((s) => ({ ...s, nationalId: "" })) }));
                  setDac7Year(year);
                }}
                onToggleReveal={() => {
                  if (dac7Reveal) {
                    approveDac7Reveal(false);
                    setDac7Reveal(false);
                    setDac7((prev) => ({ ...prev, sellers: prev.sellers.map((s) => ({ ...s, nationalId: "" })) }));
                    return;
                  }
                  confirm({
                    title: "Visa personnummer", tone: "warn", icon: "reveal",
                    facts: [
                      { kind: "date", value: "DAC7 · " + dac7Year },
                      { kind: "user", value: dac7.sellers.length + " säljare" },
                    ],
                    confirmLabel: "Visa ID", successMessage: "ID visas",
                    onConfirm: () => {
                      approveDac7Reveal(true);
                      setDac7Reveal(true);
                    },
                  });
                }}
                onExportCsv={() => confirm({
                  title: "Exportera DAC7", tone: "warn", icon: "download",
                  facts: [
                    { kind: "file", value: "CSV · " + dac7Year },
                    { kind: "user", value: dac7.sellers.length + " säljare" },
                    { kind: "info", value: dac7Reveal ? "Med personnummer" : "Dolda personnummer" },
                  ],
                  confirmLabel: "Exportera CSV",
                  onConfirm: () => handleExportDac7Csv(),
                })}
                onOpenInfo={(title, items) => setInfoSheet({ title, items })}
                degraded={dac7Degraded}
              />
            ) : null}

            {tab === "more" ? (
              <MoreSection
                subTab={moreSub}
                users={users}
                onChangeSubTab={setMoreSub}
                reports={reports}
                support={support}
                jobs={jobs}
                audit={audit}
                onResolveReport={handleResolveReport}
                onReplySupport={handleReplySupport}
                onCloseSupport={handleCloseSupport}
                onOpenUser={openUser}
                onConfirm={confirm}
              />
            ) : null}
          </>
        )}
      </main>

      {/* Fixed Bottom Tab Bar */}
      <nav
        aria-label="Admin navigation"
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-[#E8EAEE] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
      >
        <div className="mx-auto grid max-w-lg grid-cols-6">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  if (item.id !== "users") setSelectedUid(null);
                }}
                className={`relative flex h-14 flex-col items-center justify-center gap-0.5 text-[0.6875rem] font-bold transition ${active ? "text-[#1F3D2B]" : "text-[#8B919A]"}`}
              >
                <div className="relative">
                  <Icon className={`size-5 ${active ? "stroke-[2.4]" : "stroke-[1.9]"}`} />
                  {item.badge && item.badge > 0 ? (
                    <span className="absolute -top-1 -right-2 grid min-w-[16px] place-items-center rounded-full bg-[#DC2626] px-1 text-[0.625rem] font-extrabold text-white">
                      {item.badge}
                    </span>
                  ) : null}
                </div>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      </AdminDetails>

      {/* Toast */}
      {toast ? (
        <div className="fixed bottom-20 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-[#111111] px-4 py-2 text-[0.8125rem] font-bold text-white shadow-lg">
          {toast}
        </div>
      ) : null}

      {/* Sheets & Modals */}
      <InfoSheet open={Boolean(infoSheet)} title={infoSheet?.title || ""} items={infoSheet?.items || []} onClose={() => setInfoSheet(null)} />
      <ChatViewerModal
        open={chatModal.open}
        title={chatModal.title}
        messages={chatModal.messages}
        highlightUid={chatModal.highlightUid}
        onClose={() => setChatModal((m) => ({ ...m, open: false }))}
      />
    </div>
  );
}
