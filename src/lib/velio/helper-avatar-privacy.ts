/**
 * Helper profile photos stay hidden until the signed-in person has contacted that helper.
 * Individual helpers (Privatperson) show a dark person silhouette on white instead, both
 * when they have a photo and when they only had a letter initial.
 * Companies keep their picture. The owner always sees their own photo.
 * Pure functions only: no store import, so node tests can load this file directly.
 */

export type AvatarProvider = {
  id: string;
  goldUntil?: number;
  sellerKind?: "company" | "private";
  companyForm?: string;
  title?: string;
  about?: string;
  name?: string;
};

export type ContactMessage = { from: "me" | "them" | "system" | string };

export type ContactState = {
  accountId: string | null;
  chats: Record<string, ContactMessage[] | undefined>;
  peers?: Record<string, { id: string; providerId: string | null } | undefined>;
  conversationByProvider?: Record<string, string | undefined>;
  bookings?: { providerId: string }[];
  posted?: { ownerId?: string; workerId?: string }[];
  jobOffers?: { ownerId: string; jobOwnerId: string }[];
};

/** "biz-<uid>" and "<uid>" are the same person. */
export function bareId(id: string | null | undefined) {
  if (!id) return "";
  return id.startsWith("biz-") ? id.slice(4) : id;
}

function samePerson(a: string | null | undefined, b: string | null | undefined) {
  const left = bareId(a);
  return Boolean(left) && left === bareId(b);
}

/**
 * Company vs individual.
 * businesses/{uid}.companyForm is public and is written only when the seller registered as a
 * company (aktiebolag, enskild firma, ...); choosing Privatperson deletes it. sellerKind is not
 * stored publicly: the directory guesses it from the description and defaults to "company"
 * unless the text says "privatperson", so a private helper can arrive as sellerKind "company".
 * Therefore only an explicit companyForm marks a company. Everyone else is an individual.
 */
export function isCompanyHelper(provider: AvatarProvider): boolean {
  return Boolean(provider.companyForm);
}

export function isOwnHelper(providerId: string, accountId: string | null | undefined) {
  return samePerson(providerId, accountId);
}

function threadKeysFor(providerId: string, state: ContactState) {
  const keys = new Set<string>([providerId, bareId(providerId), `biz-${bareId(providerId)}`]);
  for (const [key, peer] of Object.entries(state.peers ?? {})) {
    if (!peer) continue;
    if (samePerson(peer.id, providerId) || samePerson(peer.providerId, providerId)) keys.add(key);
  }
  return [...keys];
}

/**
 * Contacted = a real chat message with that helper (from me or from them), a booking with them,
 * a job of mine they took, or an offer between us. Opening an empty chat, or the local
 * placeholder thread (system lines only), does not count.
 */
export function isHelperContacted(providerId: string, state: ContactState): boolean {
  if (!providerId) return false;
  for (const key of threadKeysFor(providerId, state)) {
    const messages = state.chats?.[key];
    if (messages?.some((message) => message.from === "me" || message.from === "them")) return true;
  }
  if ((state.bookings ?? []).some((booking) => samePerson(booking.providerId, providerId))) return true;
  const me = state.accountId;
  for (const job of state.posted ?? []) {
    if (samePerson(job.workerId, providerId) && (!me || !job.ownerId || samePerson(job.ownerId, me))) return true;
    // Helper looking at a customer: the customer posted a job this helper took.
    if (me && samePerson(job.ownerId, providerId) && samePerson(job.workerId, me)) return true;
  }
  for (const offer of state.jobOffers ?? []) {
    const between =
      (samePerson(offer.ownerId, providerId) && (!me || samePerson(offer.jobOwnerId, me))) ||
      (samePerson(offer.jobOwnerId, providerId) && (!me || samePerson(offer.ownerId, me)));
    if (between) return true;
  }
  return false;
}

/** True when the real profile photo may be shown to the current viewer. */
export function canShowHelperPhoto(provider: AvatarProvider, state: ContactState): boolean {
  if (isOwnHelper(provider.id, state.accountId)) return true;
  if (isCompanyHelper(provider)) return true;
  return isHelperContacted(provider.id, state);
}

/** True when the slot should draw the dark silhouette (hidden photo, or no photo uploaded). */
export function useSilhouetteAvatar(provider: AvatarProvider, state: ContactState, photo: string | undefined | null): boolean {
  if (!canShowHelperPhoto(provider, state)) return true;
  if (photo) return false;
  // Contacted or own individual without a photo: silhouette instead of a letter.
  return !isCompanyHelper(provider);
}

export type OwnProviderRef = {
  id: string;
  ownerUid?: string | null;
  uid?: string | null;
  userId?: string | null;
};

export type OwnProviderViewer = {
  accountId: string | null | undefined;
  loggedIn?: boolean;
};

/**
 * The signed-in person's own helper listing.
 * Same identity rule as isOwnHelper / ownBusiness: the listing id is the uid or "biz-<uid>".
 * Signed-out viewers (no accountId, or loggedIn false) never own a listing here.
 */
export function isOwnProvider(provider: OwnProviderRef, viewer: OwnProviderViewer): boolean {
  if (viewer.loggedIn === false) return false;
  const me = viewer.accountId;
  if (!me) return false;
  return (
    isOwnHelper(provider.id, me) ||
    isOwnHelper(provider.ownerUid ?? "", me) ||
    isOwnHelper(provider.uid ?? "", me) ||
    isOwnHelper(provider.userId ?? "", me)
  );
}

/** Customer discovery: drop the signed-in person's own helper profile, keep everyone else. */
export function excludeOwnProviders<T extends OwnProviderRef>(providers: T[], viewer: OwnProviderViewer): T[] {
  if (viewer.loggedIn === false || !viewer.accountId) return providers;
  return providers.filter((provider) => !isOwnProvider(provider, viewer));
}
