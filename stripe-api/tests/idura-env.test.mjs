import test from "node:test";
import assert from "node:assert/strict";
import { iduraBrokerDomain, iduraEnvironment } from "../lib/idura-env.js";
import { assertIdTokenShape } from "../lib/idura.js";
import { cronAuthorized } from "../lib/cron-auth.js";

test("Idura test brokers report the BankID test environment", () => {
  assert.equal(iduraEnvironment("velionu.test.idura.broker"), "test");
  assert.equal(iduraEnvironment("https://velionu.test.idura.broker/"), "test");
  assert.equal(iduraEnvironment("acme.test.criipto.id"), "test");
  assert.equal(iduraEnvironment("acme-test.criipto.id"), "production");
});

test("Idura production brokers report production", () => {
  assert.equal(iduraEnvironment("velionu.idura.broker"), "production");
  assert.equal(iduraEnvironment("login.velio.nu"), "production");
  assert.equal(iduraEnvironment("contest.example.com"), "production");
});

test("missing domain is unconfigured and broker domain is normalised", () => {
  assert.equal(iduraEnvironment(""), "unconfigured");
  assert.equal(iduraEnvironment(undefined), "unconfigured");
  assert.equal(iduraBrokerDomain(" HTTPS://VelioNU.test.idura.broker/oauth2 "), "velionu.test.idura.broker");
});

test("BankID tokens must be RS256, unexpired, for this client, and a BankID login", () => {
  const now = Date.UTC(2026, 5, 1);
  const payload = {
    iss: "https://velionu.test.idura.broker",
    aud: "client",
    exp: Math.floor(now / 1000) + 120,
    acr: "urn:grn:authn:se:bankid",
  };
  assert.equal(assertIdTokenShape({ alg: "RS256", kid: "k1" }, payload, { issuer: payload.iss, audience: "client", now }).acr, payload.acr);
  assert.throws(() => assertIdTokenShape({ alg: "none", kid: "k1" }, payload, { issuer: payload.iss, audience: "client", now }));
  assert.throws(() => assertIdTokenShape({ alg: "RS256" }, payload, { issuer: payload.iss, audience: "client", now }));
  assert.throws(() => assertIdTokenShape({ alg: "RS256", kid: "k1" }, { ...payload, exp: undefined }, { issuer: payload.iss, audience: "client", now }));
  assert.throws(() => assertIdTokenShape({ alg: "RS256", kid: "k1" }, payload, { issuer: payload.iss, audience: "other", now }));
  assert.throws(() => assertIdTokenShape({ alg: "RS256", kid: "k1" }, { ...payload, acr: "other" }, { issuer: payload.iss, audience: "client", now }));
});

test("the payout cron refuses a missing or wrong secret", () => {
  assert.equal(cronAuthorized("Bearer right", ""), false);
  assert.equal(cronAuthorized("Bearer wrong", "right"), false);
  assert.equal(cronAuthorized("Bearer right", "right"), true);
});
