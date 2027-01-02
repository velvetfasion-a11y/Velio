import { create } from "zustand";
import { ownBusiness, useVelio, type Screen } from "@/lib/velio/store";
import { resolveNotification, type NotificationData } from "@/lib/velio/notification-route";
import { notificationJobAccess } from "@/lib/velio/notification-access";

export type MissionNotificationTarget = {
  seq: number;
  uid: string;
  jobId: string;
  kind: "mission" | "helper-home";
  view: "owner" | "helper" | "auto";
  stage: "pending" | "owner" | "helper" | "assigned" | "unavailable" | "helper-home";
};

export const useNotificationNav = create<{ target: MissionNotificationTarget | null }>(() => ({ target: null }));

let seq = 0;
let internal = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let unsubscribe: (() => void) | null = null;
let queued: { uid: string; data: NotificationData; notificationId?: string } | null = null;
let queueUnsubscribe: (() => void) | null = null;

export function clearNotificationTarget() {
  if (timer) clearTimeout(timer);
  timer = null;
  unsubscribe?.();
  unsubscribe = null;
  if (useNotificationNav.getState().target) useNotificationNav.setState({ target: null });
}

function update(target: MissionNotificationTarget) {
  useNotificationNav.setState({ target });
}

function timeout(targetSeq: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const t = useNotificationNav.getState().target;
    if (t && t.seq === targetSeq && t.stage === "pending") advance(true);
  }, 10000);
}

function advance(expired = false) {
  const t = useNotificationNav.getState().target;
  if (!t || internal) return;
  const s = useVelio.getState();
  if (!s.loggedIn || s.accountId !== t.uid) {
    if (!s.loggedIn || (s.accountId && s.accountId !== t.uid)) clearNotificationTarget();
    return;
  }
  if (t.stage !== "pending") {
    // If a helper's mission was taken while it was open, stop showing it.
    if (t.stage === "helper") {
      const job = s.posted.find((item) => item.id === t.jobId);
      if (!job || notificationJobAccess(job, t.uid, t.view, s.blockedIds) !== "helper") {
        update({ ...t, stage: "unavailable" });
        internal = true;
        try {
          useVelio.setState({ screen: "posted", navStack: ["home"], sheet: null, sheetParked: false });
        } finally {
          internal = false;
        }
      }
    }
    return;
  }

  internal = true;
  try {
    if (t.kind === "helper-home") {
      if (ownBusiness({ accountId: t.uid, directory: s.directory, loggedIn: true })) {
        s.setAccountMode("business");
        useVelio.setState({ screen: "home", navStack: [], sheet: null, sheetParked: false });
        update({ ...t, stage: "helper-home" });
        if (timer) clearTimeout(timer);
      } else if (expired) {
        clearNotificationTarget();
        s.go("notifications");
      }
      return;
    }

    const job = s.posted.find((item) => item.id === t.jobId);
    if (!job) {
      if (expired) update({ ...t, stage: "unavailable" });
      return;
    }
    const access = notificationJobAccess(job, t.uid, t.view, s.blockedIds ?? []);
    if (access === "helper") {
      if (!ownBusiness({ accountId: t.uid, directory: s.directory, loggedIn: true })) {
        if (expired) update({ ...t, stage: "unavailable" });
        return;
      }
      s.setAccountMode("business");
      useVelio.setState({ screen: "home", navStack: [], sheet: null, sheetParked: false });
    } else if (access === "owner" && s.accountMode !== "customer") {
      s.setAccountMode("customer");
    }
    if (timer) clearTimeout(timer);
    timer = null;
    update({ ...t, stage: access });
  } finally {
    internal = false;
  }
}

/** Open the destination of a push notification or an in-app notification. */
export function openNotification(uid: string, data: NotificationData, notificationId?: string) {
  const destination = resolveNotification(notificationId ? { ...data, id: notificationId } : data);
  if (!destination || !uid) return;
  const s = useVelio.getState();
  if (s.accountId && s.accountId !== uid) return;
  if (!s.loggedIn || s.accountId !== uid) {
    queueUnsubscribe?.();
    queued = { uid, data, notificationId };
    const expires = Date.now() + 15000;
    queueUnsubscribe = useVelio.subscribe((next) => {
      if (!queued) return;
      if (Date.now() > expires || (next.accountId && next.accountId !== queued.uid)) {
        queued = null;
        queueUnsubscribe?.();
        queueUnsubscribe = null;
        return;
      }
      if (next.loggedIn && next.accountId === queued.uid) {
        const item = queued;
        queued = null;
        queueUnsubscribe?.();
        queueUnsubscribe = null;
        // Let any remaining sign-in updates finish first.
        setTimeout(() => {
          const current = useVelio.getState();
          if (current.loggedIn && current.accountId === item.uid) openNotification(item.uid, item.data, item.notificationId);
        }, 0);
      }
    });
    return;
  }

  queueUnsubscribe?.();
  queueUnsubscribe = null;
  queued = null;
  clearNotificationTarget();

  if (destination.type === "chat") {
    s.openThread(destination.peer);
    return;
  }
  if (destination.type === "notifications") {
    s.go("notifications");
    return;
  }

  const matching = s.appNotifications.filter(
    (n) => !n.read && (notificationId ? n.id === notificationId : destination.type === "mission" && n.jobId === destination.jobId &&
      (n.id.startsWith("mission-stale-") || n.id.startsWith("job-reminder-"))),
  );
  for (const n of matching) s.markNotificationRead(n.id);

  const target: MissionNotificationTarget = {
    seq: ++seq,
    uid,
    jobId: destination.type === "mission" ? destination.jobId : "",
    kind: destination.type,
    view: destination.type === "mission" ? destination.view : "helper",
    stage: "pending",
  };
  update(target);

  if (destination.type === "mission") {
    const back: Screen = s.screen === "notifications" ? "notifications" : "home";
    useVelio.setState({
      screen: "posted",
      navStack: [back],
      sheet: null,
      sheetParked: false,
      mapMode: false,
      addressOpen: false,
      checkoutOpen: false,
    });
  } else {
    useVelio.setState({ sheet: null, sheetParked: false, addressOpen: false, checkoutOpen: false });
  }

  unsubscribe = useVelio.subscribe((next, prev) => {
    if (internal) return;
    const t = useNotificationNav.getState().target;
    if (!t) return;
    if (!next.loggedIn || next.accountId !== t.uid) {
      clearNotificationTarget();
      return;
    }
    if (next.screen !== prev.screen || (next.accountMode !== prev.accountMode && t.stage !== "pending")) {
      clearNotificationTarget();
      return;
    }
    if (next.posted !== prev.posted || next.directory !== prev.directory || next.blockedIds !== prev.blockedIds) advance();
  });
  timeout(target.seq);
  advance();
}
