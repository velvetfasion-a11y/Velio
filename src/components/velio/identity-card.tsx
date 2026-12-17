"use client";

import { useEffect, type ReactNode } from "react";
import { BadgeCheck, ShieldAlert, Star } from "lucide-react";
import { ensureIdentities } from "@/lib/firebase/identity-cloud";
import { completedJobsLabel, formatOrgNumber, memberSinceLabel, ratingSummary, type PublicIdentity } from "@/lib/velio/identity";
import { useVelio } from "@/lib/velio/store";

/** Loads another person's public card (publicIdentity/{uid}) once. Null until it arrives or when there is none. */
export function usePublicIdentity(uid: string | null | undefined): PublicIdentity | null {
  const identity = useVelio((state) => (uid ? state.identities[uid] ?? null : null));
  useEffect(() => {
    if (uid && !identity) void ensureIdentities([uid]);
  }, [uid, identity]);
  return identity;
}

export function VerifiedBadge({ verified }: { verified: boolean }) {
  return verified ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF2FF] px-2 py-0.5 text-[0.8125rem] font-semibold text-[#1D4ED8]">
      <BadgeCheck className="size-3.5" aria-hidden="true" />
      Verifierad
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-sand px-2 py-0.5 text-[0.8125rem] font-semibold text-muted">
      <ShieldAlert className="size-3.5" aria-hidden="true" />
      Ej verifierad
    </span>
  );
}

/** One line for a chat header or a job card: "Medlem sedan mars 2026 · 3 avslutade uppdrag". */
export function identitySummary(identity: PublicIdentity | null | undefined) {
  if (!identity) return "";
  return [memberSinceLabel(identity.memberSince), completedJobsLabel(identity.completedJobs)].filter(Boolean).join(" · ");
}

/**
 * The customer card a worker sees: short name, verified badge, member since, completed jobs, rating.
 * There is no public customer profile. Only name and numbers, never contact details or the address.
 */
export function CustomerCard({ uid }: { uid: string | null | undefined }) {
  const identity = usePublicIdentity(uid);
  if (!identity) return null;
  return (
    <div className="mx-4 mt-2 flex min-h-10 items-center gap-1.5 rounded-2xl border border-line bg-paper px-2.5 py-1.5" aria-label="Om kunden">
      <p className="min-w-0 truncate text-[0.9375rem] font-semibold">{identity.shortName}</p>
      <span className="shrink-0 whitespace-nowrap"><VerifiedBadge verified={identity.verified} /></span>
      <p className="ml-auto shrink-0 whitespace-nowrap text-[0.75rem] text-muted">{completedJobsLabel(identity.completedJobs)}</p>
      {ratingSummary(identity.customerRatingAvg, identity.customerRatingCount) ? (
        <p className="inline-flex shrink-0 items-center gap-1 text-[0.8125rem] font-semibold" aria-label="Betyg som kund">
          <Star className="size-3.5 fill-gold text-gold" aria-hidden="true" />
          {ratingSummary(identity.customerRatingAvg, identity.customerRatingCount)}
        </p>
      ) : null}
    </div>
  );
}

/** Worker block on a public profile: company name + org nr for companies, verified name for private workers. */
export function WorkerIdentityBlock({ uid, fallback }: { uid: string; fallback?: ReactNode }) {
  const identity = usePublicIdentity(uid);
  if (!identity) return <>{fallback ?? null}</>;
  if (identity.kind === "company") {
    return (
      <div className="mt-4 rounded-2xl border border-line bg-paper px-4 py-3 text-[1rem]">
        <div className="flex items-center justify-between gap-2">
          <p className="font-semibold">Företag</p>
          <VerifiedBadge verified={identity.verified} />
        </div>
        {identity.companyName ? <p className="mt-2">{identity.companyName}</p> : null}
        {formatOrgNumber(identity.orgNumber) ? <p className="text-muted">Org.nr {formatOrgNumber(identity.orgNumber)}</p> : null}
        <p className="mt-1 text-muted">{memberSinceLabel(identity.memberSince)}{identity.completedJobs > 0 ? " · " + completedJobsLabel(identity.completedJobs) : ""}</p>
      </div>
    );
  }
  return (
    <div className="mt-4 rounded-2xl border border-line bg-paper px-4 py-3 text-[1rem]">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">Privatperson</p>
        <VerifiedBadge verified={identity.verified} />
      </div>
      <p className="mt-1 leading-relaxed text-muted">
        Privatperson. Hela namnet visas när bokningen är betald.
      </p>
      <p className="mt-1 text-muted">{memberSinceLabel(identity.memberSince)}{identity.completedJobs > 0 ? " · " + completedJobsLabel(identity.completedJobs) : ""}</p>
    </div>
  );
}
