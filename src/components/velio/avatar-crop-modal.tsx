"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  CROP_OUTPUT_SIZE,
  MAX_ZOOM,
  MIN_ZOOM,
  centeredTransform,
  clampOffset,
  displayScale,
  panBy,
  sourceRect,
  zoomAround,
  type CropTransform,
} from "@/lib/velio/avatar-crop";

const MAX_VIEWPORT = 280;
const MIN_VIEWPORT = 200;

type Point = { x: number; y: number };

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Draw the visible square of the image onto a 480x480 JPEG. */
export function renderCrop(img: HTMLImageElement, transform: CropTransform, viewport: number, outputSize = CROP_OUTPUT_SIZE): string {
  const rect = sourceRect(transform, img.naturalWidth, img.naturalHeight, viewport);
  const canvas = document.createElement("canvas");
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outputSize, outputSize);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, outputSize, outputSize);
  return canvas.toDataURL("image/jpeg", 0.86);
}

export function AvatarCropModal({
  file,
  onCancel,
  onSave,
  forJob = false,
}: {
  file: File;
  onCancel: () => void;
  onSave: (dataUrl: string) => void;
  forJob?: boolean;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [imageSize, setImageSize] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [viewport, setViewport] = useState(MAX_VIEWPORT);
  const [transform, setTransform] = useState<CropTransform>({ zoom: 1, offsetX: 0, offsetY: 0 });
  const [saving, setSaving] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{ startDist: number; startZoom: number; lastMid: Point } | null>(null);
  const transformRef = useRef(transform);
  transformRef.current = transform;

  // Load the picked file. <img> applies EXIF orientation, so drawImage is upright.
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    setImageSize(null);
    setFailed(false);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Fit the circle to small phones.
  useEffect(() => {
    const fit = () => {
      const width = window.innerWidth - 64;
      const height = window.innerHeight - 330;
      setViewport(Math.round(Math.max(MIN_VIEWPORT, Math.min(MAX_VIEWPORT, width, height))));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // Re-center when the viewport size changes before the user has moved anything is not needed:
  // keep the current image point centered instead.
  const prevViewport = useRef(viewport);
  useEffect(() => {
    const before = prevViewport.current;
    prevViewport.current = viewport;
    if (!imageSize || before === viewport) return;
    setTransform((current) => {
      const ratio = viewport / before;
      return {
        zoom: current.zoom,
        ...clampOffset(
          current.offsetX * ratio,
          current.offsetY * ratio,
          imageSize.w,
          imageSize.h,
          viewport,
          current.zoom,
        ),
      };
    });
  }, [viewport, imageSize]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onCancel]);

  // Block iOS gesture zoom / page scroll while touching the stage.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const block = (event: TouchEvent) => event.preventDefault();
    stage.addEventListener("touchstart", block, { passive: false });
    stage.addEventListener("touchmove", block, { passive: false });
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!imageSize) return;
      const rect = stage.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.002);
      setTransform((current) =>
        zoomAround(current, current.zoom * factor, imageSize.w, imageSize.h, viewport, event.clientX - rect.left, event.clientY - rect.top),
      );
    };
    stage.addEventListener("wheel", wheel, { passive: false });
    return () => {
      stage.removeEventListener("touchstart", block);
      stage.removeEventListener("touchmove", block);
      stage.removeEventListener("wheel", wheel);
    };
  }, [imageSize, viewport, src]);

  const onImageLoad = () => {
    const img = imgRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) {
      setFailed(true);
      return;
    }
    const size = { w: img.naturalWidth, h: img.naturalHeight };
    setImageSize(size);
    setTransform(centeredTransform(size.w, size.h, viewport));
  };

  const localPoint = (event: ReactPointerEvent): Point => {
    const rect = stageRef.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };

  const beginPinch = () => {
    const pts = [...pointers.current.values()];
    if (pts.length < 2) {
      gesture.current = null;
      return;
    }
    gesture.current = {
      startDist: Math.max(1, distance(pts[0], pts[1])),
      startZoom: transformRef.current.zoom,
      lastMid: midpoint(pts[0], pts[1]),
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!imageSize) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* capture is best-effort */
    }
    pointers.current.set(event.pointerId, localPoint(event));
    if (pointers.current.size >= 2) beginPinch();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!imageSize || !pointers.current.has(event.pointerId)) return;
    event.preventDefault();
    const previous = pointers.current.get(event.pointerId)!;
    const next = localPoint(event);
    pointers.current.set(event.pointerId, next);

    if (pointers.current.size >= 2) {
      const pts = [...pointers.current.values()];
      if (!gesture.current) beginPinch();
      const g = gesture.current;
      if (!g) return;
      const mid = midpoint(pts[0], pts[1]);
      const targetZoom = g.startZoom * (distance(pts[0], pts[1]) / g.startDist);
      setTransform((current) => {
        const zoomed = zoomAround(current, targetZoom, imageSize.w, imageSize.h, viewport, g.lastMid.x, g.lastMid.y);
        return panBy(zoomed, mid.x - g.lastMid.x, mid.y - g.lastMid.y, imageSize.w, imageSize.h, viewport);
      });
      g.lastMid = mid;
      return;
    }

    const dx = next.x - previous.x;
    const dy = next.y - previous.y;
    setTransform((current) => panBy(current, dx, dy, imageSize.w, imageSize.h, viewport));
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size >= 2) beginPinch();
    else gesture.current = null;
  };

  const onSlider = (value: number) => {
    if (!imageSize) return;
    setTransform((current) => zoomAround(current, value, imageSize.w, imageSize.h, viewport));
  };

  const save = useCallback(() => {
    const img = imgRef.current;
    if (!img || !imageSize || saving) return;
    setSaving(true);
    try {
      onSave(renderCrop(img, transformRef.current, viewport, forJob ? 900 : CROP_OUTPUT_SIZE));
    } catch {
      setSaving(false);
      setFailed(true);
    }
  }, [imageSize, onSave, saving, viewport, forJob]);

  if (typeof document === "undefined") return null;

  const scale = imageSize ? displayScale(imageSize.w, imageSize.h, viewport, transform.zoom) : 1;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={forJob ? "Justera bild" : "Justera profilbild"}
      className="fixed inset-0 z-[300] flex flex-col bg-white text-[#111111]"
      style={{ paddingTop: "var(--velio-safe-top, env(safe-area-inset-top, 0px))" }}
    >
      <div className="flex items-center justify-between px-5 pt-3 pb-1">
        <button type="button" onClick={onCancel} className="min-h-11 px-1 text-[1.0625rem] font-medium text-[#111111]">
          Avbryt
        </button>
        <h2 className="text-[1.0625rem] font-semibold">{forJob ? "Justera bild" : "Justera profilbild"}</h2>
        <span className="min-w-[4.2rem]" aria-hidden="true" />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-6">
        <div
          ref={stageRef}
          className="relative touch-none select-none"
          style={{ width: viewport, height: viewport, touchAction: "none", WebkitUserSelect: "none" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
        >
          <div className="absolute inset-0 overflow-hidden">
          {src ? (
            <img
              ref={imgRef}
              src={src}
              alt=""
              draggable={false}
              onLoad={onImageLoad}
              onError={() => setFailed(true)}
              className="pointer-events-none absolute top-0 left-0 max-w-none"
              style={
                imageSize
                  ? {
                      width: imageSize.w * scale,
                      height: imageSize.h * scale,
                      transform: `translate3d(${transform.offsetX}px, ${transform.offsetY}px, 0)`,
                    }
                  : { opacity: 0 }
              }
            />
          ) : null}
          </div>
          {/* Dark mask outside the circle, with a crisp white ring. */}
          {!forJob ? <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(circle closest-side at 50% 50%, transparent calc(100% - 1px), rgba(11,11,12,0.48) 100%)",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-full"
            style={{ boxShadow: "inset 0 0 0 2px #ffffff, 0 0 0 1px rgba(17,17,17,0.14)" }}
          />
          </> : null}
          {!imageSize && !failed ? (
            <div className="absolute inset-0 grid place-items-center bg-[#F3F4F6] text-[0.9375rem] text-[#4B5563]">Laddar bild…</div>
          ) : null}
        </div>
        <p className="mt-5 text-center text-[0.9375rem] text-[#4B5563]">
          {failed ? "Bilden kunde inte läsas. Prova en annan bild." : "Dra och zooma så att bilden sitter rätt"}
        </p>

        <div className="mt-4 flex w-full max-w-[320px] items-center gap-3">
          <span className="w-6 text-[0.8125rem] font-semibold text-[#4B5563]">1×</span>
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.01}
            value={transform.zoom}
            disabled={!imageSize}
            onChange={(event) => onSlider(Number(event.target.value))}
            aria-label="Zooma"
            className="h-11 flex-1 accent-[#111111]"
          />
          <span className="w-6 text-right text-[0.8125rem] font-semibold text-[#4B5563]">3×</span>
        </div>
      </div>

      <div
        className="flex gap-3 px-5 pt-2"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1.25rem)" }}
      >
        <button
          type="button"
          onClick={onCancel}
          className="min-h-12 flex-1 rounded-full border border-[#E5E7EB] bg-white text-[1.0625rem] font-semibold text-[#111111]"
        >
          Avbryt
        </button>
        <button
          type="button"
          onClick={save}
          disabled={!imageSize || failed || saving}
          className="min-h-12 flex-1 rounded-full bg-[#111111] text-[1.0625rem] font-semibold text-white disabled:opacity-40"
        >
          Spara
        </button>
      </div>
    </div>,
    document.body,
  );
}
