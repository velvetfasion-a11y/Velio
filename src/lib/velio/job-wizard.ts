export type JobWizardContext = {
  serviceId: string | null;
  subcategoryId?: string | null;
};

/** Every new wizard starts from the entry point, never from an old draft or a previously browsed category. */
export function resolveJobWizardContext(
  explicit: JobWizardContext | undefined,
  current: { screen: string; serviceId: string | null },
): JobWizardContext {
  if (explicit !== undefined) {
    return {
      serviceId: explicit.serviceId || null,
      subcategoryId: explicit.serviceId ? explicit.subcategoryId || null : null,
    };
  }
  if (current.screen === "service" && current.serviceId) {
    return { serviceId: current.serviceId, subcategoryId: null };
  }
  return { serviceId: null, subcategoryId: null };
}

/** Resuming is always a manual action. The category the wizard was opened from still wins. */
export function resumedJobCategory(
  current: JobWizardContext,
  draft: { serviceId: string | null; subcategoryId: string | null },
): JobWizardContext & { sameCategory: boolean } {
  const sameCategory = !current.serviceId || current.serviceId === draft.serviceId;
  if (!sameCategory) {
    return { ...current, sameCategory: false };
  }
  return {
    serviceId: current.serviceId ?? draft.serviceId ?? null,
    subcategoryId: draft.subcategoryId ?? current.subcategoryId ?? null,
    sameCategory: true,
  };
}

export const MAX_JOB_PHOTOS = 5;
export const JOB_PHOTO_MAX_CHARS = 60_000;

export function isJobPhotoData(value: unknown): value is string {
  return typeof value === "string" &&
    value.length <= 150_000 &&
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
}

/** Reads the same job fields as the admin job sheet. */
export function jobPhotosFromData(data: Record<string, unknown>): string[] {
  const result: string[] = [];
  for (const list of [data.photos, data.images, data.photoUrls, data.imageUrls]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const src = typeof item === "string" ? item :
        item && typeof item === "object" && typeof (item as { url?: unknown }).url === "string"
          ? (item as { url: string }).url : "";
      if ((isJobPhotoData(src) || /^https:\/\//i.test(src)) && !result.includes(src)) result.push(src);
      if (result.length >= MAX_JOB_PHOTOS) return result;
    }
  }
  return result;
}

export function photosForNewJob(input: unknown): string[] {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > MAX_JOB_PHOTOS || !input.every(isJobPhotoData)) {
    throw new Error("Bilderna kunde inte sparas. Välj högst 5 bilder.");
  }
  return [...input];
}
