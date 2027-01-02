"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, Crop, LoaderCircle, X } from "lucide-react";
import { AvatarCropModal } from "@/components/velio/avatar-crop-modal";
import { compressDataUrl } from "@/lib/velio/image";
import { JOB_PHOTO_MAX_CHARS, MAX_JOB_PHOTOS } from "@/lib/velio/job-wizard";
import { moderateUpload, type ModerationDecision } from "@/lib/velio/moderation";
import { ModerationNotice, ModerationResultSheet } from "@/components/velio/moderation-ui";

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("bild"));
    reader.onerror = () => reject(new Error("bild"));
    reader.readAsDataURL(file);
  });
}

async function compressFile(file: File): Promise<string> {
  const src = await readFile(file);
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("bild"));
    el.src = src;
  });
  // Draw onto white so transparent images do not turn black; re-encoding also removes EXIF location data.
  const side = Math.min(1200, Math.max(image.naturalWidth, image.naturalHeight));
  const scale = side / Math.max(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("bild");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const compressed = await compressDataUrl(canvas.toDataURL("image/jpeg", 0.9), JOB_PHOTO_MAX_CHARS, 960);
  if (!compressed) throw new Error("bild");
  return compressed;
}

async function fileFromDataUrl(src: string): Promise<File> {
  const blob = await (await fetch(src)).blob();
  return new File([blob], "arbete.jpg", { type: blob.type || "image/jpeg" });
}

export function JobPhotoPicker({
  photos,
  onChange,
  busy,
  onBusy,
  onPendingReview,
}: {
  photos: string[];
  onChange: (photos: string[]) => void;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onPendingReview?: (reportId: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const [moderationSheet, setModerationSheet] = useState<Exclude<ModerationDecision, "allow"> | null>(null);
  const [crop, setCrop] = useState<{ index: number; file: File } | null>(null);
  const latest = useRef(photos);
  latest.current = photos;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const add = async (files: File[]) => {
    if (!files.length || lock.current) return;
    lock.current = true;
    onBusy(true);
    setError("");
    const remaining = MAX_JOB_PHOTOS - latest.current.length;
    const added: string[] = [];
    let failed = false;
    try {
      for (const file of files.slice(0, remaining)) {
        try {
          if (file.type && !file.type.startsWith("image/")) throw new Error("bild");
          added.push(await compressFile(file));
        } catch {
          failed = true;
        }
      }
      if (added.length) {
        const mod = await moderateUpload({ type: "job_photo", images: added });
        if (mod.decision === "block") {
          if (mounted.current) setModerationSheet("block");
          return;
        }
        if (mod.decision === "review") {
          onPendingReview?.(mod.reportId ?? null);
          if (mounted.current) setModerationSheet("review");
        }
        onChange([...latest.current, ...added].slice(0, MAX_JOB_PHOTOS));
      }
      if (mounted.current) {
        if (failed) setError("En bild kunde inte läsas. Prova en annan bild.");
        else if (files.length > remaining) setError("Högst 5 bilder.");
      }
    } finally {
      lock.current = false;
      onBusy(false);
    }
  };

  const openCrop = async (index: number) => {
    if (busy) return;
    try {
      const file = await fileFromDataUrl(photos[index]);
      setCrop({ index, file });
    } catch {
      setError("Bilden kunde inte läsas. Prova en annan bild.");
    }
  };

  const saveCrop = async (cropped: string) => {
    if (!crop) return;
    const index = crop.index;
    setCrop(null);
    lock.current = true;
    onBusy(true);
    try {
      const compressed = await compressDataUrl(cropped, JOB_PHOTO_MAX_CHARS, 960);
      if (!compressed) throw new Error("bild");
      onChange(latest.current.map((photo, i) => i === index ? compressed : photo));
    } catch {
      setError("Bilden kunde inte läsas. Prova en annan bild.");
    } finally {
      lock.current = false;
      onBusy(false);
    }
  };

  return (
    <div className="mt-4" data-testid="job-photo-picker">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-semibold">Lägg till bild</p>
        <span className="text-[0.875rem] text-muted">Valfritt · {photos.length}/{MAX_JOB_PHOTOS}</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {photos.map((photo, index) => (
          <div key={index} className="velio-pop-in relative aspect-square min-w-0 overflow-hidden rounded-2xl border border-line bg-white">
            <button type="button" onClick={() => void openCrop(index)} disabled={busy} aria-label={`Beskär bild ${index + 1}`} className="block h-full w-full">
              <img src={photo} alt="" className="h-full w-full object-cover" />
              <span className="absolute bottom-1.5 left-1.5 grid size-6 place-items-center rounded-full bg-white/90 text-[#111111]" aria-hidden>
                <Crop className="size-3.5" />
              </span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setError("");
                onChange(latest.current.filter((_, i) => i !== index));
              }}
              aria-label={`Ta bort bild ${index + 1}`}
              className="absolute top-0 right-0 grid size-10 place-items-center"
            >
              <span className="grid size-7 place-items-center rounded-full bg-[#111111] text-white shadow" aria-hidden><X className="size-4" /></span>
            </button>
          </div>
        ))}
        {photos.length < MAX_JOB_PHOTOS ? (
          <button
            type="button"
            aria-label="Lägg till bild"
            disabled={busy}
            onClick={() => input.current?.click()}
            className={`velio-tap flex min-w-0 items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#BFC3C8] bg-white text-[#111111] ${photos.length ? "aspect-square flex-col" : "col-span-3 min-h-20"}`}
          >
            {busy ? <LoaderCircle className="size-7 animate-spin" aria-hidden /> : <Camera className="size-7" aria-hidden />}
            <span className="text-center text-[0.875rem] font-semibold">{busy ? "Laddar…" : "Lägg till bild"}</span>
          </button>
        ) : null}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        data-testid="job-photo-input"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void add(files);
        }}
      />
      {error ? <p role="alert" className="mt-2 text-[0.875rem] text-red-600">{error}</p> : null}
      {crop ? <AvatarCropModal forJob file={crop.file} onCancel={() => setCrop(null)} onSave={(cropped) => void saveCrop(cropped)} /> : null}
    </div>
  );
}

export function JobPhotos({ photos }: { photos?: string[] }) {
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    if (open === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!photos?.length) return null;
  return (
    <div data-testid="job-photos" className="mt-3">
      <div className={`grid gap-2 ${photos.length === 1 ? "grid-cols-1" : photos.length === 2 || photos.length === 4 ? "grid-cols-2" : "grid-cols-3"}`}>
        {photos.map((photo, index) => (
          <button
            key={index}
            type="button"
            aria-label={`Visa bild ${index + 1}`}
            onClick={(event) => {
              event.stopPropagation();
              setOpen(index);
            }}
            className={`velio-tap min-w-0 overflow-hidden rounded-xl bg-[#F3F4F6] ${photos.length === 1 ? "h-52" : "aspect-square"}`}
          >
            <img src={photo} alt={`Bild ${index + 1} på arbetet`} loading="lazy" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      {open !== null && photos[open] && typeof document !== "undefined" ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Bild på arbetet"
          className="fixed inset-0 z-[320] flex items-center justify-center bg-black/90 p-3"
          onClick={(event) => {
            event.stopPropagation();
            setOpen(null);
          }}
        >
          <img src={photos[open]} alt={`Bild ${open + 1} på arbetet`} className="max-h-full max-w-full object-contain" />
          <button type="button" aria-label="Stäng bild" onClick={() => setOpen(null)} className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 grid size-11 place-items-center rounded-full bg-white text-[#111111]">
            <X className="size-5" />
          </button>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

export function JobPhotoCount({ photos }: { photos?: string[] }) {
  if (!photos?.length) return null;
  return (
    <span data-testid="job-photo-count" className="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[0.8125rem] font-semibold text-white">
      <Camera className="size-3.5" aria-hidden /> {photos.length}
    </span>
  );
}
