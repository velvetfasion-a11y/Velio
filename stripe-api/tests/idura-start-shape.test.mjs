import assert from "node:assert/strict";
import test from "node:test";
import {
  describeHeadlessPoll,
  describeHeadlessStart,
  HEADLESS_REQ_ID_RE,
  logIduraFailure,
  logIduraShape,
  pollHeadless,
} from "../lib/idura.js";

const REAL_ID = "hl_0123456789abcdef0123456789abcdef.012345";
const PN = "196802020575";

const ENV = {
  IDURA_DOMAIN: "velio.idura.broker",
  IDURA_CLIENT_ID: "velio-client",
  IDURA_CLIENT_SECRET: "test-secret-not-a-real-secret",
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

function capture(fn) {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.map(String).join(" "));
  let thrown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  } finally {
    console.error = original;
  }
  return { lines, thrown };
}

test("HEADLESS_REQ_ID_RE accepts Idura's 42-character headless_req_id and rejects unsafe ids", () => {
  assert.equal(REAL_ID.length, 42);
  assert.equal(HEADLESS_REQ_ID_RE.test(REAL_ID), true);
  assert.equal(/^[A-Za-z0-9-]{8,128}$/.test(REAL_ID), false);
  assert.equal(HEADLESS_REQ_ID_RE.test("3857f8ff-21b9-48ae-a732-a3bd8128a7ae"), true);
  assert.equal(HEADLESS_REQ_ID_RE.test("abcdefg"), false);
  assert.equal(HEADLESS_REQ_ID_RE.test("a".repeat(257)), false);
  assert.equal(HEADLESS_REQ_ID_RE.test("has space"), false);
  assert.equal(HEADLESS_REQ_ID_RE.test("åååååååå"), false);
  assert.equal(HEADLESS_REQ_ID_RE.test("aaaaaaaa\n"), false);
  assert.equal(HEADLESS_REQ_ID_RE.test(""), false);
});

test("describeHeadlessStart accepts a real-shaped headless_req_id", () => {
  const { lines, thrown } = capture(() =>
    describeHeadlessStart(200, {
      headless_req_id: REAL_ID,
      expires_in: 90,
      acr_data: { qrData: "bankid.qr.0.abc", autoStartToken: "auto-1", hintCode: "outstandingTransaction" },
    }),
  );
  assert.equal(thrown, undefined);
  assert.equal(lines.length, 0);
  const started = describeHeadlessStart(200, {
    headless_req_id: REAL_ID,
    expires_in: 90,
    acr_data: { qrData: "bankid.qr.0.abc", autoStartToken: "auto-1", hintCode: "outstandingTransaction" },
  });
  assert.equal(started.reqId, REAL_ID);
  assert.equal(started.expiresIn, 90);
  assert.equal(started.autoStartToken, "auto-1");
  assert.equal(started.qrData, "bankid.qr.0.abc");
});

test("describeHeadlessStart rejects an invalid headless_req_id and logs only safe diagnostics", () => {
  const { lines, thrown } = capture(() =>
    describeHeadlessStart(200, {
      headless_req_id: "not valid",
      error_description: `person ${PN}\n\tfailed`,
      access_token: "super-secret-token",
      id_token: "eyJ.secret.jwt",
      client_secret: "sekret",
      ssn: PN,
      acr_data: { autoStartToken: "auto-1", ssn: PN },
    }),
  );
  assert.equal(thrown.status, 400);
  assert.equal(thrown.code, "idura_start_failed");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\[idura\] headless\/authorize failed http=200 error= description=/);
  assert.match(lines[1], /^\[idura\] unexpected 200 shape fields=/);
  assert.match(lines[1], /headless_req_id/);
  assert.match(lines[1], /access_token/);
  assert.match(lines[1], /acr_data/);
  const logged = lines.join("\n");
  assert.equal(logged.includes(PN), false);
  assert.equal(logged.includes("super-secret-token"), false);
  assert.equal(logged.includes("eyJ.secret.jwt"), false);
  assert.equal(logged.includes("sekret"), false);
  assert.equal(logged.includes("not valid"), false);

  const client = capture(() => describeHeadlessStart(401, { error: "invalid_client", error_description: PN, access_token: "super-secret-token" }));
  assert.equal(client.thrown.status, 400);
  assert.equal(client.thrown.code, "idura_invalid_client");
  assert.equal(client.lines.length, 1);
  assert.match(client.lines[0], /^\[idura\] headless\/authorize failed http=401 error=invalid_client description=#$/);
  assert.equal(client.lines[0].includes(PN), false);
  assert.equal(client.lines[0].includes("super-secret-token"), false);
});

test("pollHeadless accepts the same headless_req_id and rejects an invalid one before calling Idura", async () => {
  let called = false;
  await assert.rejects(
    pollHeadless("not valid", {
      fetch: async () => {
        called = true;
        return { ok: false, status: 400, json: async () => ({}) };
      },
    }),
    (error) => error.status === 400 && error.code === "idura_session_missing",
  );
  assert.equal(called, false);

  await withEnv(ENV, async () => {
    const calls = [];
    const fetch = async (url, options = {}) => {
      calls.push({ href: String(url), body: String(options.body || "") });
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: "authorization_pending", acr_data: { qrData: "bankid.qr.1", hintCode: "userSign" } }),
      };
    };
    const polled = await pollHeadless(REAL_ID, { fetch });
    assert.equal(polled.status, "pending");
    assert.equal(polled.hintCode, "userSign");
    assert.equal(new URLSearchParams(calls[0].body).get("headless_req_id"), REAL_ID);
    assert.equal(calls[0].href, "https://velio.idura.broker/oauth2/token");
  });
});

test("logIduraFailure redacts digit runs, collapses whitespace, and never dumps secrets", () => {
  const lines = [];
  const log = (line) => lines.push(line);
  logIduraFailure(
    "headless/authorize",
    400,
    {
      error: "invalid_request",
      error_description: `person ${PN}\n\tfailed   badly 12345`,
      access_token: "super-secret-token",
      id_token: "eyJ.secret.jwt",
      client_secret: "sekret",
      ssn: PN,
    },
    log,
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0], "[idura] headless/authorize failed http=400 error=invalid_request description=person # failed badly 12345");
  assert.equal(lines[0].includes(PN), false);
  assert.equal(lines[0].includes("super-secret-token"), false);
  assert.equal(lines[0].includes("eyJ.secret.jwt"), false);
  assert.equal(lines[0].includes("sekret"), false);

  const long = "e".repeat(400);
  const desc = `d${"9".repeat(6)}${"f".repeat(400)}`;
  logIduraFailure("stage", 500, { error: long, error_description: desc }, log);
  const cleanedDesc = `d#${"f".repeat(298)}`;
  assert.equal(lines[1], `[idura] stage failed http=500 error=${"e".repeat(300)} description=${cleanedDesc}`);
  assert.equal(lines[1].includes("999999"), false);
});

test("logIduraShape logs field names and not values", () => {
  const lines = [];
  logIduraShape(
    {
      headless_req_id: REAL_ID,
      access_token: "do-not-log-this-value",
      acr_data: { ssn: PN, qrData: "bankid.qr" },
    },
    (line) => lines.push(line),
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0], "[idura] unexpected 200 shape fields=headless_req_id,access_token,acr_data");
  assert.equal(lines[0].includes(REAL_ID), false);
  assert.equal(lines[0].includes("do-not-log-this-value"), false);
  assert.equal(lines[0].includes(PN), false);
  assert.equal(lines[0].includes("bankid.qr"), false);
});

test("describeHeadlessPoll logs a failed token exchange without leaking the body", () => {
  const pending = capture(() => describeHeadlessPoll(400, { error: "authorization_pending", acr_data: { hintCode: "userSign", ssn: PN } }));
  assert.equal(pending.thrown, undefined);
  assert.equal(pending.lines.length, 0);

  const failed = capture(() =>
    describeHeadlessPoll(500, {
      error: "server_error",
      error_description: `upstream ${PN}`,
      id_token: "do-not-log-this-token",
      client_secret: "sekret",
    }),
  );
  assert.equal(failed.thrown.status, 502);
  assert.equal(failed.thrown.code, "idura_unavailable");
  assert.equal(failed.lines.length, 1);
  assert.equal(failed.lines[0], "[idura] oauth2/token (headless poll) failed http=500 error=server_error description=upstream #");
  assert.equal(failed.lines[0].includes(PN), false);
  assert.equal(failed.lines[0].includes("do-not-log-this-token"), false);
  assert.equal(failed.lines[0].includes("sekret"), false);

  const unknown = capture(() => describeHeadlessPoll(400, { error: "unknown_boom", access_token: "super-secret-token" }));
  assert.equal(unknown.thrown.status, 400);
  assert.equal(unknown.thrown.code, "idura_unknown_boom");
  assert.match(unknown.lines[0], /^\[idura\] oauth2\/token \(headless poll\) failed http=400 error=unknown_boom description=$/);
  assert.equal(unknown.lines[0].includes("super-secret-token"), false);
});
