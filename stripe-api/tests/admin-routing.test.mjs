import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import adminHandler, { parts } from "../api/admin/[...path].js";

const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

function rewritten(url) {
  const request = new URL(url, "https://velio-api.vercel.app");
  for (const rewrite of config.rewrites) {
    const names = [];
    const pattern = rewrite.source.replace(/:([a-z]+)/g, (_, name) => {
      names.push(name);
      return "([^/]+)";
    });
    const match = request.pathname.match(new RegExp("^" + pattern + "$"));
    if (!match) continue;
    let destination = rewrite.destination;
    names.forEach((name, i) => {
      destination = destination.replaceAll(":" + name, match[i + 1]);
    });
    const target = new URL(destination, request);
    const query = {};
    for (const [key, value] of [...request.searchParams, ...target.searchParams]) query[key] = value;
    query.path = target.pathname.slice("/api/admin/".length).split("/");
    return { target, query };
  }
  return null;
}

const nested = [
  ["GET", "users/test"],
  ["GET", "users/test/timeline"],
  ["GET", "users/test/chats"],
  ["GET", "users/test/export"],
  ["GET", "chats/test/messages"],
  ["GET", "jobs/test"],
  ["GET", "jobs/test/chat"],
  ["GET", "support/test"],
  ["POST", "users/test/suspend"],
  ["POST", "users/test/unsuspend"],
  ["POST", "jobs/test/cancel"],
  ["POST", "jobs/test/retry-payout"],
  ["POST", "payments/test/refund"],
  ["POST", "alerts/test/ack"],
  ["POST", "reports/test/resolve"],
  ["POST", "support/test/messages"],
  ["POST", "support/test/close"],
];

test("nested admin routes rewrite to the admin function and resolve the full path", async () => {
  for (const [method, route] of nested) {
    const url = "/api/admin/" + route + "?format=csv&reveal=1";
    const result = rewritten(url);
    assert.ok(result, url + " has a rewrite");
    assert.equal(result.target.pathname, "/api/admin/multi");
    assert.equal(result.query.p, route);
    assert.equal(result.query.format, "csv");
    assert.equal(result.query.reveal, "1");
    assert.deepEqual(parts({ query: result.query, url }), route.split("/"));
    assert.deepEqual(parts({ query: { ...result.query, path: "multi" }, url }), route.split("/"));
    assert.deepEqual(parts({ query: { p: route }, url }), route.split("/"));

    const res = {
      code: 0,
      body: undefined,
      setHeader() {},
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; return this; },
      end() { return this; },
    };
    await adminHandler({ method, headers: {}, url, query: result.query, body: {} }, res);
    assert.equal(res.code, 401, method + " " + url);
    assert.deepEqual(res.body, { error: "Logga in igen" });
  }
});

test("single-segment and direct admin paths keep their existing parsing", () => {
  for (const route of ["overview", "search", "revenue", "dac7", "users", "alerts"]) {
    assert.equal(rewritten("/api/admin/" + route), null);
    assert.deepEqual(parts({ query: { path: [route] } }), [route]);
  }
  assert.deepEqual(parts({ query: { path: ["users", "test", "timeline"] } }), ["users", "test", "timeline"]);
  assert.deepEqual(parts({ query: { path: "users/test" } }), ["users", "test"]);
  assert.deepEqual(parts({ query: { "...path": ["chats", "test", "messages"] } }), ["chats", "test", "messages"]);
  assert.deepEqual(parts({ query: { p: "users/test/export" } }), ["users", "test", "export"]);
  assert.deepEqual(parts({ query: { path: ["users", "test"], p: "other/value" } }), ["users", "test"]);
  assert.deepEqual(parts({ query: { path: ["multi"] } }), ["multi"]);
  assert.deepEqual(parts({ query: {}, url: "/api/admin/users/a%20b/timeline?format=csv" }), ["users", "a b", "timeline"]);
});
