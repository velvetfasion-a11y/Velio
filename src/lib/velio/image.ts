/**
 * Shrink an image data URL until it fits a Firestore field (Cloud Storage is off on the Spark plan).
 * Returns a JPEG data URL of at most `maxChars` characters, or null if it cannot get that small.
 */
export async function compressDataUrl(src: string, maxChars = 100_000, maxSide = 720): Promise<string | null> {
  if (typeof window === "undefined" || !src.startsWith("data:image/")) return null;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("bild"));
    el.src = src;
  }).catch(() => null);
  if (!img) return null;
  let side = Math.min(maxSide, Math.max(img.width, img.height));
  for (let round = 0; round < 6; round += 1) {
    const scale = Math.min(1, side / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.78, 0.66, 0.54]) {
      const out = canvas.toDataURL("image/jpeg", quality);
      if (out.length <= maxChars) return out;
    }
    side = Math.round(side * 0.75);
  }
  return null;
}
