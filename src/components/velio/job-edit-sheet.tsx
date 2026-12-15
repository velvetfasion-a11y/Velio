"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { serviceById, subcategoryById } from "@/lib/velio/data";
import { normalizeJobPrice, type PriceType } from "@/lib/velio/price";
import { useVelio, type PostedJob } from "@/lib/velio/store";
import { AddressSearch } from "@/components/velio/address-search";
import type { AddressHit } from "@/lib/velio/geo";
import { cn } from "@/lib/cn";

const priceModes = [
  ["quote", "Be om offert"],
  ["budget", "Budget"],
  ["fixed", "Fast pris"],
  ["hourly", "Timpris"],
] as const;

/** Bottom sheet for editing one of the customer's own posted jobs (Mina uppdrag → Redigera). */
export function JobEditSheet({ job, onClose }: { job: PostedJob; onClose: () => void }) {
  const updatePosted = useVelio((state) => state.updatePosted);
  const showToast = useVelio((state) => state.showToast);
  const service = serviceById(job.serviceId);
  const initialPrice = normalizeJobPrice(job);
  const [subcategoryId, setSubcategoryId] = useState<string | null>(job.subcategoryId ?? null);
  const [title, setTitle] = useState(job.title ?? "");
  const [text, setText] = useState(job.text);
  const [when, setWhen] = useState(job.when);
  const [address, setAddress] = useState<AddressHit | null>(job.address ? { id: "current", label: job.address, detail: "" } : null);
  const [addressChanged, setAddressChanged] = useState(false);
  const [priceMode, setPriceMode] = useState<PriceType>(initialPrice.priceType);
  const [budget, setBudget] = useState(initialPrice.price > 0 ? String(initialPrice.price) : "");
  const [estHours, setEstHours] = useState(initialPrice.estHours ? String(initialPrice.estHours).replace(".", ",") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [host, setHost] = useState<HTMLElement | null>(null);
  const needsDetail = job.serviceId === "annat" || subcategoryId === "annat";
  const editable = !job.status || job.status === "open" || job.status === "assigned";
  const priceLocked = job.priceLocked === true;

  useEffect(() => {
    // The profile screen sits in a transformed, scrolling <main>; portal to the phone frame instead.
    setHost(document.querySelector<HTMLElement>("div.relative.flex.h-dvh") ?? document.body);
  }, []);

  const save = async () => {
    if (needsDetail && title.trim().length < 3) return setError("Skriv en kort titel");
    if (text.trim().length < 8) return setError(needsDetail ? "Beskriv vad du behöver hjälp med" : "Beskriv uppdraget lite till");
    if (!when.trim()) return setError("Skriv när uppdraget ska göras");
    if (!priceLocked && priceMode !== "quote" && (!/^\d+$/.test(budget) || Number(budget) <= 0)) return setError("Skriv ett pris i hela kronor");
    if (!priceLocked && priceMode === "hourly" && estHours && !/^\d+([.,]\d+)?$/.test(estHours)) return setError("Skriv timmarna som ett tal");
    if (addressChanged && !address) return setError("Välj en adress i listan");
    setError("");
    setBusy(true);
    const hours = priceMode === "hourly" && estHours ? Number(estHours.replace(",", ".")) : undefined;
    const ok = await updatePosted(job.id, {
      ...(subcategoryId ? { subcategoryId } : {}),
      title: title.trim(),
      text: text.trim(),
      when: when.trim(),
      address: address?.label ?? job.address,
      addressChanged: addressChanged && Boolean(address),
      ...(addressChanged && typeof address?.lat === "number" && typeof address.lng === "number" ? { lat: address.lat, lng: address.lng } : {}),
      priceType: priceMode,
      price: priceMode === "quote" ? 0 : Number(budget),
      ...(hours ? { estHours: hours } : {}),
      ...(priceLocked ? { priceLocked: true } : {}),
    });
    setBusy(false);
    if (ok) onClose();
    else setError("Ändringarna kunde inte sparas. Försök igen.");
  };

  if (!host) return null;
  return createPortal(
    <div className="velio-backdrop-in absolute inset-0 z-[60] flex flex-col justify-end bg-ink/35 backdrop-blur-[2px]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Redigera uppdrag"
        className="velio-sheet-up max-h-[90%] overflow-y-auto rounded-t-[1.75rem] bg-paper px-5 pt-3 pb-8 shadow-soft lg:mx-auto lg:mb-6 lg:w-full lg:max-w-lg lg:rounded-[1.75rem]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-line" />
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="ios-section text-xl">Redigera uppdrag</h2>
          <button type="button" aria-label="Stäng" onClick={onClose} className="grid size-9 place-items-center rounded-full bg-sand">
            <X className="size-4" />
          </button>
        </div>
        <p className="mb-3 text-[1rem] text-muted">{service?.name ?? "Uppdrag"}</p>

        {!editable ? (
          <p className="mb-3 rounded-2xl bg-sand px-3 py-2 text-[1rem]">Det här uppdraget är avslutat och kan inte längre redigeras.</p>
        ) : null}

        {service?.subcategories?.length ? (
          <div className="mb-4">
            <p className="mb-2 text-[1rem] font-semibold">Vad ska göras?</p>
            <div className="flex flex-wrap gap-2">
              {service.subcategories.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={subcategoryId === item.id}
                  onClick={() => setSubcategoryId(item.id)}
                  className={cn(
                    "velio-tap rounded-full border px-3 py-1.5 text-[1rem]",
                    subcategoryId === item.id ? "border-[#111111] bg-[#111111] text-white" : "border-line bg-paper",
                  )}
                >
                  {item.name}
                </button>
              ))}
            </div>
            {subcategoryById(job.serviceId, subcategoryId)?.taxRelief ? (
              <p className="mt-2 text-[0.8125rem] text-muted">{subcategoryById(job.serviceId, subcategoryId)?.taxRelief?.label}</p>
            ) : null}
          </div>
        ) : null}

        <label className="mb-4 block">
          <span className="text-[1rem] font-semibold">Titel{needsDetail ? "" : " (valfritt)"}</span>
          <input
            value={title}
            maxLength={120}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={service?.name ?? "Titel"}
            className="mt-1.5 h-12 w-full rounded-2xl border border-line px-4 text-[1.0625rem] outline-none"
          />
        </label>

        <label className="mb-4 block">
          <span className="text-[1rem] font-semibold">Beskrivning</span>
          <textarea
            value={text}
            maxLength={8000}
            onChange={(event) => setText(event.target.value)}
            className="mt-1.5 h-28 w-full resize-none rounded-2xl border border-line px-4 py-3 text-[1.0625rem] outline-none"
          />
        </label>

        <label className="mb-2 block">
          <span className="text-[1rem] font-semibold">När</span>
          <input
            value={when}
            maxLength={300}
            onChange={(event) => setWhen(event.target.value)}
            placeholder="Till exempel Så snart som möjligt"
            className="mt-1.5 h-12 w-full rounded-2xl border border-line px-4 text-[1.0625rem] outline-none"
          />
        </label>
        {when !== "Så snart som möjligt" ? (
          <button type="button" onClick={() => setWhen("Så snart som möjligt")} className="mb-4 rounded-full border border-line px-3 py-1.5 text-[1rem] font-semibold">
            Så snart som möjligt
          </button>
        ) : (
          <div className="mb-4" />
        )}

        <div className="mb-4">
          <p className="mb-1.5 text-[1rem] font-semibold">Plats</p>
          <AddressSearch
            picked={address}
            onPick={(hit) => {
              setAddress(hit);
              setAddressChanged(true);
            }}
            onClear={() => {
              setAddress(null);
              setAddressChanged(true);
            }}
          />
        </div>

        <div className="mb-4">
          <p className="mb-1.5 text-[1rem] font-semibold">Pris</p>
          {priceLocked ? (
            <p className="rounded-2xl bg-sand px-3 py-2 text-[1rem]">Priset är låst efter betalning. Använd tillägg vid behov.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1 rounded-[1.15rem] bg-sand p-1">
                {priceModes.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={priceMode === id}
                    onClick={() => {
                      setPriceMode(id);
                      if (id === "quote") {
                        setBudget("");
                        setEstHours("");
                      }
                    }}
                    className={cn("h-11 rounded-[0.9rem] text-[1rem] font-semibold", priceMode === id ? "bg-[#111111] text-white" : "text-ink")}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {priceMode !== "quote" ? (
                <label className="mt-3 flex items-center gap-2 rounded-2xl border border-line px-4">
                  <input
                    inputMode="numeric"
                    value={budget}
                    onChange={(event) => setBudget(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder={priceMode === "hourly" ? "Kr per timme" : priceMode === "budget" ? "Högsta belopp" : "Belopp"}
                    aria-label={priceMode === "hourly" ? "Timpris i kronor" : priceMode === "budget" ? "Budget i kronor" : "Fast pris i kronor"}
                    className="h-12 min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none"
                  />
                  <span className="text-[1rem] font-semibold text-muted">{priceMode === "hourly" ? "kr/tim" : "kr"}</span>
                </label>
              ) : null}
              {priceMode === "hourly" ? (
                <label className="mt-3 flex items-center gap-2 rounded-2xl border border-line px-4">
                  <input
                    inputMode="decimal"
                    value={estHours}
                    onChange={(event) => setEstHours(event.target.value.replace(/[^\d.,]/g, "").slice(0, 5))}
                    placeholder="Uppskattade timmar, valfritt"
                    aria-label="Uppskattade timmar"
                    className="h-12 min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none"
                  />
                  <span className="text-[1rem] font-semibold text-muted">tim</span>
                </label>
              ) : null}
            </>
          )}
        </div>

        {error ? (
          <p role="alert" className="mb-3 text-[1rem] font-semibold text-red-600">
            {error}
          </p>
        ) : null}

        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="h-12 flex-1 rounded-full border border-line text-[1rem] font-semibold">
            Avbryt
          </button>
          <button
            type="button"
            disabled={busy || !editable}
            onClick={() => {
              if (!editable) {
                showToast("Uppdraget kan inte längre redigeras");
                return;
              }
              void save();
            }}
            className="h-12 flex-1 rounded-full bg-[#111111] text-[1rem] font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Sparar…" : "Spara ändringar"}
          </button>
        </div>
      </div>
    </div>,
    host,
  );
}
