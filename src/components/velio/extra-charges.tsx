"use client";

import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import type { ExtraCharge, JobMoney } from "@/lib/firebase/cloud";
import { isCloudActive } from "@/lib/firebase/session";
import { useVelio } from "@/lib/velio/store";
import { cn } from "@/lib/cn";

const PAID = new Set(["succeeded", "partially_refunded"]);

function kr(value: number) {
  return new Intl.NumberFormat("sv-SE").format(value) + " kr";
}

/**
 * Tilläggsbelopp on a booked job. The worker asks for an extra amount with a reason; the
 * customer taps Godkänn (pays it in the normal payment sheet) or Neka. Shows
 * Startpris + Tillägg = Totalt. Money stays with VELIO until the job is done.
 */
export function ExtraChargesPanel({ peerId, resolveJobId }: { peerId: string; resolveJobId: () => Promise<string> }) {
  const accountId = useVelio((state) => state.accountId);
  const showToast = useVelio((state) => state.showToast);
  const [jobId, setJobId] = useState("");
  const [job, setJob] = useState<JobMoney | null>(null);
  const [extras, setExtras] = useState<ExtraCharge[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const notified = useRef(new Set<string>());

  useEffect(() => {
    if (!isCloudActive() || !peerId) return;
    let alive = true;
    void resolveJobId().then((id) => {
      if (alive) setJobId(id);
    });
    return () => {
      alive = false;
    };
  }, [peerId, resolveJobId]);

  useEffect(() => {
    if (!jobId) return;
    let alive = true;
    const stops: (() => void)[] = [];
    void import("@/lib/firebase/cloud").then((cloud) => {
      if (!alive) return;
      stops.push(cloud.watchJobMoney(jobId, setJob));
      stops.push(cloud.watchExtraCharges(jobId, setExtras));
    });
    return () => {
      alive = false;
      stops.forEach((stop) => stop());
    };
  }, [jobId]);

  const role = job && accountId ? (job.ownerId === accountId ? "customer" : job.workerId === accountId ? "worker" : null) : null;

  useEffect(() => {
    if (role !== "customer") return;
    for (const item of extras) {
      if (item.status !== "pending" || notified.current.has(item.id)) continue;
      notified.current.add(item.id);
      const exists = useVelio.getState().appNotifications.some((note) => note.id === "extra-" + item.id);
      if (!exists) {
        useVelio.getState().pushNotification({ id: "extra-" + item.id, kind: "info", title: "Nytt tillägg", body: kr(item.amount) + " · " + item.reason });
      }
    }
  }, [extras, role]);

  if (!job || !role || !PAID.has(job.paymentStatus)) return null;

  const paidExtras = extras.filter((item) => item.status === "approved" && PAID.has(item.paymentStatus));
  const open = extras.filter((item) => item.status === "pending" || (item.status === "approved" && !PAID.has(item.paymentStatus)));
  const extraSum = paidExtras.reduce((sum, item) => sum + item.amount, 0);
  const canAdd = role === "worker" && job.status === "assigned" && !job.payoutStarted;
  const answerable = job.status === "assigned" || job.status === "worker_completed";

  const send = async () => {
    const value = Math.round(Number(amount.replace(/\s/g, "").replace(",", ".")));
    if (!Number.isFinite(value) || value < 1 || value > 100000) return showToast("Ange ett belopp mellan 1 och 100 000 kr");
    if (!reason.trim()) return showToast("Skriv en kort anledning");
    setBusy("send");
    try {
      const cloud = await import("@/lib/firebase/cloud");
      await cloud.createExtraCharge({ jobId, customerId: job.ownerId, amount: value, reason });
      await cloud.sendPeerMessage(peerId, "Tillägg " + kr(value) + ": " + reason.trim().slice(0, 200) + ". Godkänn eller neka i bokningen.", jobId).catch(() => undefined);
      setFormOpen(false);
      setAmount("");
      setReason("");
      showToast("Tillägg skickat till kunden");
    } catch (error) {
      const cloud = await import("@/lib/firebase/cloud");
      showToast(cloud.cloudErrorSv(error));
    } finally {
      setBusy("");
    }
  };

  const approve = (item: ExtraCharge) => {
    useVelio.setState({
      sheet: null,
      checkoutOpen: true,
      checkout: {
        offerId: job.offerId || "extra",
        jobId,
        jobTitle: "Tillägg · " + item.reason,
        workerName: "",
        workerId: job.workerId,
        priceSek: item.amount,
        extraChargeId: item.id,
      },
      checkoutAfter: () => showToast("Tillägget är betalt"),
    });
  };

  const decline = async (item: ExtraCharge) => {
    setBusy(item.id);
    try {
      const cloud = await import("@/lib/firebase/cloud");
      await cloud.declineExtraCharge(jobId, item.id);
      showToast("Tillägget är nekat");
    } catch (error) {
      const cloud = await import("@/lib/firebase/cloud");
      showToast(cloud.cloudErrorSv(error));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="mx-3 mb-2 shrink-0 rounded-2xl border border-[#ECEEF1] bg-white px-3.5 py-3 shadow-sm" data-testid="extra-charges">
      <div className="grid grid-cols-3 gap-2 text-center">
        <div>
          <p className="text-[0.8125rem] text-[#5B6168]">Jobbpris</p>
          <p className="text-[1rem] font-semibold text-[#0B0B0C]">{kr(job.startSek)}</p>
        </div>
        <div>
          <p className="text-[0.8125rem] text-[#5B6168]">Tillägg</p>
          <p className="text-[1rem] font-semibold text-[#0B0B0C]">{kr(extraSum)}</p>
        </div>
        <div>
          <p className="text-[0.8125rem] text-[#5B6168]">Totalt</p>
          <p className="text-[1rem] font-semibold text-[#0B0B0C]">{kr(job.startSek + extraSum)}</p>
        </div>
      </div>

      {open.map((item) => (
        <div key={item.id} className="mt-3 border-t border-[#ECEEF1] pt-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 truncate text-[1rem] text-[#0B0B0C]">{item.reason}</p>
            <p className="shrink-0 text-[1rem] font-semibold">+{kr(item.amount)}</p>
          </div>
          {role === "customer" && answerable && !job.payoutStarted ? (
            <div className={item.status === "pending" ? "mt-2 grid grid-cols-2 gap-2" : "mt-2 grid grid-cols-1 gap-2"}>
              {item.status === "pending" ? (
                <button type="button" disabled={busy === item.id} onClick={() => void decline(item)} className="rounded-full border border-[#D9DCE1] py-2.5 text-[1rem] font-semibold disabled:opacity-40">
                  Neka
                </button>
              ) : <span />}
              <button type="button" onClick={() => approve(item)} className="rounded-full bg-[#111111] px-3 py-2.5 text-[1rem] font-semibold tracking-wide whitespace-nowrap text-white">
                {item.status === "pending" ? "Godkänn" : "BETALA ARBETAREN"}
              </button>
            </div>
          ) : (
            <p className="mt-1 text-[0.8125rem] text-[#5B6168]">{item.status === "pending" ? "Väntar på kunden" : "Godkänt, väntar på betalning"}</p>
          )}
        </div>
      ))}

      {role === "worker" && job.status === "assigned" && job.paymentStatus === "succeeded" ? (
        <button
          type="button"
          disabled={busy === "done"}
          onClick={() => {
            setBusy("done");
            void import("@/lib/stripe/api")
              .then(({ releasePayout }) => releasePayout(jobId))
              .then(() => showToast("Klart. Du får ett meddelande när kunden godkänt jobbet."))
              .catch(() => showToast("Kunde inte markera jobbet som klart. Försök igen."))
              .finally(() => setBusy(""));
          }}
          className="mt-3 w-full rounded-full bg-[#111111] py-2.5 text-[1rem] font-semibold text-white disabled:opacity-40"
        >
          Markera jobbet som klart
        </button>
      ) : null}
      {role === "worker" && job.status === "worker_completed" ? (
        <p className="mt-3 text-center text-[0.8125rem] text-[#5B6168]">Du får ett meddelande när kunden godkänt jobbet.</p>
      ) : null}

      {canAdd && !formOpen ? (
        <button type="button" onClick={() => setFormOpen(true)} className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full border border-[#D9DCE1] py-2.5 text-[1rem] font-semibold">
          <Plus className="size-4" /> Lägg till tillägg
        </button>
      ) : null}

      {canAdd && formOpen ? (
        <div className="mt-3 space-y-2 border-t border-[#ECEEF1] pt-3">
          <input
            inputMode="numeric"
            placeholder="Belopp (kr)"
            value={amount}
            onChange={(event) => setAmount(event.target.value.replace(/[^\d]/g, "").slice(0, 6))}
            className="w-full rounded-xl border border-[#ECEEF1] px-3 py-2.5 text-[1rem] outline-none focus:border-[#111111]"
          />
          <input
            placeholder="Anledning, t.ex. extra rördel"
            maxLength={200}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="w-full rounded-xl border border-[#ECEEF1] px-3 py-2.5 text-[1rem] outline-none focus:border-[#111111]"
          />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setFormOpen(false)} className="rounded-full border border-[#D9DCE1] py-2.5 text-[1rem] font-semibold">
              Avbryt
            </button>
            <button type="button" disabled={busy === "send"} onClick={() => void send()} className={cn("rounded-full bg-[#111111] py-2.5 text-[1rem] font-semibold text-white", busy === "send" && "opacity-40")}>
              Skicka
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
