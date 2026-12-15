"use client";

import { useEffect, type ReactNode } from "react";
import { BadgeCheck, ShieldAlert, Star } from "lucide-react";
import { ensureIdentities } from "@/lib/firebase/identity-cloud";
import { completedJobsLabel, formatOrgNumber, memberSinceLabel, type PublicIdentity } from "@/lib/velio/identity";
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
    <div className="mx-4 mt-2 rounded-2xl border border-line bg-paper px-4 py-3 text-[1rem]" aria-label="Om kunden">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate font-semibold">{identity.shortName}</p>
        <VerifiedBadge verified={identity.verified} />
      </div>
      <p className="mt-1 text-muted">{memberSinceLabel(identity.memberSince) || "Ny medlem"}</p>
      <p className="text-muted">{completedJobsLabel(identity.completedJobs)}</p>
      {identity.ratingCount > 0 ? (
        <p className="mt-1 inline-flex items-center gap-1 text-muted">
          <Star className="size-3.5 fill-current" aria-hidden="true" />
          {identity.ratingAvg.toFixed(1)} ({identity.ratingCount})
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
        Utföraren är privatperson och visas med förnamn och första bokstaven i efternamnet. Hela namnet syns på bokningen och fakturan när bokningen är betald. Skatt och RUT kan skilja sig mot ett uppdrag mot ett företag.
      </p>
      <p className="mt-1 text-muted">{memberSinceLabel(identity.memberSince)}{identity.completedJobs > 0 ? " · " + completedJobsLabel(identity.completedJobs) : ""}</p>
    </div>
  );
}
