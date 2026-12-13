"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useVelio } from "@/lib/velio/store";
import { ReferralCampaignSheet } from "@/components/velio/referral-ui";
import { referralSummary, subscribeReferral } from "@/lib/velio/referral-client";
import { campaignOpen, dismissReferralPopup, referralPopupDismissed, referralShareUrl } from "@/lib/velio/referral";

export function ReferralHost() {
  const loggedIn = useVelio((state) => state.loggedIn);
  const accountId = useVelio((state) => state.accountId);
  const screen = useVelio((state) => state.screen);
  const sheet = useVelio((state) => state.sheet);
  const showToast = useVelio((state) => state.showToast);
  const summary = useSyncExternalStore(subscribeReferral, referralSummary, referralSummary);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (!loggedIn || !accountId) {
      setOpen(false);
      return;
    }
    const hidden = referralPopupDismissed(accountId);
    setDismissed(hidden);
    const active = summary.open && campaignOpen(new Date(), summary.startsAt, summary.endsAt);
    setOpen(!hidden && active && screen === "home" && !sheet);
  }, [accountId, loggedIn, screen, sheet, summary.open, summary.startsAt, summary.endsAt]);

  if (!open || dismissed || !accountId) return null;
  const code = summary.code || accountId;
  const close = () => {
    dismissReferralPopup(accountId);
    setDismissed(true);
    setOpen(false);
  };

  return (
    <ReferralCampaignSheet
      code={code}
      onClose={close}
      onCopy={(url) => {
        const link = url || referralShareUrl(code);
        void navigator.clipboard?.writeText(link).then(
          () => showToast("Länken är kopierad"),
          () => showToast("Länken är kopierad"),
        );
      }}
    />
  );
}
