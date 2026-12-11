import test from "node:test";
import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import {
  ACR_ANOTHER_DEVICE_QR,
  ACR_BANKID,
  ACR_SAME_DEVICE,
  iduraAcrValues,
  iduraBrokerDomain,
  iduraConfigured,
  iduraEnvironment,
  iduraReadiness,
} from "../lib/idura-env.js";
import {
  assertIdTokenShape,
  clientIp,
  clientOrderFields,
  clientStatusBody,
  describeHeadlessPoll,
  describeHeadlessStart,
  pollHeadless,
  resetJwksCache,
  startHeadless,
} from "../lib/idura.js";

const PN = "196802020575";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = publicKey.export({ format: "jwk" });
jwk.kid = "test-key";
jwk.use = "sig";
jwk.alg = "RS256";

const ENV = {
  IDURA_DOMAIN: "velio.idura.broker",
  IDURA_CLIENT_ID: "velio-client",
  IDURA_CLIENT_SECRET: "test-secret-not-a-real-secret",
  IDURA_ACR_VALUES: undefined,
  VERCEL_ENV: undefined,
};

function withEnv(values, fn) {
  const keys = Object.keys(values);
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
}

function b64url(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return Buffer.from(text).toString("base64url");
}

function signToken(payload, { kid = "test-key", alg = "RS256" } = {}) {
  const header = b64url({ alg, kid, typ: "JWT" });
  const body = b64url(payload);
  const sign = createSign("RSA-SHA256");
  sign.update(`${header}.${body}`);
  sign.end();
  return `${header}.${body}.${sign.sign(privateKey).toString("base64url")}`;
}

function tokenPayload(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: "https://velio.idura.broker",
    aud: "velio-client",
    exp: now + 600,
    nbf: now - 5,
    acr: ACR_BANKID,
    identityscheme: "sebankid",
    ssn: PN,
    name: "Terne Paulsen",
    given_name: "Terne",
    family_name: "Paulsen",
    ...overrides,
  };
}

function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const href = String(url);
    calls.push({ href, options, body: options.body ? String(options.body) : "" });
    const route = routes.find((item) => href === item.href || href.startsWith(item.prefix || "\0"));
    if (!route) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: route.status < 400, status: route.status, json: async () => route.json };
  };
  return { fetch: fetchImpl, calls };
}

test("Idura test brokers report the BankID test environment", () => {
  assert.equal(iduraEnvironment("velionu.test.idura.broker"), "test");
  assert.equal(iduraEnvironment("https://velionu.test.idura.broker/"), "test");
  assert.equal(iduraEnvironment("acme.test.criipto.id"), "test");
  assert.equal(iduraEnvironment("acme.test.criipto.io"), "test");
  assert.equal(iduraEnvironment("acme-test.criipto.id"), "production");
});

test("Idura production brokers report production and the domain is normalised", () => {
  assert.equal(iduraEnvironment("velio.idura.broker"), "production");
  assert.equal(iduraEnvironment("login.velio.nu"), "production");
  assert.equal(iduraEnvironment(""), "unconfigured");
  assert.equal(iduraEnvironment(undefined), "unconfigured");
  assert.equal(iduraBrokerDomain(" HTTPS://Velio.idura.broker/oauth2/authorize "), "velio.idura.broker");
  assert.equal(iduraBrokerDomain("https://user:pass@evil.example/path"), "");
  assert.equal(iduraBrokerDomain("not a domain"), "");
});

test("BankID stays off until domain, client id and client secret are all set", () => {
  assert.equal(iduraConfigured({ IDURA_DOMAIN: "velio.idura.broker", IDURA_CLIENT_ID: "a", IDURA_CLIENT_SECRET: "b" }), true);
  assert.equal(iduraConfigured({ IDURA_DOMAIN: "velio.idura.broker", IDURA_CLIENT_ID: "a", IDURA_CLIENT_SECRET: "" }), false);
  assert.equal(iduraConfigured({ IDURA_DOMAIN: "", IDURA_CLIENT_ID: "a", IDURA_CLIENT_SECRET: "b" }), false);
  assert.deepEqual(iduraReadiness({ IDURA_DOMAIN: "", IDURA_CLIENT_ID: "", IDURA_CLIENT_SECRET: "" }), {
    ready: false,
    environment: "unconfigured",
    missing: "idura",
  });
  assert.equal(iduraReadiness({ IDURA_DOMAIN: "velionu.test.idura.broker", IDURA_CLIENT_ID: "a", IDURA_CLIENT_SECRET: "b" }).environment, "test");
});

test("a Criipto-style client id is sent form-encoded, never as a raw personnummer", async () => {
  const { fetch, calls } = fakeFetch([
    {
      href: "https://velionu.test.idura.broker/headless/authorize",
      status: 200,
      json: { headless_req_id: "3857f8ff-21b9-48ae-a732-a3bd8128a7ae", expires_in: 30, acr_data: { autoStartToken: "auto-2" } },
    },
  ]);
  await withEnv(
    { ...ENV, IDURA_DOMAIN: "https://velionu.test.idura.broker/oauth2", IDURA_CLIENT_ID: "urn:my:application:identifier:example" },
    async () => {
      const started = await startHeadless("203.0.113.4", { fetch });
      assert.equal(started.autoStartToken, "auto-2");
      const params = new URLSearchParams(calls[0].body);
      assert.equal(calls[0].href, "https://velionu.test.idura.broker/headless/authorize");
      assert.equal(params.get("client_id"), "urn:my:application:identifier:example");
      assert.equal(params.get("acr_values"), ACR_BANKID);
      assert.match(calls[0].options.headers.Authorization, /^Basic /);
      assert.equal(params.get("ssn"), null);
    },
  );
});

test("the default ACR covers Swedish BankID, and same-device or QR can be chosen", () => {
  assert.equal(iduraAcrValues({ raw: "" }), ACR_BANKID);
  assert.equal(iduraAcrValues({ device: "qr", raw: "" }), ACR_ANOTHER_DEVICE_QR);
  assert.equal(iduraAcrValues({ device: "same", raw: "" }), ACR_SAME_DEVICE);
  assert.equal(iduraAcrValues({ device: "same", raw: "urn:grn:authn:se:bankid:another-device:qr" }), ACR_ANOTHER_DEVICE_QR);
});

test("BankID tokens must be RS256, unexpired, for this client, and a BankID login", () => {
  const now = Date.UTC(2026, 5, 1);
  const payload = {
    iss: "https://velio.idura.broker",
    aud: "client",
    exp: Math.floor(now / 1000) + 120,
    acr: ACR_BANKID,
  };
  assert.equal(assertIdTokenShape({ alg: "RS256", kid: "k1" }, payload, { issuer: payload.iss, audience: "client", now }).acr, payload.acr);
  assert.equal(
    assertIdTokenShape({ alg: "RS256", kid: "k1" }, { ...payload, acr: "", identityscheme: "sebankid" }, { issuer: payload.iss, audience: "client", now }).identityscheme,
    "sebankid",
  );
  assert.throws(() => assertIdTokenShape({ alg: "none", kid: "k1" }, payload, { issuer: payload.iss, audience: "client", now }));
  assert.throws(() => assertIdTokenShape({ alg: "RS256" }, payload, { issuer: payload.iss, audience: "client", now }));
  assert.throws(() => assertIdTokenShape({ alg: "RS256", kid: "k1" }, { ...payload, exp: undefined }, { issuer: payload.iss, audience: "client", now }));
  assert.throws(() => assertIdTokenShape({ alg: "RS256", kid: "k1" }, payload, { issuer: payload.iss, audience: "other", now }));
  assert.throws(() => assertIdTokenShape({ alg: "RS256", kid: "k1" }, { ...payload, acr: "urn:grn:authn:dk:mitid" }, { issuer: payload.iss, audience: "client", now }));
});

test("headless start posts to Idura with the client secret and never a personnummer", async () => {
  const { fetch, calls } = fakeFetch([
    {
      href: "https://velio.idura.broker/headless/authorize",
      status: 200,
      json: {
        headless_req_id: "3857f8ff-21b9-48ae-a732-a3bd8128a7ae",
        expires_in: 120,
        acr_data: { qrData: "bankid.qr.0.abc", autoStartToken: "auto-1", hintCode: "outstandingTransaction" },
      },
    },
  ]);
  await withEnv(ENV, async () => {
    const started = await startHeadless("203.0.113.8", { fetch, device: "qr" });
    assert.equal(started.reqId, "3857f8ff-21b9-48ae-a732-a3bd8128a7ae");
    assert.equal(started.autoStartToken, "auto-1");
    const params = new URLSearchParams(calls[0].body);
    assert.equal(calls[0].href, "https://velio.idura.broker/headless/authorize");
    assert.equal(params.get("acr_values"), ACR_ANOTHER_DEVICE_QR);
    assert.equal(params.get("end_user_ip"), "203.0.113.8");
    assert.equal(params.get("client_id"), "velio-client");
    assert.equal(params.get("client_secret"), "test-secret-not-a-real-secret");
    assert.equal(params.get("personalNumber"), null);
    assert.equal(params.get("ssn"), null);
    assert.match(calls[0].options.headers.Authorization, /^Basic /);
    const fields = await clientOrderFields(started);
    const json = JSON.stringify(fields);
    assert.match(fields.qrImage, /^data:image\/png;base64,/);
    assert.equal(fields.autoStartUrl, "https://app.bankid.com/?autostarttoken=auto-1&redirect=null");
    assert.equal(json.includes(PN), false);
    assert.equal(json.includes("test-secret"), false);
    assert.equal(Object.hasOwn(fields, "ssn"), false);
    assert.equal(Object.hasOwn(fields, "id_token"), false);
  });
});

test("a pending poll keeps the QR and a completed token is verified without leaving the server", async () => {
  const idToken = signToken(tokenPayload());
  const pending = fakeFetch([
    {
      href: "https://velio.idura.broker/oauth2/token",
      status: 400,
      json: { error: "authorization_pending", acr_data: { qrData: "bankid.qr.1.def", hintCode: "userSign" } },
    },
  ]);
  const complete = fakeFetch([
    { href: "https://velio.idura.broker/oauth2/token", status: 200, json: { id_token: idToken, access_token: "do-not-leak" } },
    { href: "https://velio.idura.broker/.well-known/openid-configuration", status: 200, json: { jwks_uri: "https://velio.idura.broker/oauth2/jwks" } },
    { prefix: "https://velio.idura.broker/oauth2/jwks", status: 200, json: { keys: [jwk] } },
  ]);
  await withEnv(ENV, async () => {
    resetJwksCache();
    const waiting = await pollHeadless("3857f8ff-21b9-48ae-a732-a3bd8128a7ae", { fetch: pending.fetch });
    assert.equal(waiting.status, "pending");
    assert.equal(waiting.hintCode, "userSign");
    assert.equal(JSON.stringify(waiting).includes(PN), false);
    const params = new URLSearchParams(pending.calls[0].body);
    assert.equal(params.get("grant_type"), "urn:grn:params:grant-type:headless");
    assert.equal(params.get("headless_req_id"), "3857f8ff-21b9-48ae-a732-a3bd8128a7ae");

    const done = await pollHeadless("3857f8ff-21b9-48ae-a732-a3bd8128a7ae", { fetch: complete.fetch });
    assert.equal(done.status, "complete");
    assert.equal(done.claims.ssn, PN);
    assert.equal(done.claims.name, "Terne Paulsen");
    assert.equal(Object.hasOwn(done, "idToken"), false);
    assert.equal(JSON.stringify(done).includes("do-not-leak"), false);
    const browser = clientStatusBody({ mode: "verify" }, { kind: "verified", name: done.claims.name, ageBand: "adult", ssn: done.claims.ssn, id_token: idToken });
    const json = JSON.stringify(browser);
    assert.equal(browser.status, "verified");
    assert.equal(browser.provider, "idura");
    assert.equal(json.includes(PN), false);
    assert.equal(json.includes(idToken), false);
    assert.equal(Object.hasOwn(browser, "ssn"), false);
  });
});

test("a bad signature, the wrong audience, and a high-risk token are refused", async () => {
  const good = signToken(tokenPayload());
  const tampered = `${good.slice(0, -4)}aaaa`;
  const otherAudience = signToken(tokenPayload({ aud: "someone-else" }));
  const highRisk = signToken(tokenPayload({ risk: "high" }));
  const discovery = [
    { href: "https://velio.idura.broker/.well-known/openid-configuration", status: 200, json: { jwks_uri: "https://velio.idura.broker/oauth2/jwks" } },
    { prefix: "https://velio.idura.broker/oauth2/jwks", status: 200, json: { keys: [jwk] } },
  ];
  await withEnv(ENV, async () => {
    resetJwksCache();
    for (const idToken of [tampered, otherAudience]) {
      const { fetch } = fakeFetch([{ href: "https://velio.idura.broker/oauth2/token", status: 200, json: { id_token: idToken } }, ...discovery]);
      await assert.rejects(pollHeadless("3857f8ff-21b9-48ae-a732-a3bd8128a7ae", { fetch }), (error) => error.code === "idura_token_invalid");
      resetJwksCache();
    }
    const { fetch } = fakeFetch([{ href: "https://velio.idura.broker/oauth2/token", status: 200, json: { id_token: highRisk } }, ...discovery]);
    await assert.rejects(pollHeadless("3857f8ff-21b9-48ae-a732-a3bd8128a7ae", { fetch }), (error) => error.code === "bankid_high_risk" && !String(error.message).includes(PN));
  });
});

test("Idura pending, declined, and expired polls stay free of the personnummer", () => {
  assert.equal(describeHeadlessPoll(400, { error: "slow_down", acr_data: { qrData: "bankid.qr.2.ghi" } }).status, "pending");
  assert.equal(describeHeadlessPoll(400, { error: "access_denied", error_description: "user declined" }).status, "failed");
  assert.equal(describeHeadlessPoll(400, { error: "expired_token" }).status, "expired");
  assert.throws(() => describeHeadlessStart(401, { error: "invalid_client", error_description: PN }));
  const failed = describeHeadlessPoll(400, { error: "access_denied", error_description: PN });
  assert.equal(JSON.stringify(failed).includes(PN), false);
});

test("production refuses a missing end-user IP", async () => {
  await withEnv({ ...ENV, VERCEL_ENV: "production" }, () => {
    assert.throws(() => clientIp({ headers: {}, socket: { remoteAddress: "127.0.0.1" } }), /IP-adress/);
    assert.equal(clientIp({ headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" }, socket: {} }), "203.0.113.9");
  });
});

test("a JWKS document on another host is rejected", async () => {
  const idToken = signToken(tokenPayload());
  const { fetch } = fakeFetch([
    { href: "https://velio.idura.broker/oauth2/token", status: 200, json: { id_token: idToken } },
    { href: "https://velio.idura.broker/.well-known/openid-configuration", status: 200, json: { jwks_uri: "https://evil.example/jwks" } },
  ]);
  await withEnv(ENV, async () => {
    resetJwksCache();
    await assert.rejects(pollHeadless("3857f8ff-21b9-48ae-a732-a3bd8128a7ae", { fetch }), (error) => error.code === "idura_token_invalid");
  });
});
