import assert from "node:assert/strict";
import test from "node:test";
import { handleClientError, parseReport, rateLimited } from "../lib/client-error.js";

function fakeRes() {
  return {
    statusCode: 0,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function fakeDb(saved) {
  return { collection: (name) => ({ add: async (doc) => saved.push({ name, doc }) }) };
}

test("client error report: stores scrubbed report without sign-in", async () => {
  const saved = [];
  const res = fakeRes();
  await handleClientError(
    {
      method: "POST",
      headers: { "x-forwarded-for": "10.0.0.1" },
      body: JSON.stringify({ message: "Failed for anna@example.com 19900101-1234", stack: "at x", route: "/app/", source: "toast" }),
    },
    res,
    { adminDb: () => fakeDb(saved), userFromRequest: async () => ({ uid: "u1" }) },
  );
  assert.equal(res.statusCode, 202);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, "clientErrors");
  assert.equal(saved[0].doc.uid, "");
  assert.match(saved[0].doc.message, /\[e-post\]/);
  assert.doesNotMatch(saved[0].doc.message, /anna@|19900101/);
});

test("client error report: verified uid is stored, bad token ignored", async () => {
  const saved = [];
  const deps = { adminDb: () => fakeDb(saved), userFromRequest: async () => ({ uid: "u42" }) };
  await handleClientError({ method: "POST", headers: { authorization: "Bearer ok", "x-forwarded-for": "10.0.0.2" }, body: { message: "boom" } }, fakeRes(), deps);
  assert.equal(saved[0].doc.uid, "u42");
  const bad = { adminDb: () => fakeDb(saved), userFromRequest: async () => { throw new Error("bad"); } };
  const res = fakeRes();
  await handleClientError({ method: "POST", headers: { authorization: "Bearer bad", "x-forwarded-for": "10.0.0.3" }, body: { message: "boom" } }, res, bad);
  assert.equal(res.statusCode, 202);
  assert.equal(saved[1].doc.uid, "");
});

test("client error report: rejects empty and non-POST, rate limits floods", async () => {
  const saved = [];
  const deps = { adminDb: () => fakeDb(saved), userFromRequest: async () => ({ uid: "" }) };
  let res = fakeRes();
  await handleClientError({ method: "GET", headers: {}, body: {} }, res, deps);
  assert.equal(res.statusCode, 405);
  res = fakeRes();
  await handleClientError({ method: "POST", headers: {}, body: {} }, res, deps);
  assert.equal(res.statusCode, 400);
  const codes = [];
  for (let i = 0; i < 22; i += 1) {
    res = fakeRes();
    await handleClientError({ method: "POST", headers: { "x-forwarded-for": "10.9.9.9" }, body: { message: `e${i}` } }, res, deps);
    codes.push(res.statusCode);
  }
  assert.equal(codes[0], 202);
  assert.equal(codes[21], 429);
  assert.equal(rateLimited("fresh-key"), false);
  assert.equal(parseReport("not json").message, "");
});
