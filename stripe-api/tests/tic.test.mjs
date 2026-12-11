import test from "node:test";
import assert from "node:assert/strict";
import {
  bankIdQrPayload,
  clientOrderFields,
  describePoll,
  nextOrderClock,
  ticBaseUrl,
  ticEnvironment,
  ticReturnUrl,
  ticStart,
} from "../lib/tic.js";
import { cronAuthorized } from "../lib/cron-auth.js";

const TOKEN = "67df3917-fa0d-44e5-b327-edcc928297f8";
const SECRET = "d28db9a7-4cde-429e-a983-359be676944c";

test("animated BankID QR matches TIC's HMAC format", () => {
  assert.equal(
    bankIdQrPayload(TOKEN, SECRET, 5),
    "bankid.67df3917-fa0d-44e5-b327-edcc928297f8.5.56a7bb043d51f8c7aa6828689767b412179a727a6d4e9b7e1c15ded30061bd2f",
  );
  assert.equal(bankIdQrPayload(TOKEN, SECRET, 5.9).split(".")[2], "5");
});

test("TIC env is explicit, and the return URL is only https", () => {
  assert.equal(ticEnvironment("test"), "test");
  assert.equal(ticEnvironment("Production"), "production");
  assert.equal(ticEnvironment(""), "unconfigured");
  assert.equal(ticEnvironment("oidc"), "unconfigured");
  assert.equal(ticBaseUrl("https://id.tic.io/api/v1/"), "https://id.tic.io/api/v1");
  assert.equal(ticReturnUrl("https://velio.nu/?bankid=klar"), "https://velio.nu/?bankid=klar");
  assert.equal(ticReturnUrl("http://velio.nu/callback"), "");
});

test("a completed TIC poll becomes claims and never a public personnummer field", () => {
  const described = describePoll(200, {
    status: "complete",
    risk: "low",
    user: { personalNumber: "199001011234", givenName: "Test", surname: "Testsson", name: "Test Testsson" },
  });
  assert.equal(described.status, "complete");
  assert.equal(described.claims.ssn, "199001011234");
  assert.equal(described.personalNumber, undefined);
  assert.equal(described.user, undefined);
});

test("TIC failures and a high-risk completion do not become a verified identity", () => {
  const failed = describePoll(410, { status: "failed", hintCode: "userCancel", message: "Åtgärden avbruten" });
  assert.equal(failed.status, "failed");
  assert.equal(failed.message, "Åtgärden avbruten");
  assert.equal(describePoll(404, {}).status, "expired");
  assert.throws(() => describePoll(200, { status: "complete", risk: "high", user: { personalNumber: "199001011234", name: "Test" } }), {
    code: "bankid_high_risk",
  });
  assert.throws(() => describePoll(200, { status: "complete", risk: "low", user: { name: "Test" } }), /personnummer/);
});

test("a replaced BankID order resets the QR clock; the same order keeps it", () => {
  const first = nextOrderClock({ qrStartToken: "a", qrStartSecret: "s", orderStartedAt: 1_000 }, { status: "pending", qrStartToken: "a", qrStartSecret: "s", autoStartToken: "tok" }, 5_000);
  assert.equal(first.orderStartedAt, 1_000);
  const replaced = nextOrderClock(first, { status: "pending", qrStartToken: "b", qrStartSecret: "s2", autoStartToken: "tok2" }, 9_000);
  assert.equal(replaced.orderStartedAt, 9_000);
  assert.equal(replaced.autoStartToken, "tok2");
});

test("the browser payload has a launch link and QR, and no personnummer", async () => {
  const fields = await clientOrderFields(
    { autoStartToken: "tok", qrStartToken: TOKEN, qrStartSecret: SECRET, orderStartedAt: 0, hint: "Starta BankID-appen." },
    5_000,
  );
  assert.equal(fields.autoStartUrl, "https://app.bankid.com/?autostarttoken=tok&redirect=null");
  assert.match(fields.qrData, /^bankid\./);
  assert.match(fields.qrImage, /^data:image\/png;base64,/);
  assert.equal(fields.personalNumber, undefined);
  assert.equal(fields.ssn, undefined);
});

test("start sends the API key only as a header and does not send a personnummer", async () => {
  const previous = process.env.TIC_API_KEY;
  const previousReturn = process.env.TIC_RETURN_URL;
  process.env.TIC_API_KEY = "tic_test_key";
  process.env.TIC_RETURN_URL = "https://velio.nu/?bankid=klar";
  const calls = [];
  try {
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ sessionId: "11111111-1111-1111-1111-111111111111", autoStartToken: "tok", qrStartToken: "q", qrStartSecret: "s" }),
      };
    };
    const started = await ticStart({ endUserIp: "203.0.113.5", userAgent: "Mozilla/5.0" }, { fetch: fetchImpl });
    assert.equal(started.sessionId, "11111111-1111-1111-1111-111111111111");
    assert.equal(calls[0].init.headers["X-Api-Key"], "tic_test_key");
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.endUserIp, "203.0.113.5");
    assert.equal(body.userAgent, "Mozilla/5.0");
    assert.equal(body.returnUrl, "https://velio.nu/?bankid=klar");
    assert.equal(body.personalNumber, undefined);
    assert.match(calls[0].url, /\/auth\/bankid\/start$/);
  } finally {
    if (previous === undefined) delete process.env.TIC_API_KEY;
    else process.env.TIC_API_KEY = previous;
    if (previousReturn === undefined) delete process.env.TIC_RETURN_URL;
    else process.env.TIC_RETURN_URL = previousReturn;
  }
});

test("the payout cron refuses a missing or wrong secret", () => {
  assert.equal(cronAuthorized("Bearer right", ""), false);
  assert.equal(cronAuthorized("Bearer wrong", "right"), false);
  assert.equal(cronAuthorized("Bearer right", "right"), true);
});
