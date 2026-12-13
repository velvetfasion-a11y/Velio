import assert from "node:assert/strict";
import test from "node:test";
import {
  attachReferral,
  campaignFrom,
  ensureReferralAccount,
  formatSwishPhone,
  maybeAwardReferral,
  normalizeSwishPhone,
  REFERRAL_DEFAULTS,
  requestSwishWithdrawal,
  reviewWithdrawal,
} from "../lib/referral.js";
import { fakeDb } from "./fakes.mjs";

const NOW = new Date("2026-12-20T12:00:00+01:00");

function dbWith(extra = {}) {
  return fakeDb({
    users: {
      host: { uid: "host", referralCode: "veliohost" },
      friend: { uid: "friend" },
    },
    referralCodes: { veliohost: { uid: "host" } },
    ...extra,
  });
}

test("campaign defaults: 10 kr, 990 cap, 50 kr minimum, 10 000 kr pot, 30 days", () => {
  const open = campaignFrom(null, NOW);
  assert.equal(open.rewardKr, 10);
  assert.equal(open.perPersonCapKr, 990);
  assert.equal(open.minWithdrawalKr, 50);
  assert.equal(open.campaignPotKr, 10000);
  assert.equal(open.open, true);
  assert.equal(campaignFrom(null, new Date("2026-12-01T00:00:00+01:00")).open, false);
  assert.equal(campaignFrom(null, new Date("2027-01-12T00:00:00+01:00")).open, false);
  assert.equal(campaignFrom({ perPersonCapKr: 5000 }).perPersonCapKr, 990);
  assert.equal(REFERRAL_DEFAULTS.rewardKr, 10);
});

test("swish accepts a Swedish mobile and rejects everything else", () => {
  assert.equal(normalizeSwishPhone("070 123 45 67"), "+46701234567");
  assert.equal(normalizeSwishPhone("+46 70-123 45 67"), "+46701234567");
  assert.equal(formatSwishPhone("0701234567"), "070 123 45 67");
  assert.equal(normalizeSwishPhone("081234567"), "");
  assert.equal(normalizeSwishPhone("070123"), "");
  assert.equal(normalizeSwishPhone("not-a-phone"), "");
});

test("attach binds one referrer, blocks self-referral, and ignores a second code", async () => {
  const db = dbWith();
  const first = await attachReferral(db, "friend", "VELIOHOST", { now: NOW });
  assert.equal(first.referrerUid, "host");
  assert.equal(db.raw("referrals", "friend").status, "pending");
  assert.equal(db.raw("users", "host").referralPendingCount, 1);
  const again = await attachReferral(db, "friend", "someoneelse", { now: NOW });
  assert.equal(again.already, true);
  await assert.rejects(attachReferral(db, "host", "veliohost", { now: NOW }), (error) => error.status === 400);
});

test("10 kr is paid once, only after identity verification", async () => {
  const db = dbWith();
  await attachReferral(db, "friend", "veliohost", { now: NOW });
  const early = await maybeAwardReferral(db, "friend", { now: NOW });
  assert.equal(early.reason, "not_verified");
  assert.equal(db.raw("users", "host").referralBalanceKr, undefined);

  db.raw("users", "friend").idVerified = true;
  const paid = await maybeAwardReferral(db, "friend", { now: NOW });
  assert.equal(paid.awarded, true);
  assert.equal(paid.rewardKr, 10);
  assert.equal(db.raw("users", "host").referralBalanceKr, 10);
  assert.equal(db.raw("users", "host").referralEarnedKr, 10);
  assert.equal(db.raw("users", "host").referralPaidCount, 1);
  assert.equal(db.raw("users", "host").referralPendingCount, 0);
  assert.equal(db.raw("config", "referralCampaign").awardedKr, 10);
  assert.equal(db.raw("userNotifications", "ref_friend").title, "Du fick 10 kr i värvningsbonus!");

  const twice = await maybeAwardReferral(db, "friend", { now: NOW });
  assert.equal(twice.reason, "already_awarded");
  assert.equal(db.raw("users", "host").referralBalanceKr, 10);
});

test("self-referral, the 990 kr cap, the pot and a closed window pay nothing", async () => {
  const self = fakeDb({ users: { host: { uid: "host", idVerified: true, referredByUid: "host" } } });
  const selfResult = await maybeAwardReferral(self, "host", { now: NOW });
  assert.equal(selfResult.reason, "self");
  assert.equal(self.raw("users", "host").referralBalanceKr, undefined);

  const capped = dbWith();
  capped.raw("users", "host").referralEarnedKr = 990;
  capped.raw("users", "friend").idVerified = true;
  capped.raw("users", "friend").referredByUid = "host";
  const capResult = await maybeAwardReferral(capped, "friend", { now: NOW });
  assert.equal(capResult.reason, "cap");
  assert.equal(capped.raw("users", "host").referralEarnedKr, 990);

  const room = dbWith();
  room.raw("users", "host").referralEarnedKr = 980;
  room.raw("users", "friend").idVerified = true;
  room.raw("users", "friend").referredByUid = "host";
  const fits = await maybeAwardReferral(room, "friend", { now: NOW });
  assert.equal(fits.awarded, true);
  assert.equal(room.raw("users", "host").referralEarnedKr, 990);

  const pot = dbWith({ config: { referralCampaign: { awardedKr: 10000, campaignPotKr: 10000 } } });
  pot.raw("users", "friend").idVerified = true;
  pot.raw("users", "friend").referredByUid = "host";
  const potResult = await maybeAwardReferral(pot, "friend", { now: NOW });
  assert.equal(potResult.reason, "pot");
  assert.equal(pot.raw("users", "host").referralBalanceKr, undefined);

  const shut = dbWith();
  shut.raw("users", "friend").idVerified = true;
  shut.raw("users", "friend").referredByUid = "host";
  const closed = await maybeAwardReferral(shut, "friend", { now: new Date("2026-11-01T00:00:00+01:00") });
  assert.equal(closed.reason, "closed");
  assert.equal(shut.raw("users", "host").referralBalanceKr, undefined);
});

test("swish withdrawal reserves the whole balance and cannot be repeated", async () => {
  const db = dbWith();
  db.raw("users", "host").referralBalanceKr = 40;
  await assert.rejects(requestSwishWithdrawal(db, "host", "0701234567", { now: NOW }), (error) => error.status === 400);
  assert.equal(db.raw("users", "host").referralBalanceKr, 40);

  db.raw("users", "host").referralBalanceKr = 80;
  const first = await requestSwishWithdrawal(db, "host", "070-123 45 67", { now: NOW });
  assert.equal(first.amountKr, 80);
  assert.equal(first.status, "pending");
  assert.equal(first.swishPhone, "070 123 45 67");
  assert.equal(db.raw("users", "host").referralBalanceKr, 0);
  assert.equal(db.raw("users", "host").referralReservedKr, 80);
  await assert.rejects(requestSwishWithdrawal(db, "host", "0701234567", { now: new Date(NOW.getTime() + 1000) }), (error) => error.status === 400);
  assert.equal(db.raw("users", "host").referralReservedKr, 80);
});

test("Julia can mark a Swish request paid, or reject it so the saldo returns", async () => {
  const db = dbWith();
  db.raw("users", "host").referralBalanceKr = 50;
  const asked = await requestSwishWithdrawal(db, "host", "0701112233", { now: NOW });
  const paid = await reviewWithdrawal(db, asked.id, "paid", "julia", { now: NOW });
  assert.equal(paid.status, "paid");
  assert.equal(db.raw("users", "host").referralBalanceKr, 0);
  assert.equal(db.raw("users", "host").referralWithdrawnKr, 50);
  assert.equal(db.raw("users", "host").referralReservedKr, 0);
  const again = await reviewWithdrawal(db, asked.id, "paid", "julia", { now: NOW });
  assert.equal(again.already, true);

  db.raw("users", "host").referralBalanceKr = 60;
  const second = await requestSwishWithdrawal(db, "host", "0701112233", { now: new Date(NOW.getTime() + 5000) });
  await reviewWithdrawal(db, second.id, "rejected", "julia", { now: NOW });
  assert.equal(db.raw("users", "host").referralBalanceKr, 60);
  assert.equal(db.raw("referralWithdrawals", second.id).status, "rejected");
  await assert.rejects(reviewWithdrawal(db, second.id, "paid", "julia", { now: NOW }), (error) => error.status === 409);
});

test("ensure creates a personal code and returns the saldo", async () => {
  const db = fakeDb({ users: { ada: { uid: "ada" } } });
  const summary = await ensureReferralAccount(db, "ada", { now: NOW, random: () => 0 });
  assert.equal(summary.code, "aaaaaaaa");
  assert.equal(summary.balanceKr, 0);
  assert.equal(summary.open, true);
  assert.equal(summary.minWithdrawalKr, 50);
  const again = await ensureReferralAccount(db, "ada", { now: NOW, random: () => 1 });
  assert.equal(again.code, "aaaaaaaa");
});
