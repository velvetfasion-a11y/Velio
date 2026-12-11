import test from "node:test";
import assert from "node:assert/strict";
import { loginSessionKey, newLoginSessionId, readLoginSessionId, wantsLogin } from "../lib/bankid-login.js";

test("standalone login mode: no bearer or explicit mode=login", () => {
  assert.equal(wantsLogin({ headers: {}, body: {} }), true);
  assert.equal(wantsLogin({ headers: { authorization: "Bearer abc" }, body: {} }), false);
  assert.equal(wantsLogin({ headers: { authorization: "Bearer abc" }, body: { mode: "login" } }), true);
  assert.equal(wantsLogin({ headers: {}, body: undefined }), true);
});

test("login session ids are random, url-safe and stored only as a hash", () => {
  const a = newLoginSessionId();
  const b = newLoginSessionId();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  const key = loginSessionKey(a);
  assert.match(key, /^login_[0-9a-f]{64}$/);
  assert.ok(!key.includes(a));
  assert.equal(readLoginSessionId({ body: { sessionId: a } }), a);
  assert.equal(readLoginSessionId({ body: { sessionId: "../users/x" } }), "");
  assert.equal(readLoginSessionId({ body: {} }), "");
});
