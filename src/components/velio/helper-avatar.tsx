"use client";

import type { ReactNode } from "react";
import { useVelio } from "@/lib/velio/store";
import {
  canShowHelperPhoto,
  useSilhouetteAvatar,
  type AvatarProvider,
} from "@/lib/velio/helper-avatar-privacy";
import { cn } from "@/lib/cn";

/** Dark head-and-shoulders silhouette on pure white, with a hairline border so it reads on white cards. */
export function SilhouetteAvatar({ className, iconClassName }: { className?: string; iconClassName?: string }) {
  return (
    <span
      aria-hidden="true"
      data-avatar="silhouette"
      className={cn("grid place-items-center overflow-hidden border border-[#E5E7EB] bg-white text-[#111111]", className)}
    >
      <svg viewBox="0 0 64 64" className={cn("h-[62%] w-[62%]", iconClassName)} fill="currentColor" focusable="false">
        <circle cx="32" cy="23" r="11.5" />
        <path d="M32 38c-12.2 0-21.5 7.2-22.6 18.2A2.4 2.4 0 0 0 11.8 59h40.4a2.4 2.4 0 0 0 2.4-2.8C53.5 45.2 44.2 38 32 38Z" />
      </svg>
    </span>
  );
}

export function useHelperAvatarState() {
  const accountId = useVelio((state) => state.accountId);
  const chats = useVelio((state) => state.chats);
  const peers = useVelio((state) => state.peers);
  const conversationByProvider = useVelio((state) => state.conversationByProvider);
  const bookings = useVelio((state) => state.bookings);
  const posted = useVelio((state) => state.posted);
  const jobOffers = useVelio((state) => state.jobOffers);
  return { accountId, chats, peers, conversationByProvider, bookings, posted, jobOffers };
}

export function useCanShowHelperPhoto(provider: AvatarProvider | null | undefined) {
  const state = useHelperAvatarState();
  if (!provider) return true;
  return canShowHelperPhoto(provider, state);
}

/**
 * Profile picture slot for a helper.
 * Hidden individual (not contacted): dark silhouette on white.
 * Visible photo: the uploaded picture.
 * No picture: silhouette for individuals, the existing letter fallback for companies.
 */
export function HelperAvatar({
  provider,
  photo,
  className,
  fallback,
  imgClassName,
}: {
  provider: AvatarProvider;
  photo?: string | null;
  className?: string;
  imgClassName?: string;
  fallback?: ReactNode;
}) {
  const state = useHelperAvatarState();
  const silhouette = useSilhouetteAvatar(provider, state, photo);
  if (silhouette) return <SilhouetteAvatar className={className} />;
  if (photo) return <img src={photo} alt="" className={cn("object-cover", imgClassName ?? className)} />;
  return <>{fallback ?? <SilhouetteAvatar className={className} />}</>;
}
