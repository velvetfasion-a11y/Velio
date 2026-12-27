/**
 * Pure geometry for the circular profile-photo cropper.
 *
 * Model: a square viewport of side `viewport` (CSS px) shows a circle.
 * The image is drawn at scale = coverScale * zoom, with its top-left corner
 * at (offsetX, offsetY) relative to the viewport's top-left corner.
 * zoom is a multiplier on top of the cover scale, between MIN_ZOOM and MAX_ZOOM.
 */

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 3;
/** Output square in pixels. The upload pipeline later caps avatars at 480 px. */
export const CROP_OUTPUT_SIZE = 480;

export type CropTransform = {
  zoom: number;
  offsetX: number;
  offsetY: number;
};

export type SourceRect = { sx: number; sy: number; sw: number; sh: number };

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** Smallest scale at which the image fully covers the square viewport. */
export function coverScale(imageWidth: number, imageHeight: number, viewport: number): number {
  if (!(imageWidth > 0) || !(imageHeight > 0) || !(viewport > 0)) return 1;
  return Math.max(viewport / imageWidth, viewport / imageHeight);
}

export function displayScale(imageWidth: number, imageHeight: number, viewport: number, zoom: number): number {
  return coverScale(imageWidth, imageHeight, viewport) * clampZoom(zoom);
}

/** Keep the image covering the whole viewport: offsets stay within [viewport - drawn, 0]. */
export function clampOffset(
  offsetX: number,
  offsetY: number,
  imageWidth: number,
  imageHeight: number,
  viewport: number,
  zoom: number,
): { offsetX: number; offsetY: number } {
  const scale = displayScale(imageWidth, imageHeight, viewport, zoom);
  const drawnW = imageWidth * scale;
  const drawnH = imageHeight * scale;
  const minX = Math.min(0, viewport - drawnW);
  const minY = Math.min(0, viewport - drawnH);
  const x = Number.isFinite(offsetX) ? offsetX : minX / 2;
  const y = Number.isFinite(offsetY) ? offsetY : minY / 2;
  return {
    offsetX: Math.min(0, Math.max(minX, x)),
    offsetY: Math.min(0, Math.max(minY, y)),
  };
}

/** Image centered in the viewport at the given zoom. */
export function centeredTransform(imageWidth: number, imageHeight: number, viewport: number, zoom = MIN_ZOOM): CropTransform {
  const z = clampZoom(zoom);
  const scale = displayScale(imageWidth, imageHeight, viewport, z);
  const offsetX = (viewport - imageWidth * scale) / 2;
  const offsetY = (viewport - imageHeight * scale) / 2;
  return { zoom: z, ...clampOffset(offsetX, offsetY, imageWidth, imageHeight, viewport, z) };
}

/**
 * Change zoom while keeping the image point under `anchor` (viewport coords)
 * stationary. Anchor defaults to the viewport center.
 */
export function zoomAround(
  current: CropTransform,
  nextZoom: number,
  imageWidth: number,
  imageHeight: number,
  viewport: number,
  anchorX = viewport / 2,
  anchorY = viewport / 2,
): CropTransform {
  const z0 = clampZoom(current.zoom);
  const z1 = clampZoom(nextZoom);
  const s0 = displayScale(imageWidth, imageHeight, viewport, z0);
  const s1 = displayScale(imageWidth, imageHeight, viewport, z1);
  const imageX = (anchorX - current.offsetX) / s0;
  const imageY = (anchorY - current.offsetY) / s0;
  const offsetX = anchorX - imageX * s1;
  const offsetY = anchorY - imageY * s1;
  return { zoom: z1, ...clampOffset(offsetX, offsetY, imageWidth, imageHeight, viewport, z1) };
}

export function panBy(
  current: CropTransform,
  dx: number,
  dy: number,
  imageWidth: number,
  imageHeight: number,
  viewport: number,
): CropTransform {
  const zoom = clampZoom(current.zoom);
  return {
    zoom,
    ...clampOffset(current.offsetX + dx, current.offsetY + dy, imageWidth, imageHeight, viewport, zoom),
  };
}

/** Square of the image (in image pixels) that is visible inside the viewport. Always inside the image. */
export function sourceRect(
  transform: CropTransform,
  imageWidth: number,
  imageHeight: number,
  viewport: number,
): SourceRect {
  const zoom = clampZoom(transform.zoom);
  const scale = displayScale(imageWidth, imageHeight, viewport, zoom);
  const { offsetX, offsetY } = clampOffset(transform.offsetX, transform.offsetY, imageWidth, imageHeight, viewport, zoom);
  let size = viewport / scale;
  size = Math.min(size, imageWidth, imageHeight);
  let sx = -offsetX / scale;
  let sy = -offsetY / scale;
  sx = Math.min(Math.max(0, sx), Math.max(0, imageWidth - size));
  sy = Math.min(Math.max(0, sy), Math.max(0, imageHeight - size));
  return { sx, sy, sw: size, sh: size };
}
