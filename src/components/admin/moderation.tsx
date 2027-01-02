"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  Clock,
  Eye,
  EyeOff,
  Lock,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import type { ConfirmActionConfig } from "@/components/admin/confirm";
import type { AdminModerationItem } from "@/components/admin/types";

function categoryMeta(item: AdminModerationItem) {
  if (item.category === "unavailable") {
    return {
      label: "Behöver granskas",
      Icon: AlertTriangle,
      pill: "bg-[#F3F4F6] text-[#374151]",
    };
  }
  if (item.csamSuspected || item.category === "sexual_minors") {
    return {
      label: "CSAM",
      Icon: ShieldAlert,
      pill: "bg-[#FEE2E2] text-[#B91C1C]",
    };
  }
  if (item.category === "illegal") {
    return {
      label: "Olagligt",
      Icon: AlertTriangle,
      pill: "bg-[#FEF3C7] text-[#B45309]",
    };
  }
  return {
    label: "Sexuellt",
    Icon: EyeOff,
    pill: "bg-[#FEF2F2] text-[#DC2626]",
  };
}

function typeLabel(type: string) {
  if (type === "job_photo") return "Bild";
  if (type === "chat_image") return "Chattbild";
  if (type === "profile_photo" || type === "provider_photo") return "Profilbild";
  return "Uppdrag";
}

function statusPill(status: AdminModerationItem["status"]) {
  if (status === "approved") return { label: "Godkänd", cls: "bg-[#ECF3EE] text-[#1F3D2B]" };
  if (status === "rejected") return { label: "Avvisad", cls: "bg-[#F3F4F6] text-[#4B5563]" };
  if (status === "blocked") return { label: "Stoppad", cls: "bg-[#FEE2E2] text-[#DC2626]" };
  return { label: "Granskas", cls: "bg-[#FEF3C7] text-[#B45309]" };
}

export function ModerationSection({
  items,
  onApprove,
  onReject,
  onBlockUser,
  onOpenUser,
  onConfirm,
}: {
  items: AdminModerationItem[];
  onApprove: (id: string) => Promise<void> | void;
  onReject: (id: string) => Promise<void> | void;
  onBlockUser: (id: string) => Promise<void> | void;
  onOpenUser: (uid: string) => void;
  onConfirm: (cfg: ConfirmActionConfig) => void;
}) {
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<"open" | "all">("open");

  const openItems = items.filter((it) => it.status === "pending" || it.status === "blocked");
  const visible = filter === "open" ? openItems : items;

  return (
    <section className="space-y-3" data-testid="admin-moderation-section">
      {/* Compact visual header */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#E5E7EB] bg-white px-3.5 py-3">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl bg-[#ECF3EE] text-[#1F3D2B]">
            <ShieldCheck className="size-5" strokeWidth={2.2} />
          </span>
          <div>
            <h1 className="text-[1rem] leading-[1.3] font-bold text-[#111111]">Granska</h1>
            <p className="text-[0.75rem] leading-[1.3] text-[#6B7280]">
              {openItems.length} väntar · {items.length} totalt
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilter("open")}
            className={`rounded-full px-3 py-1.5 text-[0.75rem] leading-[1.3] font-bold transition ${
              filter === "open" ? "bg-[#1F3D2B] text-white" : "bg-[#F3F4F6] text-[#374151]"
            }`}
          >
            Aktiva ({openItems.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={`rounded-full px-3 py-1.5 text-[0.75rem] leading-[1.3] font-bold transition ${
              filter === "all" ? "bg-[#1F3D2B] text-white" : "bg-[#F3F4F6] text-[#374151]"
            }`}
          >
            Alla
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#E5E7EB] bg-white px-4 py-10 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-[#ECF3EE] text-[#1F3D2B]">
            <ShieldCheck className="size-6" />
          </span>
          <p className="mt-3 text-[0.9375rem] leading-[1.3] font-bold text-[#111111]">Allt granskat</p>
          <p className="mt-1 text-[0.8125rem] leading-[1.35] text-[#6B7280]">Inget flaggat innehåll just nu.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map((item) => {
            const cat = categoryMeta(item);
            const CatIcon = cat.Icon;
            const st = statusPill(item.status);
            const revealed = Boolean(revealedIds[item.id]);
            const isActionable = item.status === "pending" || item.status === "blocked";

            return (
              <article
                key={item.id}
                className="rounded-2xl border border-[#E5E7EB] bg-white p-3.5 shadow-xs"
                data-testid={`moderation-card-${item.id}`}
              >
                {/* Top row: category icon pill + type + status */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.75rem] leading-[1.3] font-bold ${cat.pill}`}>
                      <CatIcon className="size-3.5" strokeWidth={2.3} />
                      {cat.label}
                    </span>
                    <span className="rounded-full bg-[#F3F4F6] px-2.5 py-1 text-[0.75rem] leading-[1.3] font-semibold text-[#374151]">
                      {typeLabel(item.type)}
                    </span>
                  </div>
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.75rem] leading-[1.3] font-bold ${st.cls}`}>
                    {item.status === "pending" ? <Clock className="size-3" /> : null}
                    {st.label}
                  </span>
                </div>

                {/* User row */}
                <div className="mt-2.5 flex items-center justify-between gap-2 text-[0.8125rem] leading-[1.3]">
                  <button
                    type="button"
                    onClick={() => item.uid && onOpenUser(item.uid)}
                    className="truncate font-semibold text-[#111111] underline decoration-[#D1D5DB] underline-offset-2"
                  >
                    {item.userName || item.userEmail || item.uid || "Okänd användare"}
                  </button>
                  <span className="shrink-0 text-[0.75rem] text-[#6B7280]">
                    {Math.round(
                      Math.max(
                        item.scores?.sexual_explicit || 0,
                        item.scores?.sexual_minors || 0,
                        item.scores?.illegal || 0,
                      ) * 100,
                    )}
                    %
                  </span>
                </div>

                {/* CSAM quarantined lock box OR blurred thumbnail */}
                {item.csamSuspected ? (
                  <div className="mt-2.5 flex items-center gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#DC2626] text-white">
                      <Lock className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[0.8125rem] leading-[1.3] font-bold text-[#991B1B]">
                        Ej sparad · Anmäl till Polisen
                      </p>
                      {item.imageSha256 ? (
                        <p className="truncate font-mono text-[0.6875rem] leading-[1.3] text-[#7F1D1D]">
                          SHA-256: {item.imageSha256.slice(0, 20)}…
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : item.imagePreview ? (
                  <div className="relative mt-2.5 h-36 w-full overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F3F4F6]">
                    <img
                      src={item.imagePreview}
                      alt="Flaggad miniatyr"
                      className={`h-full w-full object-cover transition ${revealed ? "" : "scale-110 blur-xl"}`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (revealed) {
                          setRevealedIds((prev) => ({ ...prev, [item.id]: false }));
                          return;
                        }
                        onConfirm({
                          title: "Visa suddig bild?",
                          tone: "warn",
                          icon: "reveal",
                          facts: [
                            { kind: "info", value: `Kategori: ${cat.label}` },
                            { kind: "user", value: item.userName || item.uid },
                          ],
                          confirmLabel: "Visa bild",
                          successMessage: "Bild visas",
                          onConfirm: () => {
                            setRevealedIds((prev) => ({ ...prev, [item.id]: true }));
                          },
                        });
                      }}
                      className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-white/95 px-3 py-1.5 text-[0.75rem] leading-[1.3] font-bold text-[#111111] shadow"
                    >
                      {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      {revealed ? "Dölj" : "Visa"}
                    </button>
                  </div>
                ) : null}

                {/* Text snippet if present */}
                {!item.csamSuspected && item.imagePreviews && item.imagePreviews.length > 1 ? (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {item.imagePreviews.slice(1).map((img, index) => (
                      <img key={index} src={img} alt={"Bild " + (index + 2)} className={"h-32 w-full rounded-xl object-cover " + (revealed ? "" : "blur-xl")} />
                    ))}
                  </div>
                ) : null}
                {item.textSnippet ? (
                  <p className={"mt-2.5 whitespace-pre-wrap rounded-xl bg-[#F9FAFB] px-3 py-2 text-[0.8125rem] leading-[1.35] text-[#374151] " + (isActionable ? "" : "line-clamp-3")}>
                    {item.textSnippet}
                  </p>
                ) : null}

                {/* Action buttons — every action has a confirmation popup */}
                {isActionable ? (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {!item.csamSuspected ? (
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: "Godkänn innehåll",
                            tone: "ok",
                            icon: "activate",
                            facts: [
                              { kind: "info", value: typeLabel(item.type) },
                              { kind: "user", value: item.userName || item.uid },
                            ],
                            confirmLabel: "Godkänn",
                            successMessage: "Godkänd",
                            onConfirm: () => onApprove(item.id),
                          })
                        }
                        className="inline-flex h-10 items-center justify-center gap-1 rounded-xl bg-[#1F3D2B] px-2 text-[0.75rem] leading-[1.3] font-bold text-white"
                      >
                        <Check className="size-3.5" strokeWidth={2.6} />
                        Godkänn
                      </button>
                    ) : (
                      <span className="inline-flex h-10 items-center justify-center rounded-xl bg-[#F3F4F6] px-2 text-[0.75rem] leading-[1.3] font-semibold text-[#9CA3AF]">
                        Låst
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onConfirm({
                          title: "Avvisa innehåll",
                          tone: "warn",
                          icon: "cancel",
                          facts: [
                            { kind: "info", value: `Kategori: ${cat.label}` },
                            { kind: "user", value: item.userName || item.uid },
                          ],
                          confirmLabel: "Avvisa",
                          successMessage: "Avvisad",
                          onConfirm: () => onReject(item.id),
                        })
                      }
                      className="inline-flex h-10 items-center justify-center gap-1 rounded-xl border border-[#D1D5DB] bg-white px-2 text-[0.75rem] leading-[1.3] font-bold text-[#111111]"
                    >
                      <X className="size-3.5" strokeWidth={2.5} />
                      Avvisa
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onConfirm({
                          title: "Blockera användare",
                          tone: "danger",
                          icon: "block",
                          facts: [
                            { kind: "user", value: item.userName || item.userEmail || item.uid },
                            { kind: "info", value: `Orsak: ${cat.label}` },
                          ],
                          confirmLabel: "Blockera",
                          successMessage: "Användare blockerad",
                          onConfirm: () => onBlockUser(item.id),
                        })
                      }
                      className="inline-flex h-10 items-center justify-center gap-1 rounded-xl bg-[#DC2626] px-2 text-[0.75rem] leading-[1.3] font-bold text-white"
                    >
                      <Ban className="size-3.5" strokeWidth={2.3} />
                      Blockera
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
