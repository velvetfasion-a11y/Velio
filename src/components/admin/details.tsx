"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, Briefcase, Calendar, Check, ChevronRight, Clock, CreditCard,
  Flag, Headphones, MapPin, MessageSquare, RefreshCw, RotateCcw, Tag, User, Wallet, X, XCircle,
} from "lucide-react";
import {
  DEMO_USERS, kr, type AdminAlert, type AdminChatSummary, type AdminJob, type AdminPerson,
  type AdminReport, type AdminSupportThread, type AdminUser,
} from "./types";
import { StatusPill, type ConfirmActionConfig } from "./ui";
import { DetailContext, adminDate, adminPrice, adminStatus, alertView, imageSrc, inferAlertLinks, reportLabel, useDetailNav } from "./detail-nav";

export type FetchAdmin = (path: string, init?: RequestInit) => Promise<Response>;

interface Offer { id: string; workerId: string; name?: string; amount: number; status: string; message?: string; createdAt?: string | null }
interface ReportInfo { id: string; reason?: string; details?: string; status?: string; reporterId?: string; targetId?: string; createdAt?: string | null }
interface JobDetail {
  detail: boolean;
  job: AdminJob;
  customer: AdminPerson | null;
  helper: AdminPerson | null;
  address: string;
  area: string;
  schedule: string;
  photos: string[];
  timeline: { label: string; at: string | null; tone: string; detail?: string }[];
  offers: Offer[];
  chats: AdminChatSummary[];
  reports: ReportInfo[];
}
type View =
  | { kind: "job"; id: string; seed?: AdminJob }
  | { kind: "alert"; alert: AdminAlert }
  | { kind: "critical" }
  | { kind: "reports" }
  | { kind: "support" }
  | { kind: "all" }
  | { kind: "resolved" };

export interface DetailProps {
  children: ReactNode;
  demo: boolean;
  apiFetch: FetchAdmin;
  jobs: AdminJob[];
  users: AdminUser[];
  alerts: AdminAlert[];
  reports: AdminReport[];
  support: AdminSupportThread[];
  revision: string;
  onUser: (uid: string) => void;
  onChat: (chatId: string, title: string) => void;
  onJobChat: (job: AdminJob) => Promise<void>;
  onConfirm: (cfg: ConfirmActionConfig) => void;
  onRefund: (job: AdminJob, sek: number, reason: string) => Promise<void>;
  onCancel: (job: AdminJob, reason: string) => Promise<void>;
  onRetry: (job: AdminJob, reason: string) => Promise<void>;
  onResolveAlert: (id: string) => Promise<void>;
  onMore: (sub: "reports" | "support") => void;
  escapeBlocked: boolean;
}

const demoPhoto = "data:image/png;base64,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";

function personFrom(u: AdminUser | null | undefined, uid?: string): AdminPerson | null {
  if (!uid) return null;
  return { uid, name: u?.displayName || u?.verifiedName || u?.companyName || u?.email || "Användare", email: u?.email || "", phone: u?.phone || "", avatar: "", status: u?.status };
}

export function paymentLabel(s?: string, paid?: boolean): { label: string; tone: "ok" | "warn" | "danger" | "info" | "neutral" } {
  if (s === "succeeded" || (!s && paid)) return { label: "Betalt", tone: "ok" };
  if (s === "failed") return { label: "Betalning misslyckad", tone: "danger" };
  if (s === "refunded") return { label: "Återbetalt", tone: "warn" };
  if (s === "partially_refunded") return { label: "Delvis återbetalt", tone: "warn" };
  if (s === "processing") return { label: "Betalning pågår", tone: "warn" };
  if (s === "disputed") return { label: "Bestridd", tone: "danger" };
  if (s === "canceled" || s === "cancelled") return { label: "Betalning avbruten", tone: "neutral" };
  return { label: "Obetalt", tone: "neutral" };
}
function payoutLabel(s?: string): string {
  const m: Record<string, string> = {
    paid: "Utbetalt", transferred: "Utbetalt", completed: "Utbetalt", failed: "Utbetalning misslyckad",
    scheduled: "Utbetalning planerad", on_hold: "Utbetalning pausad", canceled: "Utbetalning avbruten",
    cancelled: "Utbetalning avbruten", reversed: "Utbetalning återförd", pending: "Utbetalning väntar",
  };
  return m[s || ""] || (s && s !== "none" ? s : "");
}

function Avatar({ person, size = "size-11" }: { person: AdminPerson | null; size?: string }) {
  const [failed, setFailed] = useState("");
  const src = imageSrc(person?.avatar);
  if (src && failed !== src) {
    return <img src={src} alt="" onError={() => setFailed(src)} className={size + " shrink-0 rounded-full object-cover"} />;
  }
  return <span className={size + " grid shrink-0 place-items-center rounded-full bg-[#111111] text-[0.9375rem] font-bold text-white"}>{(person?.name || "?").slice(0, 1).toUpperCase()}</span>;
}

function PersonCard({ person, role, onUser }: { person: AdminPerson; role: string; onUser: (uid: string) => void }) {
  return (
    <button type="button" onClick={() => onUser(person.uid)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-[#E8EAEE] bg-white p-3 text-left transition active:scale-[0.99]">
      <Avatar person={person} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[0.9375rem] font-bold">{person.name}</span>
          {role ? <span className="shrink-0 rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[0.6875rem] font-semibold text-[#4B5563]">{role}</span> : null}
        </span>
        {person.email ? <span className="block truncate text-[0.75rem] text-[#5B6168]">{person.email}</span> : null}
        {person.phone ? <span className="block truncate text-[0.75rem] text-[#5B6168]">{person.phone}</span> : null}
      </span>
      <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
    </button>
  );
}

export function AlertCard({ alert, users, jobs, onOpen }: { alert: AdminAlert; users?: AdminUser[]; jobs?: AdminJob[]; onOpen: () => void }) {
  const v = alertView(alert);
  const links = inferAlertLinks(alert);
  const person = alert.people?.find((p) => p.uid === links.userId) || alert.people?.[0];
  const name = person?.name || users?.find((u) => u.uid === links.userId)?.displayName || "";
  const jobTitle = alert.jobTitle || jobs?.find((j) => j.id === links.jobId)?.title || "";
  const who = [name, jobTitle].filter(Boolean).join(" · ");
  const Icon = v.Icon;
  return (
    <button type="button" onClick={onOpen} className={"flex w-full items-center gap-3 rounded-2xl border border-[#E8EAEE] border-l-4 bg-white p-3 text-left transition active:scale-[0.99] " + v.colors.border}>
      <span className={"grid size-10 shrink-0 place-items-center rounded-xl " + v.colors.box + " " + v.colors.text}><Icon className="size-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[0.9375rem] font-bold text-[#111111]">{v.reason}</span>
        {who ? <span className="mt-0.5 block truncate text-[0.75rem] font-medium text-[#4B5563]">{who}</span> : v.detail ? <span className="mt-0.5 block truncate text-[0.75rem] text-[#5B6168]">{v.detail}</span> : null}
        <span className="mt-0.5 block text-[0.6875rem] text-[#6B7280]">{[v.sourceLabel, adminDate(alert.createdAt)].filter(Boolean).join(" · ")}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
    </button>
  );
}

function legacyJob(j: AdminJob, offers: Record<string, unknown>[], customer: AdminPerson | null, helper: AdminPerson | null): JobDetail {
  const os: Offer[] = offers.map((o) => ({
    id: String(o.id || ""), workerId: String(o.ownerId || ""), amount: Number(o.amount) || 0,
    status: String(o.status || "pending"), message: typeof o.message === "string" ? o.message : "",
    createdAt: adminIso(o.createdAt),
  }));
  const active = os.filter((o) => o.amount > 0 && (o.status === "accepted" || o.status === "pending"));
  const accepted = os.find((o) => o.status === "accepted");
  const events: [unknown, string, string][] = [
    [j.createdAt, "Skapat", "info"], [j.assignedAt, "Hjälpare tilldelad", "info"], [j.paidAt, "Betalt", "ok"],
    [j.workerCompletedAt, "Hjälparen klar", "ok"], [j.completedAt, "Klart", "ok"],
    [j.refundedAt, "Återbetalt", "warn"], [j.cancelledAt, "Avbokat", "danger"],
  ];
  const timeline = events.flatMap(([at, label, tone]) => {
    const iso = adminIso(at);
    return iso ? [{ label, at: iso, tone }] : [];
  }).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return {
    detail: false,
    job: {
      ...j,
      agreedOffer: accepted?.amount || j.agreedOffer || null,
      lowestOffer: active.length ? Math.min(...active.map((o) => o.amount)) : j.lowestOffer || null,
    },
    customer, helper,
    address: j.locationLabel || "",
    area: j.areaLabel || "",
    schedule: typeof j.schedule === "string" ? j.schedule : j.schedule?.when || [j.schedule?.date, j.schedule?.time].filter(Boolean).join(" · "),
    photos: [...(Array.isArray(j.photos) ? j.photos : []), ...(Array.isArray(j.images) ? j.images : [])].map(imageSrc).filter(Boolean),
    timeline, offers: os, chats: [], reports: [],
  };
}

function adminIso(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === "string" || typeof v === "number") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof v === "object") {
    const o = v as { seconds?: number; _seconds?: number };
    const s = o.seconds ?? o._seconds;
    if (typeof s === "number") return new Date(s * 1000).toISOString();
  }
  return null;
}

export function AdminDetails(props: DetailProps) {
  const { demo, apiFetch, jobs, users } = props;
  const [stack, setStack] = useState<View[]>([]);
  const view = stack[stack.length - 1];
  const [jobData, setJobData] = useState<JobDetail | null>(null);
  const [alertData, setAlertData] = useState<AdminAlert | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [photo, setPhoto] = useState("");
  const [resolved, setResolved] = useState<AdminAlert[]>([]);
  const [resolving, setResolving] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const close = () => { setStack([]); setPhoto(""); };
  const push = (v: View) => { setPhoto(""); setStack((s) => [...s, v]); };
  const openJob = (j: AdminJob | string) => push(typeof j === "string" ? { kind: "job", id: j, seed: jobs.find((x) => x.id === j) } : { kind: "job", id: j.id, seed: j });
  const openCritical = () => {
    const critical = props.alerts.filter((a) => a.severity === "critical");
    if (critical.length === 1) push({ kind: "alert", alert: critical[0] });
    else push({ kind: "critical" });
  };
  const nav = {
    openJob,
    openAlert: (alert: AdminAlert) => push({ kind: "alert", alert }),
    openCritical,
    openGroup: (g: "reports" | "support") => push({ kind: g }),
    openAllAlerts: () => push({ kind: "all" }),
    openResolved: () => push({ kind: "resolved" }),
  };

  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    if (!view) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [view]);

  useEffect(() => {
    if (!view) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || latest.current.escapeBlocked) return;
      if (photo) setPhoto("");
      else setStack((s) => s.slice(0, -1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [view, photo]);

  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [view]);

  useEffect(() => {
    if (!view) return;
    const want = view.kind === "resolved" || (view.kind === "critical" && !latest.current.alerts.some((a) => a.severity === "critical"));
    if (!want) return;
    let alive = true;
    if (demo) {
      setResolved([]);
      return;
    }
    setResolving(true);
    setError("");
    apiFetch("alerts?status=resolved")
      .then(async (r) => {
        if (!r.ok) throw new Error("Kunde inte hämta");
        const b = await r.json() as { alerts?: AdminAlert[] };
        if (alive) setResolved(b.alerts || []);
      })
      .catch(() => { if (alive) setError("Kunde inte hämta"); })
      .finally(() => { if (alive) setResolving(false); });
    return () => { alive = false; };
  }, [view, demo, apiFetch, retry]);

  useEffect(() => {
    if (!view || (view.kind !== "job" && view.kind !== "alert")) {
      setLoading(false);
      return;
    }
    let alive = true;
    const p = latest.current;
    setError("");
    setLoading(true);
    setJobData(null);
    setAlertData(null);

    const get = async (path: string) => {
      const r = await apiFetch(path);
      if (!r.ok) throw Object.assign(new Error(r.status === 404 ? "Finns inte" : "Kunde inte hämta"), { status: r.status });
      return r.json();
    };
    const fetchPerson = async (uid: string): Promise<AdminPerson | null> => {
      if (!uid) return null;
      try {
        const b = await get("users/" + encodeURIComponent(uid));
        const base = personFrom(b.user, uid);
        if (!base) return null;
        return {
          ...base,
          name: b.user?.displayName || b.profile?.displayName || b.business?.companyName || base.name,
          avatar: imageSrc(b.profile?.photoURL) || imageSrc(b.business?.photoURL),
        };
      } catch {
        return personFrom(p.users.find((u) => u.uid === uid), uid);
      }
    };

    (async () => {
      try {
        if (view.kind === "job") {
          if (demo) {
            const j = p.jobs.find((x) => x.id === view.id) || view.seed;
            if (!j) throw new Error("Finns inte");
            const list = demo ? DEMO_USERS : [];
            const d = legacyJob(j, [], personFrom(list.find((u) => u.uid === j.ownerId), j.ownerId), personFrom(list.find((u) => u.uid === j.workerId), j.workerId));
            d.detail = true;
            d.job = { ...d.job, description: j.id === "job_103" ? "Skotta uppfarten och gången fram till porten." : "Beskrivning av uppdraget." };
            d.address = "Sveavägen 24, Stockholm";
            d.area = "Stockholm";
            d.schedule = "30 dec, 16:00";
            d.photos = [demoPhoto, demoPhoto];
            if (j.workerId) d.timeline.splice(1, 0, { label: "Hjälpare tilldelad", at: j.createdAt || null, tone: "info" });
            d.chats = j.workerId ? [{ id: "chat_" + j.id.slice(4), jobId: j.id, peerName: d.helper?.name || "Chatt" }] : [];
            if (alive) setJobData(d);
            return;
          }
          const enc = encodeURIComponent(view.id);
          let result: JobDetail;
          try {
            result = await get("jobs/" + enc + "/detail") as JobDetail;
          } catch (e) {
            if ((e as { status?: number }).status !== 404) throw e;
            // Existing backend: assemble the same view from the older read endpoints.
            const b = await get("jobs/" + enc);
            const j = b.job as AdminJob;
            const [customer, helper] = await Promise.all([
              fetchPerson(j.ownerId || ""), fetchPerson(j.workerId || j.assignedWorkerId || ""),
            ]);
            result = legacyJob(j, Array.isArray(b.offers) ? b.offers : [], customer, helper);
          }
          if (alive) setJobData(result);
        } else {
          const a = view.alert;
          const links = inferAlertLinks(a);
          if (demo) {
            const j = p.jobs.find((x) => x.id === links.jobId);
            const ids = [...new Set([links.userId, j?.ownerId || "", j?.workerId || ""].filter(Boolean))];
            const people = ids.flatMap((id) => {
              const person = personFrom(DEMO_USERS.find((u) => u.uid === id), id);
              return person ? [{ ...person, role: id === j?.ownerId ? "Kund" : id === j?.workerId ? "Hjälpare" : "" }] : [];
            });
            if (alive) setAlertData({ ...a, ...links, people, jobTitle: j?.title || "", jobStatus: j?.status || "", paymentStatus: j?.paymentStatus || "", payoutStatus: j?.payoutStatus || "" });
            return;
          }
          try {
            const b = await get("alerts/" + encodeURIComponent(a.id));
            if (alive) setAlertData(b.alert as AdminAlert);
          } catch (e) {
            if ((e as { status?: number }).status !== 404) throw e;
            let j = p.jobs.find((x) => x.id === links.jobId);
            if (!j && links.jobId) {
              try { j = (await get("jobs/" + encodeURIComponent(links.jobId))).job as AdminJob; } catch { /* Keep the alert visible. */ }
            }
            const customerId = j?.ownerId || "";
            const helperId = j?.workerId || j?.assignedWorkerId || "";
            const report = p.reports.find((r) => r.jobId && r.jobId === links.jobId);
            const userId = links.userId || customerId || helperId;
            const ids = [...new Set([userId, customerId, helperId, report?.reporterId || ""].filter(Boolean))];
            const people = (await Promise.all(ids.map(async (id) => {
              const person = await fetchPerson(id);
              return person ? { ...person, role: [id === customerId ? "Kund" : "", id === helperId ? "Hjälpare" : "", report && id === report.reporterId ? "Anmälde" : ""].filter(Boolean).join(" · ") } : null;
            }))).filter((x): x is AdminPerson & { role: string } => Boolean(x));
            const fallback: AdminAlert = { ...a, jobId: links.jobId, userId, people, jobTitle: j?.title || "", jobStatus: j?.status || "", paymentStatus: j?.paymentStatus || "", payoutStatus: j?.payoutStatus || "" };
            if ((a.type === "problem_reported" || (a.type || "").includes("report")) && report) {
              const rb = report as AdminReport & { note?: string };
              fallback.reason = "Rapport: " + reportLabel(report.reason);
              fallback.detail = rb.note || report.details || a.body;
              fallback.source = "report";
              fallback.creatorId = report.reporterId;
              fallback.creatorName = people.find((x) => x.uid === report.reporterId)?.name || "";
            }
            if ((a.type || linksType(a)) === "connect_requirements" && userId) {
              try {
                const b = await get("users/" + encodeURIComponent(userId));
                fallback.connectState = b.user?.stripeAccountState || "none";
                fallback.connectRequirements = Array.isArray(b.user?.stripeRequirements) ? b.user.stripeRequirements.join(",") : "";
                fallback.relatedJobs = (Array.isArray(b.jobs) ? b.jobs : []).map((job: AdminJob) => ({ id: job.id, title: job.title, status: job.status, paymentStatus: job.paymentStatus || "" }));
              } catch {
                fallback.relatedJobs = p.jobs.filter((job) => job.ownerId === userId || job.workerId === userId).map((job) => ({ id: job.id, title: job.title, status: job.status, paymentStatus: job.paymentStatus || "" }));
              }
            }
            if (alive) setAlertData(fallback);
          }
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Kunde inte hämta");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [view, demo, apiFetch, props.revision, retry]);

  const goUser = (uid: string) => { close(); props.onUser(uid); window.scrollTo({ top: 0 }); };

  const sectionTitle = view?.kind === "job" ? "Uppdrag" : view?.kind === "all" ? "Larm" : view?.kind === "resolved" ? "Lösta larm" : view?.kind === "alert" ? "Larm" : view?.kind === "critical" ? "Akut" : view?.kind === "reports" ? "Rapporter" : "Support";

  const renderJob = () => {
    if (view?.kind !== "job") return null;
    const d = jobData;
    const j = d?.job || view.seed;
    if (!j) return null;
    const price = adminPrice(j);
    const pay = paymentLabel(j.paymentStatus, Boolean(j.paidAt));
    const left = Math.max(0, (Number(j.amountOre) || 0) - (Number(j.refundedOre) || 0));
    const ready = Boolean(d) && !loading;
    const canRefund = ready && Boolean(j.paymentIntentId) && left > 0 && ["succeeded", "partially_refunded"].includes(j.paymentStatus || "");
    const canCancel = ready && !["cancelled", "completed"].includes(j.status);
    const canRetry = ready && (j.payoutStatus === "failed" || j.payoutStatus === "on_hold");
    const refundSek = left / 100;

    return (
      <div className="space-y-3">
        <div className="rounded-2xl bg-[#111111] p-4 text-white">
          <div className="flex items-start justify-between gap-2">
            <h2 className="min-w-0 break-words text-[1.125rem] font-extrabold">{j.title || j.category || "Uppdrag"}</h2>
            <StatusPill tone={j.status === "completed" ? "ok" : j.status === "cancelled" ? "danger" : "info"} label={adminStatus(j.status)} />
          </div>
          <div className="mt-3 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="break-words text-[1.5rem] font-extrabold leading-none">{price.label}</p>
              {j.priceType === "quote" && price.label === "—" ? <p className="mt-1 text-[0.75rem] text-white/65">Offert</p> : null}
            </div>
            <StatusPill tone={pay.tone} label={pay.label} />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/15 pt-2.5 text-[0.8125rem]">
            <span className="text-white/75">Avgift <b className="font-semibold text-white">{price.fee}</b></span>
            <span className="text-right text-white/75">Totalt <b className="font-semibold text-white">{price.total}</b></span>
            {j.refundedOre ? <span className="col-span-2 text-[#FCA5A5]">Återbetalt {kr(j.refundedOre)}</span> : null}
            {payoutLabel(j.payoutStatus) ? <span className="col-span-2 flex items-center gap-1.5 text-white/80"><Wallet className="size-3.5" />{payoutLabel(j.payoutStatus)}</span> : null}
          </div>
        </div>

        {d?.customer ? <PersonCard person={d.customer} role="Skapade" onUser={goUser} /> : d ? <div className="rounded-2xl bg-white p-3 text-[0.8125rem] text-[#6B7280]">Kund —</div> : null}
        {d?.helper ? <PersonCard person={d.helper} role="Hjälpare" onUser={goUser} /> : d ? (
          <div className="flex items-center gap-3 rounded-2xl border border-dashed border-[#D1D5DB] p-3 text-[0.8125rem] font-medium text-[#6B7280]"><User className="size-5" />Ingen hjälpare</div>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <InfoTile icon={<Tag className="size-4" />} label="Kategori" value={j.category || "—"} />
          <InfoTile icon={<Clock className="size-4" />} label="Skapat" value={adminDate(j.createdAt) || "—"} />
          <InfoTile icon={<MapPin className="size-4" />} label="Plats" value={d?.address || d?.area || "—"} sub={d?.address && d?.area && !d.address.includes(d.area) ? d.area : ""} />
          <InfoTile icon={<Calendar className="size-4" />} label="Tid" value={d?.schedule || "—"} />
        </div>

        {j.description || d?.photos.length ? (
          <div className="rounded-2xl border border-[#E8EAEE] bg-white p-3">
            {j.description ? <p className="whitespace-pre-wrap break-words text-[0.875rem] text-[#111111]">{j.description}</p> : null}
            {d?.photos.length ? (
              <div className={"grid grid-cols-3 gap-2 " + (j.description ? "mt-3" : "")}>
                {d.photos.map((src, i) => (
                  <button type="button" key={i} onClick={() => setPhoto(src)} aria-label={"Bild " + (i + 1)} className="aspect-square overflow-hidden rounded-xl bg-[#F3F4F6]">
                    <img src={src} alt="" className="size-full object-cover" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {d ? (
          d.chats.length ? d.chats.map((c) => (
            <button key={c.id} type="button" onClick={() => props.onChat(c.id, c.peerName || "Chatt")} className="flex h-12 w-full items-center justify-between rounded-2xl bg-[#EDF2FF] px-3.5 text-[0.875rem] font-bold text-[#0052FF]">
              <span className="flex min-w-0 items-center gap-2"><MessageSquare className="size-4 shrink-0" /><span className="truncate">Chatt{d.chats.length > 1 ? " · " + (c.peerName || "") : ""}</span></span>
              <ChevronRight className="size-4 shrink-0" />
            </button>
          )) : !d.detail ? (
            <button type="button" onClick={() => void props.onJobChat(j)} className="flex h-12 w-full items-center justify-between rounded-2xl bg-[#EDF2FF] px-3.5 text-[0.875rem] font-bold text-[#0052FF]">
              <span className="flex items-center gap-2"><MessageSquare className="size-4" />Chatt</span><ChevronRight className="size-4" />
            </button>
          ) : (
            <div className="flex h-11 items-center gap-2 rounded-2xl bg-[#F3F4F6] px-3.5 text-[0.8125rem] text-[#6B7280]"><MessageSquare className="size-4" />Ingen chatt</div>
          )
        ) : null}

        {d && d.offers.length ? (
          <div className="rounded-2xl border border-[#E8EAEE] bg-white p-3">
            <h3 className="mb-2 text-[0.75rem] font-bold uppercase tracking-wide text-[#6B7280]">Offerter ({d.offers.length})</h3>
            <div className="space-y-1.5">
              {d.offers.map((o) => (
                <button key={o.id} type="button" disabled={!o.workerId} onClick={() => goUser(o.workerId)} className="flex w-full items-center justify-between gap-2 rounded-xl bg-[#F7F8FA] px-3 py-2 text-left text-[0.8125rem]">
                  <span className="min-w-0 truncate">{o.name || users.find((u) => u.uid === o.workerId)?.displayName || "Hjälpare"}</span>
                  <span className="flex shrink-0 items-center gap-1.5 font-bold">{o.amount > 0 ? kr(o.amount * 100) : "—"}{o.status === "accepted" ? <Check className="size-3.5 text-[#15803D]" /> : null}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {d?.reports.map((r) => (
          <div key={r.id} className="rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-[0.8125rem]">
            <p className="flex items-center gap-1.5 font-bold text-[#B45309]"><Flag className="size-4" />{r.reason}</p>
            {r.details ? <p className="mt-1 break-words text-[#4B5563]">{r.details}</p> : null}
          </div>
        ))}

        {d ? (
          <div className="rounded-2xl border border-[#E8EAEE] bg-white p-3">
            <h3 className="mb-2.5 text-[0.75rem] font-bold uppercase tracking-wide text-[#6B7280]">Status</h3>
            <ol className="space-y-3">
              {d.timeline.map((t, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className={"mt-1 size-2.5 shrink-0 rounded-full " + (t.tone === "ok" ? "bg-[#15803D]" : t.tone === "danger" ? "bg-[#DC2626]" : t.tone === "warn" ? "bg-[#D97706]" : "bg-[#0052FF]")} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[0.8125rem] font-semibold">{t.label}</p>
                    {t.detail ? <p className="break-words text-[0.75rem] text-[#5B6168]">{t.detail}</p> : null}
                  </div>
                  <span className="shrink-0 text-right text-[0.6875rem] text-[#6B7280]">{adminDate(t.at)}</span>
                </li>
              ))}
            </ol>
            {!d.timeline.length ? <p className="text-[0.8125rem] text-[#6B7280]">{adminStatus(j.status)}</p> : null}
          </div>
        ) : null}

        {canRefund || canCancel || canRetry ? (
          <div className="grid grid-cols-2 gap-2">
            {canRefund ? (
              <button type="button" onClick={() => props.onConfirm({
                title: "Återbetala kund", tone: "danger", icon: "refund",
                facts: [
                  { kind: "user", value: d?.customer?.name || "Kund" },
                  { kind: "job", value: j.title },
                  { kind: "money", value: kr(left) + " kvar" },
                ],
                confirmLabel: "Återbetala", dynamicAmountLabel: "Återbetala",
                requireReason: true, defaultAmountSek: refundSek, maxAmountSek: refundSek,
                onConfirm: ({ amountSek, reason }) => {
                  if (!amountSek || amountSek <= 0) throw new Error("Ange ett belopp");
                  return props.onRefund(j, amountSek, reason);
                },
              })} className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-[#FEE2E2] text-[0.875rem] font-bold text-[#DC2626]"><RotateCcw className="size-4" />Återbetala</button>
            ) : null}
            {canCancel ? (
              <button type="button" onClick={() => props.onConfirm({
                title: "Avboka uppdrag",
                tone: (j.paymentStatus === "succeeded" && j.paymentIntentId && left > 0) ? "danger" : "warn", icon: "cancel",
                facts: [
                  { kind: "user", value: d?.customer?.name || "Kund" },
                  { kind: "job", value: j.title },
                  { kind: "money", value: (j.paymentStatus === "succeeded" && j.paymentIntentId && left > 0) ? "Återbetala " + kr(left) : "0 kr återbetalas" },
                ],
                confirmLabel: (j.paymentStatus === "succeeded" && j.paymentIntentId && left > 0) ? "Avboka · " + kr(left) : "Avboka uppdrag",
                requireReason: true,
                onConfirm: ({ reason }) => props.onCancel(j, reason),
              })} className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-[#FEF3C7] text-[0.875rem] font-bold text-[#B45309]"><XCircle className="size-4" />Avboka</button>
            ) : null}
            {canRetry ? (
              <button type="button" onClick={() => props.onConfirm({
                title: "Utbetala igen", tone: "danger", icon: "payout",
                facts: [
                  { kind: "user", value: d?.helper?.name || "Hjälpare" },
                  { kind: "job", value: j.title },
                  { kind: "money", value: j.workOre ? kr(j.workOre) : price.label },
                ],
                confirmLabel: j.workOre ? "Utbetala " + kr(j.workOre) : "Utbetala",
                requireReason: true,
                onConfirm: ({ reason }) => props.onRetry(j, reason),
              })} className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-[#E8F8EE] text-[0.875rem] font-bold text-[#15803D]"><RefreshCw className="size-4" />Utbetala igen</button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  const renderAlert = () => {
    if (view?.kind !== "alert") return null;
    const a = alertData || view.alert;
    const v = alertView(a);
    const Icon = v.Icon;
    const links = inferAlertLinks(a);
    const j = jobs.find((x) => x.id === links.jobId);
    const people = a.people || [];
    const pay = paymentLabel(a.paymentStatus || j?.paymentStatus, Boolean(j?.paidAt));
    return (
      <div className="space-y-3">
        <div className={"rounded-2xl p-4 " + v.colors.box}>
          <div className="flex items-center justify-between gap-2">
            <Icon className={"size-8 " + v.colors.text} />
            <StatusPill tone={v.tone} label={v.tone === "danger" ? "Akut" : v.tone === "warn" ? "Varning" : "Info"} pulse={v.tone === "danger"} />
          </div>
          <h2 className={"mt-3 break-words text-[1.25rem] font-extrabold " + v.colors.text}>{v.reason}</h2>
          {v.detail ? <p className="mt-1.5 whitespace-pre-wrap break-words text-[0.875rem] text-[#111111]">{v.detail}</p> : null}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <InfoTile icon={<Clock className="size-4" />} label="Tid" value={adminDate(a.createdAt) || "—"} />
          <InfoTile icon={<Tag className="size-4" />} label="Källa" value={v.sourceLabel} sub={a.creatorName || ""} />
        </div>
        {people.map((person) => <PersonCard key={person.uid} person={person} role={person.role || ""} onUser={goUser} />)}
        {!people.length && links.userId ? (
          <PersonCard person={personFrom(users.find((u) => u.uid === links.userId), links.userId)!} role="" onUser={goUser} />
        ) : null}
        {links.jobId ? (
          <button type="button" onClick={() => openJob(links.jobId)} className="flex w-full items-center gap-3 rounded-2xl border border-[#E8EAEE] bg-white p-3 text-left">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#EDF2FF] text-[#0052FF]"><Briefcase className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block break-words text-[0.9375rem] font-bold">{a.jobTitle || j?.title || "Uppdrag"}</span>
              <span className="mt-1 flex flex-wrap gap-1.5">
                {a.jobStatus || j?.status ? <StatusPill tone="info" label={adminStatus(a.jobStatus || j?.status)} /> : null}
                <StatusPill tone={pay.tone} label={pay.label} />
                {payoutLabel(a.payoutStatus || j?.payoutStatus) ? <StatusPill tone={(a.payoutStatus || j?.payoutStatus) === "failed" ? "danger" : "neutral"} label={payoutLabel(a.payoutStatus || j?.payoutStatus)} /> : null}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
          </button>
        ) : null}
        {v.kind === "connect" ? (
          <>
            <div className="space-y-2 rounded-2xl border border-[#E8EAEE] bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[0.875rem] font-bold"><CreditCard className="size-4 text-[#0052FF]" />Stripe nu</span>
                <StatusPill tone={a.connectState === "enabled" ? "ok" : a.connectState ? "warn" : "neutral"} label={connectLabel(a.connectState)} />
              </div>
              {a.connectRequirements ? <p className="break-words text-[0.75rem] text-[#B45309]">{alertView({ ...a, detail: a.connectRequirements }).detail}</p> : null}
              {!links.jobId ? <p className="flex items-center gap-2 text-[0.8125rem] text-[#4B5563]"><Briefcase className="size-4 shrink-0" />Gäller kontot · inget uppdrag</p> : null}
            </div>
            {a.relatedJobs?.length ? (
              <div className="space-y-2">
                <h3 className="px-1 text-[0.75rem] font-bold uppercase tracking-wide text-[#6B7280]">Personens uppdrag</h3>
                {a.relatedJobs.map((job) => {
                  const full = jobs.find((x) => x.id === job.id);
                  const payment = paymentLabel(job.paymentStatus || full?.paymentStatus);
                  return (
                    <button key={job.id} type="button" onClick={() => openJob(full || { id: job.id, title: job.title, status: job.status, paymentStatus: job.paymentStatus })} className="flex w-full items-center gap-3 rounded-2xl border border-[#E8EAEE] bg-white p-3 text-left">
                      <Briefcase className="size-5 shrink-0 text-[#0052FF]" />
                      <span className="min-w-0 flex-1"><span className="block truncate text-[0.875rem] font-bold">{job.title}</span><span className="block text-[0.75rem] text-[#5B6168]">{adminStatus(job.status)} · {payment.label}</span></span>
                      <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
                    </button>
                  );
                })}
              </div>
            ) : null}
          </>
        ) : null}
        {recommendation(a, v.kind, Boolean(links.jobId)) ? (
          <div className="flex items-start gap-2.5 rounded-2xl border border-[#DCE5FF] bg-[#EDF2FF] p-3 text-[0.875rem] font-semibold text-[#1E3A8A]">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#0052FF] text-white"><ChevronRight className="size-4" /></span>
            <span>{recommendation(a, v.kind, Boolean(links.jobId))}</span>
          </div>
        ) : null}
        {v.kind === "support" ? (
          <button type="button" onClick={() => { close(); props.onMore("support"); }} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#EDF2FF] font-bold text-[#0052FF]"><Headphones className="size-4" />Support</button>
        ) : null}
        {props.alerts.some((x) => x.id === a.id) ? (
          <button type="button" onClick={() => props.onConfirm({
            title: "Lös larm", tone: "warn", icon: "activate",
            facts: [
              { kind: "info", value: v.reason },
              ...people.slice(0, 1).map((person) => ({ kind: "user" as const, value: person.name })),
              ...(links.jobId ? [{ kind: "job" as const, value: a.jobTitle || j?.title || "Uppdrag" }] : []),
            ],
            confirmLabel: "Lös larm", onConfirm: async () => { await props.onResolveAlert(a.id); close(); },
          })} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-[#E5E7EB] bg-white text-[0.875rem] font-bold"><Check className="size-4 text-[#15803D]" />Markera löst</button>
        ) : <div className="text-center text-[0.8125rem] font-semibold text-[#15803D]">Löst</div>}
      </div>
    );
  };

  return (
    <DetailContext.Provider value={nav}>
      {props.children}
      {view ? (
        <div className="fixed inset-0 z-[45] flex items-end justify-center bg-black/45 sm:items-center sm:p-4" onClick={close}>
          <div role="dialog" aria-modal="true" aria-label={sectionTitle} data-testid={"admin-" + view.kind + "-sheet"} onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-[#F5F6F8] text-[#111111] shadow-2xl animate-[velioAdminUp_180ms_ease-out] motion-reduce:animate-none sm:rounded-3xl">
            <style>{"@keyframes velioAdminUp{from{transform:translateY(24px);opacity:.4}to{transform:translateY(0);opacity:1}}"}</style>
            <div className="flex shrink-0 items-center justify-between border-b border-[#E8EAEE] bg-white px-4 py-3">
              <div className="flex items-center gap-2">
                {stack.length > 1 ? <button type="button" aria-label="Tillbaka" onClick={() => setStack((s) => s.slice(0, -1))} className="grid size-10 place-items-center rounded-full bg-[#F3F4F6]"><ArrowLeft className="size-4" /></button> : null}
                <h2 className="text-[1rem] font-bold">{sectionTitle}</h2>
              </div>
              <button type="button" aria-label="Stäng" onClick={close} className="grid size-10 place-items-center rounded-full bg-[#F3F4F6]"><X className="size-4" /></button>
            </div>
            <div ref={bodyRef} className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto overscroll-contain p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
              {loading ? <div className="h-3 w-full animate-pulse rounded-full bg-[#E5E7EB]" aria-label="Laddar" /> : null}
              {error ? (
                <div className="flex items-center justify-between rounded-2xl bg-[#FEE2E2] p-3 text-[0.8125rem] font-semibold text-[#DC2626]">
                  <span>{error}</span><button type="button" onClick={() => setRetry((n) => n + 1)} className="rounded-full bg-white px-3 py-1.5">Försök igen</button>
                </div>
              ) : null}
              {renderJob()}
              {renderAlert()}
              {view.kind === "critical" ? (
                props.alerts.filter((a) => a.severity === "critical").length
                  ? props.alerts.filter((a) => a.severity === "critical").map((a) => <AlertCard key={a.id} alert={a} users={users} jobs={jobs} onOpen={() => nav.openAlert(a)} />)
                  : resolving ? null : resolved.length ? (
                      <>
                        <h3 className="px-1 text-[0.75rem] font-bold uppercase tracking-wide text-[#6B7280]">Lösta larm</h3>
                        {resolved.map((a) => <AlertCard key={a.id} alert={a} users={users} jobs={jobs} onOpen={() => nav.openAlert(a)} />)}
                      </>
                    ) : <Empty />
              ) : null}
              {view.kind === "all" ? (
                props.alerts.length ? props.alerts.map((a) => <AlertCard key={a.id} alert={a} users={users} jobs={jobs} onOpen={() => nav.openAlert(a)} />) : <Empty />
              ) : null}
              {view.kind === "resolved" ? (
                resolving ? <div className="h-3 w-full animate-pulse rounded-full bg-[#E5E7EB]" /> :
                resolved.length ? resolved.map((a) => <AlertCard key={a.id} alert={a} users={users} jobs={jobs} onOpen={() => nav.openAlert(a)} />) : <Empty />
              ) : null}
              {view.kind === "reports" ? (
                <>
                  {props.reports.filter((r) => !r.status || r.status === "open" || r.status === "pending").map((r) => {
                    const rb = r as AdminReport & { note?: string; targetUid?: string };
                    const reporter = users.find((u) => u.uid === r.reporterId);
                    const targetId = rb.targetUid || r.targetId || "";
                    const targetIsJob = Boolean(r.jobId && targetId === r.jobId);
                    return (
                      <div key={r.id} className="space-y-2 rounded-2xl border border-[#FDE68A] bg-white p-3">
                        <div className="flex items-center gap-2 font-bold text-[#B45309]"><Flag className="size-4 shrink-0" /><span className="min-w-0 break-words">Rapport: {reportLabel(r.reason) || "—"}</span></div>
                        {rb.note || r.details ? <p className="break-words text-[0.8125rem] text-[#4B5563]">{rb.note || r.details}</p> : null}
                        <p className="text-[0.6875rem] text-[#6B7280]">{[reporter?.displayName, adminDate(r.createdAt)].filter(Boolean).join(" · ")}</p>
                        <div className="flex flex-wrap gap-2">
                          {r.reporterId ? <button type="button" onClick={() => goUser(r.reporterId!)} className="h-9 rounded-full bg-[#F3F4F6] px-3 text-[0.75rem] font-semibold">Anmälare</button> : null}
                          {targetId && !targetIsJob ? <button type="button" onClick={() => goUser(targetId)} className="h-9 rounded-full bg-[#F3F4F6] px-3 text-[0.75rem] font-semibold">{users.find((u) => u.uid === targetId)?.displayName || "Anmäld"}</button> : null}
                          {r.jobId ? <button type="button" onClick={() => openJob(r.jobId!)} className="h-9 rounded-full bg-[#111111] px-3 text-[0.75rem] font-semibold text-white">Uppdrag</button> : null}
                        </div>
                      </div>
                    );
                  })}
                  {!props.reports.some((r) => !r.status || r.status === "open" || r.status === "pending") ? <Empty /> : null}
                  <button type="button" onClick={() => { close(); props.onMore("reports"); }} className="h-11 w-full rounded-2xl border border-[#E5E7EB] bg-white text-[0.875rem] font-bold">Alla rapporter</button>
                </>
              ) : null}
              {view.kind === "support" ? (
                <>
                  {props.support.filter((s) => !s.status || s.status === "open" || s.status === "waiting").map((s) => (
                    <button key={s.id} type="button" onClick={() => { if (s.customerId) goUser(s.customerId); else { close(); props.onMore("support"); } }} className="flex w-full items-center gap-3 rounded-2xl border border-[#DCE5FF] bg-white p-3 text-left">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#EDF2FF] text-[#0052FF]"><Headphones className="size-5" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.875rem] font-bold">{s.customerName || users.find((u) => u.uid === s.customerId)?.displayName || "Support"}</span>
                        <span className="block truncate text-[0.75rem] text-[#5B6168]">{s.topic || s.lastMessagePreview || "Support väntar"}</span>
                        <span className="block text-[0.6875rem] text-[#6B7280]">{adminDate(s.updatedAt)}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
                    </button>
                  ))}
                  {!props.support.some((s) => !s.status || s.status === "open" || s.status === "waiting") ? <Empty /> : null}
                  <button type="button" onClick={() => { close(); props.onMore("support"); }} className="h-11 w-full rounded-2xl border border-[#E5E7EB] bg-white text-[0.875rem] font-bold">Alla meddelanden</button>
                </>
              ) : null}
            </div>
          </div>
          {photo ? (
            <button type="button" aria-label="Stäng bild" onClick={(e) => { e.stopPropagation(); setPhoto(""); }} className="fixed inset-0 z-[60] grid place-items-center bg-black/90 p-3">
              <img src={photo} alt="" className="max-h-full max-w-full object-contain" />
            </button>
          ) : null}
        </div>
      ) : null}
    </DetailContext.Provider>
  );
}

function InfoTile({ icon, label, value, sub }: { icon: ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-[#E8EAEE] bg-white p-3">
      <span className="flex items-center gap-1.5 text-[0.6875rem] font-semibold text-[#6B7280]">{icon}{label}</span>
      <span className="mt-1 block break-words text-[0.8125rem] font-bold text-[#111111]">{value}</span>
      {sub ? <span className="block break-words text-[0.6875rem] text-[#6B7280]">{sub}</span> : null}
    </div>
  );
}
function Empty() {
  return <div className="flex items-center justify-center gap-2 rounded-2xl bg-[#E8F8EE] p-4 text-[0.875rem] font-semibold text-[#15803D]"><Check className="size-4" />Inget öppet</div>;
}

function linksType(a: AdminAlert): string {
  return (a.key || a.id || "").split(":")[0];
}
function connectLabel(s?: string): string {
  const m: Record<string, string> = {
    enabled: "Utbetalningar aktiva", restricted: "Utbetalningar begränsade",
    rejected: "Kontot avvisat", none: "Inget kopplat konto",
    pending: "Väntar på Stripe", missing: "Kontot finns inte",
  };
  return m[s || ""] || s || "—";
}
function recommendation(a: AdminAlert, kind: string, hasJob: boolean): string {
  if (kind === "connect") {
    if (a.connectState === "enabled") return "Ingen åtgärd behövs";
    if (a.connectState === "none") return "Be personen koppla ett utbetalningskonto";
    if (a.connectState === "rejected") return "Kontakta personen och kontrollera kontot i Stripe";
    if (a.connectState === "pending") return "Vänta på Stripes kontroll";
    return "Be personen komplettera uppgifterna i Stripe";
  }
  if (a.paymentStatus === "refunded") return "Kunden är återbetald · kontrollera uppdraget";
  if (kind === "payment" || kind === "dispute") {
    if (a.type?.startsWith("dispute")) return "Kontrollera tvisten i Stripe";
    if (kind === "payment" && a.paymentStatus === "succeeded") return "Betalningen har nu kommit in";
    if (/refund|reversal/.test(a.type || "")) return "Kontrollera återbetalningen i Stripe";
    return "Be kunden försöka betala igen";
  }
  if (kind === "payout") return a.payoutStatus === "paid" || a.payoutStatus === "transferred" ? "Hjälparen har fått pengarna" : "Kontrollera hjälparens Stripe-konto";
  if (kind === "report") return "Läs rapporten och kontakta personerna";
  if (kind === "support") return "Svara i Support";
  if (kind === "stuck") {
    if (a.paymentStatus === "succeeded") return "Öppna uppdraget och kontrollera status";
    return "Kontakta kunden om betalningen";
  }
  return hasJob ? "Öppna uppdraget" : "";
}

export function JobCard({ job, users, onOpen }: { job: AdminJob; users: AdminUser[]; onOpen: () => void }) {
  const price = adminPrice(job);
  const owner = users.find((u) => u.uid === job.ownerId);
  const helper = users.find((u) => u.uid === (job.workerId || job.assignedWorkerId));
  const pay = paymentLabel(job.paymentStatus, Boolean(job.paidAt));
  const Icon = job.paymentStatus === "failed" || job.payoutStatus === "failed" ? CreditCard : Briefcase;
  return (
    <button type="button" onClick={onOpen} data-testid={"job-card-" + job.id} className="flex w-full items-center gap-3 rounded-2xl border border-[#E8EAEE] bg-white p-3.5 text-left transition active:scale-[0.99]">
      <span className={"grid size-10 shrink-0 place-items-center rounded-xl " + (job.status === "completed" ? "bg-[#E8F8EE] text-[#15803D]" : job.status === "cancelled" ? "bg-[#F3F4F6] text-[#6B7280]" : "bg-[#EDF2FF] text-[#0052FF]")}><Icon className="size-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-start justify-between gap-1.5">
          <span className="min-w-0 break-words text-[0.9375rem] font-bold text-[#111111]">{job.title || job.category || "Uppdrag"}</span>
          <StatusPill tone={job.payoutStatus === "failed" ? "danger" : job.status === "completed" ? "ok" : job.status === "cancelled" ? "neutral" : "info"} label={job.payoutStatus === "failed" ? "Utbet. fel" : adminStatus(job.status)} />
        </span>
        <span className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-[1rem] font-extrabold text-[#111111]">{price.label}</span>
          {price.fee !== "—" ? <span className="text-[0.75rem] font-medium text-[#5B6168]">Avgift {price.fee}</span> : null}
          {job.refundedOre ? <span className="text-[0.75rem] font-medium text-[#DC2626]">Återbetalt {kr(job.refundedOre)}</span> : null}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.75rem] text-[#5B6168]">
          {owner ? <span className="inline-flex min-w-0 max-w-full items-center gap-1"><User className="size-3.5 shrink-0" /><span className="truncate">{owner.displayName || owner.companyName || owner.email}{helper ? " → " + (helper.displayName || helper.companyName || helper.email) : ""}</span></span> : null}
          <span className={pay.tone === "danger" ? "font-semibold text-[#DC2626]" : pay.tone === "ok" ? "font-semibold text-[#15803D]" : ""}>{pay.label}</span>
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-[#9CA3AF]" />
    </button>
  );
}

export function SearchJobResult({ job, onOpen }: { job: AdminJob; onOpen: () => void }) {
  const nav = useDetailNav();
  return (
    <button type="button" onClick={() => { onOpen(); nav.openJob(job); }} className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left hover:bg-[#F7F8FA]">
      <span className="min-w-0">
        <span className="block truncate text-[0.875rem] font-bold text-[#111111]">{job.title || job.category}</span>
        <span className="block truncate text-[0.75rem] text-[#6B7280]">{adminPrice(job).label} · {adminStatus(job.status)}</span>
      </span>
      <span className="shrink-0 rounded-full bg-[#EDF2FF] px-2 py-0.5 text-[0.6875rem] font-semibold text-[#0052FF]">Jobb</span>
    </button>
  );
}
