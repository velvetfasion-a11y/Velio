/**
 * Which role the signed-in user has in a chat with a peer, from the offers and jobs they can see.
 * - "customer": the peer made an offer on one of my jobs, or the peer is the helper on a job I posted.
 * - "helper": I made an offer on one of the peer's jobs.
 * - "both": both are true (two people can hire each other for different jobs).
 * - "unknown": no offer or job links us yet.
 * Used so the customer view lists chats where I am the customer and the helper view chats where I am the helper.
 */
export type ChatRole = "customer" | "helper" | "both" | "unknown";

type OfferLike = { ownerId: string; jobOwnerId: string; status?: string };
type JobLike = { ownerId?: string; workerId?: string };

export function chatRoleForPeer(
  peerId: string,
  uid: string,
  data: { offers?: OfferLike[]; jobs?: JobLike[] },
): ChatRole {
  if (!peerId || !uid || peerId === uid) return "unknown";
  const offers = data.offers || [];
  const jobs = data.jobs || [];
  const asCustomer =
    offers.some((offer) => offer.jobOwnerId === uid && offer.ownerId === peerId) ||
    jobs.some((job) => job.ownerId === uid && job.workerId === peerId);
  const asHelper =
    offers.some((offer) => offer.ownerId === uid && offer.jobOwnerId === peerId) ||
    jobs.some((job) => job.ownerId === peerId && job.workerId === uid);
  if (asCustomer && asHelper) return "both";
  if (asCustomer) return "customer";
  if (asHelper) return "helper";
  return "unknown";
}

/** Customer view hides chats where I am only the helper; helper view hides chats where I am only the customer. */
export function chatVisibleInMode(role: ChatRole, mode: "customer" | "business" | string) {
  if (mode === "business") return role !== "customer";
  return role !== "helper";
}
