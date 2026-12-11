import test from "node:test";
import assert from "node:assert/strict";
import { iduraBrokerDomain, iduraEnvironment } from "../lib/idura-env.js";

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
