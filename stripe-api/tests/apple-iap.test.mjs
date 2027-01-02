import test from "node:test";
import assert from "node:assert/strict";
import { Environment, NotificationTypeV2, Subtype } from "@apple/app-store-server-library";
import {
  DEFAULT_BUNDLE_ID,
  DEFAULT_GULDRAM_PRODUCT_ID,
  appAccountTokenForUid,
  getGoldStatusForUser,
  handleAppleServerNotification,
  loadAppleRootCerts,
  verifyApplePurchaseForUser,
} from "../lib/apple-iap.js";
import { buildRevenueReport } from "../lib/admin-tools.js";

// Lightweight in-memory Firestore mock matching Firebase Admin SDK subset used by apple-iap + admin-tools.
function makeMockDb() {
  const store = new Map(); // col -> Map(id -> data)
  const ensure = (col) => {
    if (!store.has(col)) store.set(col, new Map());
    return store.get(col);
  };
  const makeSnap = (id, data) => ({
    id,
    exists: data !== undefined,
    data: () => (data === undefined ? undefined : { ...data }),
  });
  return {
    _store: store,
    collection(col) {
      const m = ensure(col);
      return {
        doc(id) {
          return {
            id,
            async get() {
              return makeSnap(id, m.get(id));
            },
            async set(patch, opts) {
              const prev = opts?.merge ? (m.get(id) || {}) : {};
              m.set(id, { ...prev, ...patch });
            },
          };
        },
        where(field, op, value) {
          assert.equal(op, "==");
          return {
            limit(n) {
              return {
                async get() {
                  const docs = [];
                  for (const [id, data] of m.entries()) {
                    if (data && data[field] === value) {
                      docs.push(makeSnap(id, data));
                      if (docs.length >= n) break;
                    }
                  }
                  return { empty: docs.length === 0, docs };
                },
              };
            },
          };
        },
        limit(n) {
          return {
            async get() {
              const docs = [];
              for (const [id, data] of m.entries()) {
                docs.push(makeSnap(id, data));
                if (docs.length >= n) break;
              }
              return { empty: docs.length === 0, docs };
            },
          };
        },
        async get() {
          const docs = [...m.entries()].map(([id, data]) => makeSnap(id, data));
          return { empty: docs.length === 0, docs };
        },
      };
    },
  };
}

function makeMockVerifiers({ prod = {}, sandbox = {} } = {}) {
  const make = (env, map) => ({
    env,
    verifier: {
      async verifyAndDecodeTransaction(jws) {
        if (map.tx && map.tx[jws]) return map.tx[jws];
        throw new Error("invalid tx jws");
      },
      async verifyAndDecodeNotification(jws) {
        if (map.notif && map.notif[jws]) return map.notif[jws];
        throw new Error("invalid notif jws");
      },
      async verifyAndDecodeRenewalInfo(jws) {
        if (map.renewal && map.renewal[jws]) return map.renewal[jws];
        throw new Error("invalid renewal jws");
      },
    },
  });
  return [make(Environment.PRODUCTION, prod), make(Environment.SANDBOX, sandbox)];
}

test("loadAppleRootCerts loads the 3 bundled Apple DER root CAs", () => {
  const certs = loadAppleRootCerts();
  assert.equal(certs.length, 3);
  for (const buf of certs) {
    assert.ok(Buffer.isBuffer(buf) && buf.length > 400);
  }
});

test("appAccountTokenForUid produces a deterministic RFC 4122 UUIDv5", () => {
  const t1 = appAccountTokenForUid("uid_julia_123");
  const t2 = appAccountTokenForUid("uid_julia_123");
  const t3 = appAccountTokenForUid("uid_other_456");
  assert.equal(t1, t2);
  assert.notEqual(t1, t3);
  assert.match(t1, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("verifyApplePurchaseForUser grants entitlement, mirrors businesses/{uid}.goldUntil, records guldramPurchases, and is idempotent", async () => {
  const db = makeMockDb();
  const uid = "helper_1";
  await db.collection("businesses").doc(uid).set({ uid, companyName: "Anna S.", published: true });

  const now = 1_800_000_000_000;
  const expires = now + 7 * 24 * 60 * 60 * 1000;
  const tx = {
    bundleId: DEFAULT_BUNDLE_ID,
    productId: DEFAULT_GULDRAM_PRODUCT_ID,
    transactionId: "20000001001",
    originalTransactionId: "20000001000",
    appAccountToken: appAccountTokenForUid(uid),
    purchaseDate: now - 1000,
    expiresDate: expires,
    price: 49000, // 49.00 SEK in milliunits
    currency: "SEK",
    environment: "Production",
  };
  const verifiers = makeMockVerifiers({ prod: { tx: { "jws-tx-1": tx } } });

  const res1 = await verifyApplePurchaseForUser(db, uid, { signedTransactionInfo: "jws-tx-1" }, { verifiers, now: () => now });
  assert.equal(res1.ok, true);
  assert.equal(res1.isGoldActive, true);
  assert.equal(res1.goldExpiresAt, expires);
  assert.equal(res1.environment, "Production");

  const userDoc = (await db.collection("users").doc(uid).get()).data();
  assert.equal(userDoc.isGoldActive, true);
  assert.equal(userDoc.goldExpiresAt.toMillis(), expires);
  assert.equal(userDoc.goldUntil.toMillis(), expires);

  const bizDoc = (await db.collection("businesses").doc(uid).get()).data();
  assert.equal(bizDoc.goldUntil.toMillis(), expires);

  const purchaseDoc = (await db.collection("guldramPurchases").doc("20000001001").get()).data();
  assert.equal(purchaseDoc.status, "paid");
  assert.equal(purchaseDoc.platform, "ios");
  assert.equal(purchaseDoc.amountSek, 49);
  assert.equal(purchaseDoc.amountOre, 4900);
  assert.equal(purchaseDoc.estimatedProceedsOre, 4165); // 4900 - 15% (735)

  // Re-submitting the same transaction is idempotent
  const res2 = await verifyApplePurchaseForUser(db, uid, { signedTransactionInfo: "jws-tx-1", restored: true }, { verifiers, now: () => now });
  assert.equal(res2.isGoldActive, true);
  assert.equal(db._store.get("guldramPurchases").size, 1);

  // Admin revenue report picks up the recorded purchase with gross & estimated Apple fee
  const rev = await buildRevenueReport(db, null, { range: "month", appleRate: 15, now: now + 1000 });
  assert.equal(rev.guldram.iosCount, 1);
  assert.equal(rev.guldram.iosGrossOre, 4900);
  assert.equal(rev.guldram.appleFeeOre, 735);
  assert.equal(rev.guldram.netRevenueOre, 4165);
});

test("verifyApplePurchaseForUser falls back to Sandbox and rejects mismatched account token or wrong product", async () => {
  const db = makeMockDb();
  const uid = "helper_sandbox";
  const now = 1_800_000_000_000;
  const expires = now + 3 * 60 * 1000;

  const sandboxTx = {
    bundleId: DEFAULT_BUNDLE_ID,
    productId: DEFAULT_GULDRAM_PRODUCT_ID,
    transactionId: "sbx_1",
    originalTransactionId: "sbx_orig_1",
    appAccountToken: appAccountTokenForUid(uid),
    purchaseDate: now,
    expiresDate: expires,
    price: 49000,
    currency: "SEK",
    environment: "Sandbox",
  };
  const wrongTokenTx = { ...sandboxTx, transactionId: "sbx_2", appAccountToken: appAccountTokenForUid("someone_else") };
  const wrongProductTx = { ...sandboxTx, transactionId: "sbx_3", productId: "nu.velio.app.other" };

  const verifiers = makeMockVerifiers({
    sandbox: {
      tx: {
        "jws-sbx": sandboxTx,
        "jws-wrong-token": wrongTokenTx,
        "jws-wrong-product": wrongProductTx,
      },
    },
  });

  const ok = await verifyApplePurchaseForUser(db, uid, { signedTransactionInfo: "jws-sbx" }, { verifiers, now: () => now });
  assert.equal(ok.environment, "Sandbox");
  assert.equal(ok.isGoldActive, true);

  await assert.rejects(
    () => verifyApplePurchaseForUser(db, uid, { signedTransactionInfo: "jws-wrong-token" }, { verifiers, now: () => now }),
    (err) => err.status === 403 && err.code === "account_token_mismatch",
  );
  await assert.rejects(
    () => verifyApplePurchaseForUser(db, uid, { signedTransactionInfo: "jws-wrong-product" }, { verifiers, now: () => now }),
    (err) => err.status === 400 && err.code === "product_mismatch",
  );
});

test("handleAppleServerNotification handles DID_RENEW, DID_FAIL_TO_RENEW (GRACE_PERIOD), EXPIRED, REFUND, REVOKE, TEST, and deduplicates", async () => {
  const db = makeMockDb();
  const uid = "helper_notif";
  await db.collection("businesses").doc(uid).set({ uid, companyName: "Bo A.", published: true });

  const now = 1_800_000_000_000;
  const week = 7 * 24 * 60 * 60 * 1000;

  // Seed initial subscription via verify
  const tx1 = {
    bundleId: DEFAULT_BUNDLE_ID,
    productId: DEFAULT_GULDRAM_PRODUCT_ID,
    transactionId: "tx_100",
    originalTransactionId: "orig_100",
    appAccountToken: appAccountTokenForUid(uid),
    purchaseDate: now,
    expiresDate: now + week,
    price: 49000,
    currency: "SEK",
    environment: "Production",
  };
  const tx2 = { ...tx1, transactionId: "tx_101", purchaseDate: now + week, expiresDate: now + 2 * week };
  const txExpired = { ...tx2, expiresDate: now - 5000 };

  const verifiers = makeMockVerifiers({
    prod: {
      tx: {
        "jws-tx-1": tx1,
        "jws-tx-2": tx2,
        "jws-tx-expired": txExpired,
      },
      renewal: {
        "jws-ren-grace": { gracePeriodExpiresDate: now + 2 * 24 * 60 * 60 * 1000 },
      },
      notif: {
        "n-test": { notificationUUID: "u-test", notificationType: NotificationTypeV2.TEST },
        "n-renew": {
          notificationUUID: "u-renew",
          notificationType: NotificationTypeV2.DID_RENEW,
          data: { environment: "Production", signedTransactionInfo: "jws-tx-2" },
        },
        "n-grace": {
          notificationUUID: "u-grace",
          notificationType: NotificationTypeV2.DID_FAIL_TO_RENEW,
          subtype: Subtype.GRACE_PERIOD,
          data: { environment: "Production", signedTransactionInfo: "jws-tx-expired", signedRenewalInfo: "jws-ren-grace" },
        },
        "n-expired": {
          notificationUUID: "u-expired",
          notificationType: NotificationTypeV2.EXPIRED,
          data: { environment: "Production", signedTransactionInfo: "jws-tx-expired" },
        },
        "n-refund": {
          notificationUUID: "u-refund",
          notificationType: NotificationTypeV2.REFUND,
          data: { environment: "Production", signedTransactionInfo: "jws-tx-2" },
        },
        "n-revoke": {
          notificationUUID: "u-revoke",
          notificationType: NotificationTypeV2.REVOKE,
          data: { environment: "Production", signedTransactionInfo: "jws-tx-2" },
        },
      },
    },
  });

  await verifyApplePurchaseForUser(db, uid, { signedTransactionInfo: "jws-tx-1" }, { verifiers, now: () => now });

  // TEST notification
  const t = await handleAppleServerNotification(db, { signedPayload: "n-test" }, { verifiers, now: () => now });
  assert.equal(t.handled, "TEST");

  // DID_RENEW records new transaction and extends expiry
  const r = await handleAppleServerNotification(db, { signedPayload: "n-renew" }, { verifiers, now: () => now });
  assert.equal(r.isGoldActive, true);
  assert.equal(r.goldExpiresAt, now + 2 * week);
  assert.equal(db._store.get("guldramPurchases").size, 2);

  // Duplicate notificationUUID is ignored
  const dup = await handleAppleServerNotification(db, { signedPayload: "n-renew" }, { verifiers, now: () => now });
  assert.equal(dup.duplicate, true);

  // DID_FAIL_TO_RENEW with GRACE_PERIOD keeps gold active until gracePeriodExpiresDate
  const g = await handleAppleServerNotification(db, { signedPayload: "n-grace" }, { verifiers, now: () => now });
  assert.equal(g.isGoldActive, true);
  assert.equal(g.goldExpiresAt, now + 2 * 24 * 60 * 60 * 1000);

  // EXPIRED turns off gold on both users/{uid} and businesses/{uid}
  const ex = await handleAppleServerNotification(db, { signedPayload: "n-expired" }, { verifiers, now: () => now });
  assert.equal(ex.isGoldActive, false);
  assert.equal((await db.collection("users").doc(uid).get()).data().isGoldActive, false);
  assert.equal((await db.collection("businesses").doc(uid).get()).data().goldUntil, null);

  // REFUND turns off gold and marks purchase refunded
  const rf = await handleAppleServerNotification(db, { signedPayload: "n-refund" }, { verifiers, now: () => now });
  assert.equal(rf.isGoldActive, false);
  assert.equal((await db.collection("guldramPurchases").doc("tx_101").get()).data().status, "refunded");

  // REVOKE turns off gold
  const rv = await handleAppleServerNotification(db, { signedPayload: "n-revoke" }, { verifiers, now: () => now });
  assert.equal(rv.isGoldActive, false);

  // Status endpoint reports inactive after revoke
  const status = await getGoldStatusForUser(db, uid, now);
  assert.equal(status.isGoldActive, false);
});
