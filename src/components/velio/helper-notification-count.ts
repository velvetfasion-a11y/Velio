import { isJobOpenToWorkers } from "@/lib/velio/job-availability";
import { useVelio } from "@/lib/velio/store";
import { chatRoleForPeer, chatVisibleInMode } from "@/lib/velio/chat-roles";
import { unreadCount } from "@/components/velio/chat-chrome";

export function useHelperNotificationCounts() {
  const listing = useVelio((state) => state.listing);
  const posted = useVelio((state) => state.posted);
  const chats = useVelio((state) => state.chats);
  const loggedIn = useVelio((state) => state.loggedIn);
  const accountId = useVelio((state) => state.accountId);
  // Unread helper chats plus new matching missions/requests.
  const helperTradeIds = listing ? (listing.serviceIds?.length ? listing.serviceIds : listing.serviceId ? [listing.serviceId] : []) : [];
  const helperOpenMissionsCount =
    loggedIn && listing
      ? posted.filter(
          (job) =>
            isJobOpenToWorkers(job) &&
            job.ownerId !== accountId &&
            (!job.directWorkerId || job.directWorkerId === accountId) &&
            (helperTradeIds.length === 0 || helperTradeIds.includes(job.serviceId)),
        ).length
      : 0;
  const helperUnreadChats =
    loggedIn && listing
      ? Object.entries(chats).reduce((sum, [peerId, msgs]) => {
          const role = chatRoleForPeer(peerId, accountId ?? "", { jobs: posted });
          if (!chatVisibleInMode(role, "business")) return sum;
          return sum + unreadCount(peerId, msgs);
        }, 0)
      : 0;
  const helperNotifCount = helperOpenMissionsCount + helperUnreadChats;
  return {
    missions: loggedIn && listing ? helperOpenMissionsCount : 0,
    chats: loggedIn && listing ? helperUnreadChats : 0,
    total: loggedIn && listing ? helperNotifCount : 0,
  };
}

export function useHelperNotificationCount() {
  return useHelperNotificationCounts().total;
}
