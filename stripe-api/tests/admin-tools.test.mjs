import test from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./fakes.mjs";
import {
  buildCaseExport,
  buildDac7Report,
  buildRevenueReport,
  caseExportToCsv,
  dac7ToCsv,
  getOverview,
  getUserTimelineAndLinks,
  globalSearch,
  normalizePhone,
} from "../lib/admin-tools.js";

test("normalizePhone normalizes Swedish numbers consistently", () => {
  assert.equal(normalizePhone("070-123 45 67"), "46701234567");
  assert.equal(normalizePhone("+46 70 123 45 67"), "46701234567");
  assert.equal(normalizePhone("0046701234567"), "46701234567");
});

test("globalSearch finds users by name, email, phone, orgNumber, and jobs by paymentIntentId", async () => {
  const db = fakeDb({
    users: {
      u1: { displayName: "Ada Kund", email: "ada@velio.test", phone: "+46 70 555 11 22", status: "active" },
      u2: { displayName: "Lind Städ AB", email: "lind@velio.test", phone: "073-999 88 77", orgNumber: "559123-4567", accountType: "business" },
    },
    businesses: {
      u2: { companyName: "Lind Städ AB", city: "Stockholm" },
    },
    jobs: {
      j1: { title: "Hemstäd", category: "Städning", paymentIntentId: "pi_abc123", ownerId: "u1", workerId: "u2", amountOre: 55000, feeOre: 5000, workOre: 50000, paymentStatus: "succeeded", status: "completed" },
    },
  });

  const byPhone = await globalSearch(db, "0705551122");
  assert.equal(byPhone.users.length, 1);
  assert.equal(byPhone.users[0].uid, "u1");

  const byOrg = await globalSearch(db, "559123");
  assert.equal(byOrg.users.length, 1);
  assert.equal(byOrg.users[0].uid, "u2");

  const byPi = await globalSearch(db, "pi_abc123");
  assert.equal(byPi.jobs.length, 1);
  assert.equal(byPi.jobs[0].id, "j1");
});

test("getUserTimelineAndLinks detects linked accounts by phone/email/stripe and builds case export", async () => {
  const now = Date.now();
  const db = fakeDb({
    users: {
      u1: { displayName: "Ada", email: "ada@test.se", phone: "+46701112233", stripeAccountId: "acct_1", createdAt: now - 50000 },
      u2: { displayName: "Ada Alt", email: "alt@test.se", phone: "070-111 22 33", createdAt: now - 20000 },
      u3: { displayName: "Other", email: "other@test.se", phone: "070-999 00 00", createdAt: now - 10000 },
    },
    jobs: {
      j1: { title: "Städ", ownerId: "u1", workerId: "u3", status: "completed", amountOre: 55000, refundedOre: 10000, createdAt: now - 30000, paidAt: now - 25000 },
    },
    reports: {
      r1: { targetId: "u1", reason: "Kom inte", status: "open", createdAt: now - 15000 },
    },
  });

  const inv = await getUserTimelineAndLinks(db, "u1");
  assert.equal(inv.linkedAccounts.length, 1);
  assert.equal(inv.linkedAccounts[0].uid, "u2");
  assert.ok(inv.linkedAccounts[0].reasons.includes("Samma telefon"));
  assert.ok(inv.timeline.some((e) => e.kind === "refund"));
  assert.ok(inv.timeline.some((e) => e.kind === "report"));

  const exp = await buildCaseExport(db, "u1", false);
  const csv = caseExportToCsv(exp);
  assert.ok(csv.includes("Kopplat konto"));
  assert.ok(csv.includes("u2"));
});

test("buildDac7Report aggregates quarterly KU90 earnings, flags missing fields, and formats CSV", async () => {
  const db = fakeDb({
    users: {
      w1: {
        displayName: "Erik Hjälpare",
        email: "erik@test.se",
        accountType: "private",
        stripeAccountId: "acct_w1",
      },
      w2: {
        displayName: "Lind Städ AB",
        companyName: "Lind Städ AB",
        email: "lind@test.se",
        accountType: "business",
        orgNumber: "5591234567",
      },
    },
    identityPrivate: {
      w1: { dob: "1990-05-15", personnummerEnc: "v1.fake.tag.data" },
    },
    jobs: {
      j1: { workerId: "w1", paymentStatus: "succeeded", amountOre: 110000, workOre: 100000, feeOre: 10000, paidAt: Date.UTC(2026, 1, 10) }, // Q1
      j2: { workerId: "w1", paymentStatus: "succeeded", amountOre: 220000, workOre: 200000, feeOre: 20000, paidAt: Date.UTC(2026, 7, 5) },  // Q3
      j3: { workerId: "w1", paymentStatus: "succeeded", amountOre: 55000, workOre: 50000, feeOre: 5000, refundedOre: 55000, paidAt: Date.UTC(2026, 8, 5) }, // fully refunded -> excluded
      j4: { workerId: "w2", paymentStatus: "succeeded", amountOre: 330000, workOre: 300000, feeOre: 30000, paidAt: Date.UTC(2026, 10, 20) }, // Q4
    },
  });

  const fakeStripe = {
    accounts: {
      async retrieve(id) {
        if (id === "acct_w1") {
          return {
            individual: { address: { line1: "Storgatan 1", postal_code: "11432", city: "Stockholm", country: "SE" } },
            external_accounts: { data: [{ object: "bank_account", bank_name: "SEB", last4: "4321" }] },
          };
        }
        return {};
      },
    },
  };

  const report = await buildDac7Report(db, fakeStripe, { year: 2026, reveal: false });
  assert.equal(report.formType, "KU90");
  assert.equal(report.deadline, "2027-01-31");
  assert.equal(report.summary.sellerCount, 2);
  assert.equal(report.summary.totalActivities, 3);
  assert.equal(report.summary.totalConsiderationOre, 600000);

  const erik = report.sellers.find((s) => s.uid === "w1");
  assert.equal(erik.quarters[0].considerationOre, 100000);
  assert.equal(erik.quarters[2].considerationOre, 200000);
  assert.equal(erik.address.city, "Stockholm");
  assert.ok(erik.bankIdentifier.includes("4321"));
  assert.ok(erik.missingFields.some((f) => f.includes("IBAN")));

  const csv = dac7ToCsv(report);
  assert.ok(csv.includes("203_Inkomstar"));
  assert.ok(csv.includes("1311_Q1_Ersattning_SEK"));
  assert.ok(csv.includes("Lind Städ AB"));
});

test("buildRevenueReport splits Stripe service fees (Apple 0 kr) and Guldram (Apple 15% estimate + Web Stripe)", async () => {
  const now = Date.UTC(2026, 11, 31, 12, 0, 0);
  const db = fakeDb({
    jobs: {
      j1: { paymentStatus: "succeeded", amountOre: 110000, workOre: 100000, feeOre: 10000, paidAt: now - 3600_000 },
    },
    goldPurchases: {
      g1: { platform: "ios", amountOre: 7900, status: "paid", paidAt: now - 7200_000 },
      g2: { platform: "web", amountOre: 7900, stripeFeeOre: 300, status: "paid", paidAt: now - 7200_000 },
    },
  });

  const fakeStripe = {
    balanceTransactions: {
      async list() {
        return {
          has_more: false,
          data: [{ id: "txn_1", type: "charge", amount: 110000, fee: 2200, description: "VELIO Hemstäd" }],
        };
      },
    },
  };

  const rev = await buildRevenueReport(db, fakeStripe, { range: "week", appleRate: 15, now });
  assert.equal(rev.services.grossVolumeOre, 110000);
  assert.equal(rev.services.platformFeeOre, 10000);
  assert.equal(rev.services.stripeFeeOre, 2200);
  assert.equal(rev.services.appleFeeOre, 0);
  assert.equal(rev.services.netRevenueOre, 7800);

  assert.equal(rev.guldram.grossOre, 15800);
  assert.equal(rev.guldram.iosGrossOre, 7900);
  assert.equal(rev.guldram.webGrossOre, 7900);
  assert.equal(rev.guldram.appleFeeOre, Math.round(7900 * 0.15)); // 1185
  assert.equal(rev.guldram.appleFeeEstimated, true);
  assert.equal(rev.guldram.stripeFeeOre, 300);
  assert.equal(rev.guldram.netRevenueOre, 15800 - 1185 - 300);
  assert.equal(rev.totalNetRevenueOre, 7800 + (15800 - 1185 - 300));
});

test("getOverview computes open alert counts and KPIs", async () => {
  const now = Date.now();
  const db = fakeDb({
    alerts: {
      a1: { severity: "critical", status: "open", title: "Fail", createdAt: now - 1000 },
      a2: { severity: "warning", status: "resolved", title: "Old", createdAt: now - 2000 },
    },
    users: { u1: { createdAt: now - 1000 } },
    jobs: { j1: { createdAt: now - 1000, paidAt: now - 500, paymentStatus: "succeeded", amountOre: 55000, feeOre: 5000 } },
    reports: { r1: { status: "open" } },
    supportThreads: { s1: { status: "open" } },
  });
  const ov = await getOverview(db, now);
  assert.equal(ov.counts.alertsCritical, 1);
  assert.equal(ov.counts.alertsOpen, 1);
  assert.equal(ov.counts.openReports, 1);
  assert.equal(ov.counts.waitingSupport, 1);
  assert.equal(ov.kpis.jobsToday, 1);
  assert.equal(ov.kpis.gmvTodayOre, 55000);
});
