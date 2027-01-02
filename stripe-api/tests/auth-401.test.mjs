import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import adminHandler from "../api/admin/[...path].js";
import maskedNumber from "../api/calls/_masked-number.js";
import accountSession from "../api/connect/account-session.js";
import connectAccount from "../api/connect/account.js";
import createPaymentIntent from "../api/create-payment-intent.js";
import bankidCollect from "../api/identity/bankid/_collect.js";
import bankidSync from "../api/identity/bankid/_sync.js";
import invoicePdf from "../api/invoices/[id]/pdf.js";
import releasePayout from "../api/release-payout.js";
import support from "../api/support/[...path].js";
import { isBadTokenError, userFromRequest } from "../lib/firebase.js";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({
  type: "service_account",
  project_id: "velio-auth-401-test",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  client_email: "firebase-adminsdk@velio-auth-401-test.iam.gserviceaccount.com",
});
process.env.TWILIO_ACCOUNT_SID = "ACtest";
process.env.TWILIO_AUTH_TOKEN = "test-token";
process.env.TWILIO_PROXY_NUMBERS = "+46701234567";

const SESSION = "Din inloggning har gått ut. Logga in igen.";

function authError(code, message) {
  return Object.assign(new Error(message), { code });
}

function fakeRes() {
  return {
    statusCode: 0,
    body: undefined,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
}

test("isBadTokenError treats client token failures as bad and server auth failures as not", () => {
  assert.equal(isBadTokenError(authError("auth/id-token-expired", "Firebase ID token has expired.")), true);
  assert.equal(isBadTokenError(authError("auth/argument-error", "Decoding Firebase ID token failed.")), true);
  assert.equal(isBadTokenError(authError("auth/id-token-revoked", "The Firebase ID token has been revoked.")), true);
  assert.equal(isBadTokenError(authError("auth/invalid-id-token", "The provided ID token is not a valid Firebase ID token.")), true);
  for (const code of [
    "auth/internal-error",
    "auth/network-request-failed",
    "auth/insufficient-permission",
    "auth/project-not-found",
    "auth/service-account-not-found",
    "auth/invalid-credential",
  ]) {
    assert.equal(isBadTokenError(authError(code, "Decoding Firebase ID token failed")), false, code);
  }
  assert.equal(isBadTokenError(new Error("Decoding Firebase ID token failed. Make sure you passed the entire string JWT")), true);
  assert.equal(isBadTokenError(new Error('Firebase ID token has incorrect "aud" (audience) claim.')), true);
  assert.equal(isBadTokenError(new Error('Firebase ID token has no "kid" claim.')), true);
  assert.equal(isBadTokenError(new Error("ID token has expired")), true);
  assert.equal(isBadTokenError(new Error("ID token is invalid")), true);
  assert.equal(isBadTokenError(new Error("FIREBASE_SERVICE_ACCOUNT is not set")), false);
  assert.equal(isBadTokenError(null), false);
});

test("an expired Firebase ID token becomes a 401 invalid session", async () => {
  await assert.rejects(
    userFromRequest(
      { headers: { authorization: "Bearer expired-token" } },
      { verifyIdToken: async () => { throw authError("auth/id-token-expired", "Firebase ID token has expired."); } },
    ),
    (error) => error.status === 401 && error.code === "invalid_token" && error.message === SESSION,
  );
});

test("a malformed token, including one reported only by message, becomes a 401", async () => {
  await assert.rejects(
    userFromRequest(
      { headers: { authorization: "bearer malformed" } },
      { verifyIdToken: async () => { throw authError("auth/argument-error", "Decoding Firebase ID token failed."); } },
    ),
    (error) => error.status === 401 && error.code === "invalid_token" && error.message === SESSION,
  );
  await assert.rejects(
    userFromRequest(
      { headers: { authorization: "Bearer eyJ.not.a.token" } },
      { verifyIdToken: async () => { throw new Error("Firebase ID token has incorrect \"aud\" (audience) claim."); } },
    ),
    (error) => error.status === 401 && error.code === "invalid_token",
  );
});

test("a missing or blank bearer is 401 without calling the verifier", async () => {
  const verifyIdToken = async () => {
    throw new Error("should not be called");
  };
  await assert.rejects(userFromRequest({ headers: {} }, { verifyIdToken }), (error) => error.status === 401 && error.message === "Logga in igen");
  await assert.rejects(
    userFromRequest({ headers: { authorization: "Bearer   " } }, { verifyIdToken }),
    (error) => error.status === 401 && error.message === "Logga in igen",
  );
  await assert.rejects(
    userFromRequest({ headers: { authorization: "Basic abc" } }, { verifyIdToken }),
    (error) => error.status === 401 && error.message === "Logga in igen",
  );
});

test("a valid token is returned and Bearer is parsed case-insensitively", async () => {
  let seen = "";
  const user = await userFromRequest(
    { headers: { authorization: "  bEaReR   abc.def.ghi  " } },
    {
      verifyIdToken: async (token) => {
        seen = token;
        return { uid: "user-1", admin: false };
      },
    },
  );
  assert.equal(seen, "abc.def.ghi");
  assert.equal(user.uid, "user-1");
});

test("a server-side auth outage is rethrown instead of becoming 401", async () => {
  const outage = authError("auth/network-request-failed", "Unable to reach Firebase Auth");
  await assert.rejects(
    userFromRequest({ headers: { authorization: "Bearer still-there" } }, { verifyIdToken: async () => { throw outage; } }),
    (error) => error === outage && error.status !== 401,
  );
  const internal = authError("auth/internal-error", "An internal error has occurred.");
  await assert.rejects(
    userFromRequest({ headers: { authorization: "Bearer still-there" } }, { verifyIdToken: async () => { throw internal; } }),
    (error) => error === internal,
  );
  const missing = new Error("FIREBASE_SERVICE_ACCOUNT is not set");
  await assert.rejects(
    userFromRequest({ headers: { authorization: "Bearer still-there" } }, { verifyIdToken: async () => { throw missing; } }),
    (error) => error === missing && error.status === undefined,
  );
});

test("the real verifier maps a malformed ID token to 401", async () => {
  await assert.rejects(
    userFromRequest({ headers: { authorization: "Bearer not-a-jwt" } }),
    (error) => error.status === 401 && error.code === "invalid_token" && error.message === SESSION,
  );
});

const routes = [
  { name: "create-payment-intent", handler: createPaymentIntent, method: "POST" },
  { name: "connect/account", handler: connectAccount, method: "POST" },
  { name: "connect/account-session", handler: accountSession, method: "POST" },
  { name: "release-payout", handler: releasePayout, method: "POST" },
  { name: "identity/bankid/_sync", handler: bankidSync, method: "POST" },
  { name: "identity/bankid/_collect", handler: bankidCollect, method: "POST" },
  { name: "invoices/[id]/pdf", handler: invoicePdf, method: "GET" },
  { name: "support/[...path]", handler: support, method: "POST" },
  { name: "calls/_masked-number", handler: maskedNumber, method: "POST" },
  { name: "admin/[...path]", handler: adminHandler, method: "GET" },
];

for (const route of routes) {
  test(`${route.name} returns 401 for a malformed Bearer token`, async () => {
    const res = fakeRes();
    await route.handler(
      {
        method: route.method,
        headers: { authorization: "Bearer not-a-jwt" },
        body: {},
        query: {},
      },
      res,
    );
    assert.equal(res.statusCode, 401, `${route.name} → ${res.statusCode} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error, SESSION);
  });
}
