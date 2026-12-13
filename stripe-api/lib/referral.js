/**
 * 30-day referral campaign.
 * 10 kr per verified friend, 990 kr per referrer, 50 kr minimum Swish withdrawal.
 * Money moves only here (Admin SDK). Clients can read their own rows; they cannot credit themselves.
 *
 * Julia pays a pending Swish request from VELIO's Swish, then marks it paid in /admin
 * (Betalningar) or POST /api/admin/referral-withdrawals/:id/paid. Reject returns the saldo.
 * Campaign knobs live in Firestore config/referralCampaign and fall back to REFERRAL_DEFAULTS.
 */
import { randomInt } from "node:crypto";

export const REFERRAL_DEFAULTS = {
  rewardKr: 10,
  perPersonCapKr: 990,
  minWithdrawalKr: 50,
  campaignPotKr: 10000,
  // 30 calendar days, 13 Dec 2026 through 11 Jan 2027 (Europe/Stockholm).
  startsAt: "2026-12-13T00:00:00.000+01:00",
  endsAt: "2027-01-11T23:59:59.000+01:00",
};

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CONFIG_ID = "referralCampaign";

export function referralError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function positiveInt(value, fallback, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, max);
}

function nonNegInt(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return 0;
  return n;
}

function isoOr(value, fallback) {
  if (value && typeof value.toDate === "function") {
    const date = value.toDate();
    if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString();
  }
  if (typeof value === "string" && Number.isFinite(Date.parse(value))) return value;
  return fallback;
}

/** Resolved campaign. perPersonCapKr cannot be set above 990. */
export function campaignFrom(data, now = new Date()) {
  const src = data && typeof data === "object" ? data : {};
  const rewardKr = positiveInt(src.rewardKr, REFERRAL_DEFAULTS.rewardKr, 100);
  const perPersonCapKr = Math.min(990, positiveInt(src.perPersonCapKr, REFERRAL_DEFAULTS.perPersonCapKr, 990));
  const minWithdrawalKr = positiveInt(src.minWithdrawalKr, REFERRAL_DEFAULTS.minWithdrawalKr, 990);
  const campaignPotKr = positiveInt(src.campaignPotKr, REFERRAL_DEFAULTS.campaignPotKr, 1_000_000);
  const startsAt = isoOr(src.startsAt, REFERRAL_DEFAULTS.startsAt);
  const endsAt = isoOr(src.endsAt, REFERRAL_DEFAULTS.endsAt);
  const awardedKr = nonNegInt(src.awardedKr);
  const awardedCount = nonNegInt(src.awardedCount);
  const nowMs = now.getTime();
  const open = nowMs >= Date.parse(startsAt) && nowMs <= Date.parse(endsAt);
  return {
    rewardKr,
    perPersonCapKr,
    minWithdrawalKr,
    campaignPotKr,
    startsAt,
    endsAt,
    awardedKr,
    awardedCount,
    open,
    remainingPotKr: Math.max(0, campaignPotKr - awardedKr),
  };
}

/** Short codes are case-insensitive. Firebase uids are kept as written. */
export function normalizeRef(raw) {
  const value = String(raw || "").trim();
  if (!/^[A-Za-z0-9]{4,128}$/.test(value)) return "";
  return value.length <= 12 ? value.toLowerCase() : value;
}

/** Swedish mobile numbers that Swish can pay: 07X XXX XX XX. */
export function normalizeSwishPhone(input) {
  let raw = String(input || "").trim().replace(/[\s-]/g, "");
  if (raw.startsWith("00")) raw = `+${raw.slice(2)}`;
  if (raw.startsWith("0")) raw = `+46${raw.slice(1)}`;
  else if (/^46\d+$/.test(raw)) raw = `+${raw}`;
  if (!/^\+467\d{8}$/.test(raw)) return "";
  return raw;
}

export function formatSwishPhone(input) {
  const e164 = normalizeSwishPhone(input);
  if (!e164) return "";
  const local = `0${e164.slice(3)}`;
  return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6, 8)} ${local.slice(8)}`;
}

export function randomReferralCode(nextInt = (max) => randomInt(max)) {
  let out = "";
  for (let i = 0; i < 8; i += 1) out += ALPHABET[nextInt(ALPHABET.length)];
  return out;
}

function configRef(db) {
  return db.collection("config").doc(CONFIG_ID);
}

export async function readCampaign(db, now = new Date()) {
  const snap = await configRef(db).get();
  return campaignFrom(snap.exists ? snap.data() : null, now);
}

async function resolveReferrerUid(db, code) {
  const byCode = await db.collection("referralCodes").doc(code).get();
  if (byCode.exists && byCode.data()?.uid) return String(byCode.data().uid);
  if (code.length >= 20) {
    const user = await db.collection("users").doc(code).get();
    if (user.exists) return user.id;
  }
  return "";
}

/**
 * Binds a referral code before identity verification. First code wins.
 * Safe to call again: an existing binding is left as-is.
 */
export async function attachReferral(db, uid, rawCode, { now = new Date() } = {}) {
  const code = normalizeRef(rawCode);
  if (!code) throw referralError(400, "Värvningslänken är ogiltig");
  const current = await db.collection("users").doc(uid).get();
  if (current.exists && current.data()?.referredByUid) {
    return { attached: true, already: true, referrerUid: String(current.data().referredByUid) };
  }
  const campaign = await readCampaign(db, now);
  if (!campaign.open) throw referralError(400, "Värvningskampanjen är inte igång just nu");
  const referrerUid = await resolveReferrerUid(db, code);
  if (!referrerUid) throw referralError(404, "Värvningslänken finns inte");
  if (referrerUid === uid) throw referralError(400, "Du kan inte använda din egen länk");

  return db.runTransaction(async (tx) => {
    const userRef = db.collection("users").doc(uid);
    const referrerRef = db.collection("users").doc(referrerUid);
    const referralRef = db.collection("referrals").doc(uid);
    const userSnap = await tx.get(userRef);
    const referrerSnap = await tx.get(referrerRef);
    const referralSnap = await tx.get(referralRef);
    if (!userSnap.exists) throw referralError(404, "Kontot finns inte ännu");
    if (!referrerSnap.exists) throw referralError(404, "Värvningslänken finns inte");
    if (userSnap.data().idVerified === true) throw referralError(409, "Identiteten är redan verifierad");
    if (referralSnap.exists || userSnap.data().referredByUid) {
      return { attached: true, already: true, referrerUid: referralSnap.data()?.referrerUid || userSnap.data().referredByUid };
    }
    const pending = nonNegInt(referrerSnap.data().referralPendingCount) + 1;
    tx.set(referralRef, {
      referrerUid,
      referredUid: uid,
      code,
      status: "pending",
      rewardKr: campaign.rewardKr,
      createdAt: now.toISOString(),
    });
    tx.set(userRef, { referredByUid: referrerUid, referredByCode: code }, { merge: true });
    tx.set(referrerRef, { referralPendingCount: pending }, { merge: true });
    return { attached: true, already: false, referrerUid };
  });
}

/** Used on the way into verification. A bad code never blocks BankID or Stripe Identity. */
export async function prepareReferral(db, uid, rawCode, now = new Date()) {
  if (!normalizeRef(rawCode)) return { attached: false };
  try {
    return await attachReferral(db, uid, rawCode, { now });
  } catch {
    return { attached: false };
  }
}

export async function ensureReferralCode(db, uid, { random } = {}) {
  const userRef = db.collection("users").doc(uid);
  const existing = await userRef.get();
  if (!existing.exists) throw referralError(404, "Kontot finns inte ännu");
  const have = normalizeRef(existing.data()?.referralCode || "");
  if (have) return have;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomReferralCode(random);
    const assigned = await db.runTransaction(async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists) return "";
      const current = normalizeRef(userSnap.data()?.referralCode || "");
      if (current) return current;
      const codeRef = db.collection("referralCodes").doc(code);
      const codeSnap = await tx.get(codeRef);
      if (codeSnap.exists && codeSnap.data()?.uid !== uid) return "";
      tx.set(codeRef, { uid, createdAt: new Date().toISOString() });
      tx.set(userRef, { referralCode: code }, { merge: true });
      return code;
    });
    if (assigned) return assigned;
  }
  await db.collection("referralCodes").doc(uid).set({ uid, createdAt: new Date().toISOString() }, { merge: true });
  await userRef.set({ referralCode: uid }, { merge: true });
  return uid;
}

function moneyFields(user) {
  return {
    balanceKr: nonNegInt(user.referralBalanceKr),
    reservedKr: nonNegInt(user.referralReservedKr),
    earnedKr: nonNegInt(user.referralEarnedKr),
    paidCount: nonNegInt(user.referralPaidCount),
    pendingCount: nonNegInt(user.referralPendingCount),
    withdrawnKr: nonNegInt(user.referralWithdrawnKr),
  };
}

export function publicWithdrawal(id, data) {
  return {
    id,
    amountKr: nonNegInt(data.amountKr),
    swishPhone: formatSwishPhone(data.swishPhone) || String(data.swishPhone || ""),
    swishE164: normalizeSwishPhone(data.swishPhone),
    status: data.status === "paid" || data.status === "rejected" ? data.status : "pending",
    createdAt: typeof data.createdAt === "string" ? data.createdAt : "",
    paidAt: typeof data.paidAt === "string" ? data.paidAt : "",
  };
}

async function withdrawalsFor(db, uid) {
  const snap = await db.collection("referralWithdrawals").where("ownerId", "==", uid).get();
  return snap.docs
    .map((doc) => publicWithdrawal(doc.id, doc.data()))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function referralSummary(db, uid, now = new Date()) {
  const userSnap = await db.collection("users").doc(uid).get();
  if (!userSnap.exists) throw referralError(404, "Kontot finns inte ännu");
  const user = userSnap.data() || {};
  const campaign = await readCampaign(db, now);
  const withdrawals = await withdrawalsFor(db, uid);
  return {
    code: String(user.referralCode || uid),
    ...moneyFields(user),
    rewardKr: campaign.rewardKr,
    capKr: campaign.perPersonCapKr,
    remainingCapKr: Math.max(0, campaign.perPersonCapKr - nonNegInt(user.referralEarnedKr)),
    minWithdrawalKr: campaign.minWithdrawalKr,
    potKr: campaign.campaignPotKr,
    awardedKr: campaign.awardedKr,
    remainingPotKr: campaign.remainingPotKr,
    startsAt: campaign.startsAt,
    endsAt: campaign.endsAt,
    open: campaign.open,
    withdrawals,
  };
}

export async function ensureReferralAccount(db, uid, { now = new Date(), ref = "", random } = {}) {
  const code = await ensureReferralCode(db, uid, { random });
  let attachError = "";
  let attached = false;
  if (ref) {
    try {
      const result = await attachReferral(db, uid, ref, { now });
      attached = Boolean(result.attached);
    } catch (error) {
      attachError = error.message || "Länken kunde inte sparas";
    }
  }
  const summary = await referralSummary(db, uid, now);
  return { ...summary, code: summary.code || code, attached, attachError };
}

function notificationId(referredUid) {
  return `ref_${referredUid}`;
}

/**
 * Pays the referrer once, after the referred user is identity-verified.
 * Idempotent: referrals/{referredUid} is the unique key.
 */
export async function maybeAwardReferral(db, referredUid, { now = new Date() } = {}) {
  return db.runTransaction(async (tx) => {
    const userRef = db.collection("users").doc(referredUid);
    const referralRef = db.collection("referrals").doc(referredUid);
    const config = configRef(db);
    const userSnap = await tx.get(userRef);
    const referralSnap = await tx.get(referralRef);
    const configSnap = await tx.get(config);
    const user = userSnap.exists ? userSnap.data() : {};
    if (user.idVerified !== true) return { awarded: false, reason: "not_verified" };
    const existing = referralSnap.exists ? referralSnap.data() : null;
    if (existing?.status === "awarded") {
      return { awarded: false, reason: "already_awarded", rewardKr: nonNegInt(existing.rewardKr) };
    }
    if (existing && existing.status !== "pending") {
      return { awarded: false, reason: existing.reason || existing.status };
    }
    const referrerUid = String(existing?.referrerUid || user.referredByUid || "");
    if (!referrerUid) return { awarded: false, reason: "no_referrer" };

    const campaign = campaignFrom(configSnap.exists ? configSnap.data() : null, now);
    const wasPending = existing?.status === "pending";
    const referrerRef = db.collection("users").doc(referrerUid);

    const finishUnpaid = (referrerSnap, reason, status) => {
      const referrer = referrerSnap?.exists ? referrerSnap.data() : {};
      tx.set(
        referralRef,
        {
          referrerUid,
          referredUid,
          status,
          reason,
          rewardKr: 0,
          updatedAt: now.toISOString(),
          ...(existing ? {} : { createdAt: now.toISOString() }),
        },
        { merge: true },
      );
      if (wasPending && referrerSnap?.exists) {
        tx.set(
          referrerRef,
          { referralPendingCount: Math.max(0, nonNegInt(referrer.referralPendingCount) - 1) },
          { merge: true },
        );
      }
      return { awarded: false, reason };
    };

    if (referrerUid === referredUid) {
      const referrerSnap = await tx.get(referrerRef);
      return finishUnpaid(referrerSnap, "self", "rejected");
    }
    const referrerSnap = await tx.get(referrerRef);
    if (!referrerSnap.exists) return finishUnpaid(null, "missing_referrer", "rejected");
    if (!campaign.open) return finishUnpaid(referrerSnap, "closed", "skipped");

    const referrer = referrerSnap.data() || {};
    const reward = campaign.rewardKr;
    if (nonNegInt(referrer.referralEarnedKr) + reward > campaign.perPersonCapKr) {
      return finishUnpaid(referrerSnap, "cap", "capped");
    }
    if (campaign.awardedKr + reward > campaign.campaignPotKr) {
      return finishUnpaid(referrerSnap, "pot", "skipped");
    }

    const pending = Math.max(0, nonNegInt(referrer.referralPendingCount) - (wasPending ? 1 : 0));
    tx.set(
      referralRef,
      {
        referrerUid,
        referredUid,
        status: "awarded",
        reason: "",
        rewardKr: reward,
        awardedAt: now.toISOString(),
        ...(existing ? {} : { createdAt: now.toISOString() }),
      },
      { merge: true },
    );
    tx.set(
      referrerRef,
      {
        referralBalanceKr: nonNegInt(referrer.referralBalanceKr) + reward,
        referralEarnedKr: nonNegInt(referrer.referralEarnedKr) + reward,
        referralPaidCount: nonNegInt(referrer.referralPaidCount) + 1,
        referralPendingCount: pending,
      },
      { merge: true },
    );
    tx.set(
      config,
      {
        rewardKr: campaign.rewardKr,
        perPersonCapKr: campaign.perPersonCapKr,
        minWithdrawalKr: campaign.minWithdrawalKr,
        campaignPotKr: campaign.campaignPotKr,
        startsAt: campaign.startsAt,
        endsAt: campaign.endsAt,
        awardedKr: campaign.awardedKr + reward,
        awardedCount: campaign.awardedCount + 1,
      },
      { merge: true },
    );
    tx.set(db.collection("userNotifications").doc(notificationId(referredUid)), {
      ownerId: referrerUid,
      kind: "referral_reward",
      title: `Du fick ${reward} kr i värvningsbonus!`,
      body: "En vän har verifierat sin identitet. Bonusen ligger på ditt värvningssaldo.",
      amountKr: reward,
      read: false,
      createdAt: now.toISOString(),
    });
    return { awarded: true, rewardKr: reward, referrerUid, balanceKr: nonNegInt(referrer.referralBalanceKr) + reward };
  });
}

export async function requestSwishWithdrawal(db, uid, phone, { now = new Date() } = {}) {
  const swishPhone = normalizeSwishPhone(phone);
  if (!swishPhone) throw referralError(400, "Skriv ett svenskt mobilnummer, till exempel 070 123 45 67");
  const campaign = await readCampaign(db, now);
  const result = await db.runTransaction(async (tx) => {
    const userRef = db.collection("users").doc(uid);
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) throw referralError(404, "Kontot finns inte ännu");
    const user = userSnap.data() || {};
    const balance = nonNegInt(user.referralBalanceKr);
    if (balance < campaign.minWithdrawalKr) {
      throw referralError(400, `Minst ${campaign.minWithdrawalKr} kr för uttag. Du har ${balance} kr.`);
    }
    const id = `wd_${uid.slice(0, 12)}_${now.getTime()}`;
    const withdrawalRef = db.collection("referralWithdrawals").doc(id);
    tx.set(withdrawalRef, {
      ownerId: uid,
      amountKr: balance,
      swishPhone,
      status: "pending",
      createdAt: now.toISOString(),
    });
    tx.set(
      userRef,
      {
        referralBalanceKr: 0,
        referralReservedKr: nonNegInt(user.referralReservedKr) + balance,
      },
      { merge: true },
    );
    return { id, amountKr: balance, swishPhone, status: "pending" };
  });
  await db.collection("alerts").doc(`referral_withdrawal_${result.id}`).set(
    {
      key: `referral_withdrawal:${result.id}`,
      type: "referral_withdrawal",
      severity: "info",
      status: "open",
      title: "Swish-uttag väntar",
      body: `${result.amountKr} kr till ${formatSwishPhone(result.swishPhone)}. Betala från VELIO och markera som betald.`,
      userId: uid,
      createdAt: now.toISOString(),
    },
    { merge: true },
  );
  return { ...result, swishPhone: formatSwishPhone(result.swishPhone), swishE164: swishPhone };
}

export async function reviewWithdrawal(db, id, decision, adminUid, { now = new Date() } = {}) {
  if (decision !== "paid" && decision !== "rejected") throw referralError(400, "Okänt beslut");
  const result = await db.runTransaction(async (tx) => {
    const ref = db.collection("referralWithdrawals").doc(id);
    const snap = await tx.get(ref);
    if (!snap.exists) throw referralError(404, "Uttaget finns inte");
    const row = snap.data() || {};
    if (row.status === decision) return { ok: true, already: true, status: decision, amountKr: nonNegInt(row.amountKr) };
    if (row.status !== "pending") throw referralError(409, "Uttaget är redan hanterat");
    const amount = nonNegInt(row.amountKr);
    const userRef = db.collection("users").doc(String(row.ownerId || ""));
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : {};
    const reserved = Math.max(0, nonNegInt(user.referralReservedKr) - amount);
    if (decision === "paid") {
      tx.set(ref, { status: "paid", paidAt: now.toISOString(), paidBy: adminUid }, { merge: true });
      if (userSnap.exists) {
        tx.set(
          userRef,
          { referralReservedKr: reserved, referralWithdrawnKr: nonNegInt(user.referralWithdrawnKr) + amount },
          { merge: true },
        );
      }
    } else {
      tx.set(ref, { status: "rejected", rejectedAt: now.toISOString(), rejectedBy: adminUid }, { merge: true });
      if (userSnap.exists) {
        tx.set(
          userRef,
          { referralReservedKr: reserved, referralBalanceKr: nonNegInt(user.referralBalanceKr) + amount },
          { merge: true },
        );
      }
    }
    return { ok: true, status: decision, amountKr: amount, ownerId: row.ownerId || "" };
  });
  await db.collection("alerts").doc(`referral_withdrawal_${id}`).set({ status: "resolved", updatedAt: now.toISOString() }, { merge: true });
  return result;
}

export async function listReferralWithdrawals(db) {
  const snap = await db.collection("referralWithdrawals").get();
  const rows = snap.docs
    .map((doc) => ({ ...publicWithdrawal(doc.id, doc.data()), ownerId: String(doc.data().ownerId || "") }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    pending: rows.filter((row) => row.status === "pending"),
    recent: rows.slice(0, 40),
  };
}
