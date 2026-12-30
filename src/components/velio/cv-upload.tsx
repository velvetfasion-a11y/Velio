"use client";

import { useEffect, useState } from "react";
import { FileText, ShieldCheck, Trash2, Upload } from "lucide-react";
import { deleteHelperCv, getHelperCvStatus, uploadHelperCv, type HelperCvStatus } from "@/lib/velio/cv-api";
import { isCloudActive } from "@/lib/firebase/session";
import { useVelio } from "@/lib/velio/store";

const MAX_BYTES = 450 * 1024;
const CONSENT_TEXT =
  "Jag godkänner att VELIO:s AI läser mitt CV för att matcha mig med kunder. CV:t visas aldrig publikt.";

export function CvUploadCard({ onStatusChange }: { onStatusChange?: (hasCv: boolean) => void }) {
  const showToast = useVelio((s) => s.showToast);
  const [status, setStatus] = useState<HelperCvStatus>({ hasCv: false });
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false);
  const [pickedFile, setPickedFile] = useState<{ name: string; base64: string } | null>(null);

  useEffect(() => {
    if (!isCloudActive()) return;
    let active = true;
    void getHelperCvStatus()
      .then((res) => {
        if (!active) return;
        setStatus(res);
        onStatusChange?.(Boolean(res.hasCv));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [onStatusChange]);

  const handleFile = (file: File | null) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      showToast("Välj en PDF-fil.");
      return;
    }
    if (file.size > MAX_BYTES) {
      showToast("PDF-filen får vara högst 450 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!result) return;
      setPickedFile({ name: file.name, base64: result });
    };
    reader.readAsDataURL(file);
  };

  const handleUpload = async () => {
    if (!pickedFile) return showToast("Välj en PDF-fil först.");
    if (!consent) return showToast("Godkänn villkoren för CV-analys först.");
    setLoading(true);
    try {
      const res = await uploadHelperCv({
        fileName: pickedFile.name,
        pdfBase64: pickedFile.base64,
        consent: true,
      });
      setStatus(res);
      setPickedFile(null);
      onStatusChange?.(true);
      showToast("CV uppladdat privat.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Kunde inte ladda upp CV.");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    setLoading(true);
    try {
      await deleteHelperCv();
      setStatus({ hasCv: false });
      setPickedFile(null);
      setConsent(false);
      onStatusChange?.(false);
      showToast("CV borttaget.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Kunde inte ta bort CV.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#ECEEF1] bg-white p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#F3F4F6] text-[#111111]">
          <FileText className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.9375rem] font-bold text-[#111111]">CV & kvalifikationer (valfritt)</p>
          <p className="mt-0.5 text-[0.8125rem] leading-snug text-[#6B7280]">
            Ladda upp ditt CV som PDF. Det sparas privat, visas aldrig publikt och används bara för matchning.
          </p>
        </div>
      </div>

      {status.hasCv ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-[#F8FAFC] px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[0.875rem] font-semibold text-[#111111]">{status.fileName || "cv.pdf"}</p>
            <p className="flex items-center gap-1 text-[0.75rem] text-emerald-700">
              <ShieldCheck className="size-3.5 shrink-0" />
              <span>Sparat privat</span>
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleDelete()}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-red-200 bg-white px-3 text-[0.8125rem] font-semibold text-red-700 disabled:opacity-50"
          >
            <Trash2 className="size-3.5" />
            <span>Ta bort</span>
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#D1D5DB] bg-[#F9FAFB] px-3 py-3 text-[0.875rem] font-semibold text-[#111111]">
            <Upload className="size-4" />
            <span className="truncate">{pickedFile ? pickedFile.name : "Välj PDF (max 450 KB)"}</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
            />
          </label>

          <label className="flex items-start gap-2.5 text-[0.8125rem] leading-snug text-[#4B5563]">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5 size-4 shrink-0 rounded border-[#D1D5DB] accent-[#111111]"
            />
            <span>{CONSENT_TEXT}</span>
          </label>

          <button
            type="button"
            disabled={loading || !pickedFile || !consent}
            onClick={() => void handleUpload()}
            className="h-10 w-full rounded-full bg-[#111111] px-4 text-[0.875rem] font-bold text-white disabled:opacity-40"
          >
            {loading ? "Laddar upp…" : "Ladda upp CV privat"}
          </button>
        </div>
      )}
    </div>
  );
}
