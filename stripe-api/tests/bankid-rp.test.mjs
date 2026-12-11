import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import {
  bankidAuth,
  bankidBaseUrl,
  bankidCaPem,
  bankidCancel,
  bankidCertReady,
  bankidCollect,
  bankidConfigured,
  bankidEnvironment,
  bankidPfxBuffer,
  bankidReadiness,
  bankidReturnUrl,
  bankidTlsOptions,
  bankIdQrPayload,
  bundledCaPem,
  clientOrderFields,
  describeCollect,
  nextOrderClock,
} from "../lib/bankid-rp.js";

const TOKEN = "67df3917-fa0d-44e5-b327-edcc928297f8";
const SECRET = "d28db9a7-4cde-429e-a983-359be676944c";
const ORDER = "131daac9-16c6-4618-beb0-365768f37288";
const PFX = Buffer.alloc(80, 7);
const PFX_B64 = PFX.toString("base64");
const PASSPHRASE = "test-passphrase-not-a-real-password";

const READY = {
  BANKID_ENV: "test",
  BANKID_CERT_P12_BASE64: PFX_B64,
  BANKID_CERT_PASSPHRASE: PASSPHRASE,
  BANKID_RETURN_URL: undefined,
  BANKID_CA_CERT_PEM: undefined,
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

function mockHttps(respond) {
  const calls = [];
  const https = {
    Agent: class Agent {
      constructor(options) {
        this.options = options;
        calls.push({ kind: "agent", options });
      }
      destroy() {
        calls.push({ kind: "destroy" });
      }
    },
    request(url, options, callback) {
      const call = { kind: "request", url: String(url), options, body: "" };
      calls.push(call);
      const handlers = {};
      const req = {
        write(chunk) {
          call.body += chunk;
        },
        end() {
          const result = respond(call) || {};
          if (result.timeout) {
            handlers.timeout?.();
            return;
          }
          if (result.error) {
            handlers.error?.(result.error);
            return;
          }
          const res = {
            statusCode: result.status ?? 200,
            on(event, cb) {
              if (event === "data" && result.body != null) cb(Buffer.from(result.body));
              if (event === "end") cb();
            },
          };
          callback(res);
        },
        on(event, cb) {
          handlers[event] = cb;
          return req;
        },
        destroy() {},
      };
      return req;
    },
  };
  return { https, calls };
}

function authOk(extra = {}) {
  return JSON.stringify({
    orderRef: ORDER,
    autoStartToken: "tok",
    qrStartToken: TOKEN,
    qrStartSecret: SECRET,
    ...extra,
  });
}

test("animated BankID QR matches the published HMAC samples", () => {
  assert.equal(
    bankIdQrPayload(TOKEN, SECRET, 0),
    "bankid.67df3917-fa0d-44e5-b327-edcc928297f8.0.dc69358e712458a66a7525beef148ae8526b1c71610eff2c16cdffb4cdac9bf8",
  );
  assert.equal(
    bankIdQrPayload(TOKEN, SECRET, 1),
    "bankid.67df3917-fa0d-44e5-b327-edcc928297f8.1.949d559bf23403952a94d103e67743126381eda00f0b3cbddbf7c96b1adcbce2",
  );
  assert.equal(
    bankIdQrPayload(TOKEN, SECRET, 5),
    "bankid.67df3917-fa0d-44e5-b327-edcc928297f8.5.56a7bb043d51f8c7aa6828689767b412179a727a6d4e9b7e1c15ded30061bd2f",
  );
  assert.equal(bankIdQrPayload(TOKEN, SECRET, 5.9).split(".")[2], "5");
});

test("bundled roots are the published BankID SSL CAs", () => {
  const prod = new X509Certificate(bundledCaPem("production"));
  const testCa = new X509Certificate(bundledCaPem("test"));
  assert.match(prod.subject, /CN=BankID SSL Root CA v1/);
  assert.match(testCa.subject, /CN=Test BankID SSL Root CA v1 Test/);
  assert.equal(prod.issuer, prod.subject);
  assert.equal(testCa.issuer, testCa.subject);
  assert.match(prod.subject, /Finansiell ID-Teknik BID AB/);
  assert.equal(bundledCaPem("unconfigured"), "");
});

test("a completed collect becomes claims and never a public personnummer field", () => {
  const described = describeCollect(200, {
    orderRef: ORDER,
    status: "complete",
    completionData: {
      user: { personalNumber: "199001011234", givenName: "Test", surname: "Testsson", name: "Test Testsson" },
      device: { ipAddress: "203.0.113.5" },
      signature: "c2ln",
      ocspResponse: "b2NzcA==",
      risk: "low",
    },
  });
  assert.equal(described.status, "complete");
  assert.equal(described.claims.ssn, "199001011234");
  assert.equal(described.claims.name, "Test Testsson");
  assert.equal(described.personalNumber, undefined);
  assert.equal(described.user, undefined);
  assert.equal(described.signature, undefined);
  assert.equal(described.ocspResponse, undefined);
  assert.equal(described.completionData, undefined);
});

test("pending, failed, expired and high-risk collects do not become a verified identity", () => {
  const pending = describeCollect(200, { orderRef: ORDER, status: "pending", hintCode: "outstandingTransaction" });
  assert.equal(pending.status, "pending");
  assert.equal(pending.message, "Starta BankID-appen.");
  assert.equal(pending.qrStartSecret, undefined);

  const failed = describeCollect(200, { orderRef: ORDER, status: "failed", hintCode: "userCancel" });
  assert.equal(failed.status, "failed");
  assert.equal(failed.message, "Åtgärden avbröts.");

  assert.equal(describeCollect(200, { orderRef: ORDER, status: "failed", hintCode: "expiredTransaction" }).status, "expired");
  assert.equal(describeCollect(400, { errorCode: "invalidParameters", details: "No such order" }).status, "expired");

  const moderate = describeCollect(200, {
    status: "complete",
    completionData: { risk: "moderate", user: { personalNumber: "199001011234", name: "Test" } },
  });
  assert.equal(moderate.status, "complete");

  assert.throws(
    () => describeCollect(200, { status: "complete", completionData: { risk: "high", user: { personalNumber: "199001011234", name: "Test" } } }),
    { code: "bankid_high_risk" },
  );
  assert.throws(() => describeCollect(200, { status: "complete", completionData: { risk: "low", user: { name: "Test" } } }), /personnummer/);
  assert.throws(() => describeCollect(500, { errorCode: "internalError", details: "boom" }), { code: "bankid_internalError" });
  assert.throws(() => describeCollect(401, { errorCode: "unauthorized" }), { code: "bankid_unauthorized" });
});

test("a collect without new QR tokens keeps the clock; a replaced order resets it", () => {
  const first = nextOrderClock(
    { qrStartToken: "a", qrStartSecret: "s", orderStartedAt: 1_000 },
    { status: "pending", qrStartToken: "a", qrStartSecret: "s", autoStartToken: "tok" },
    5_000,
  );
  assert.equal(first.orderStartedAt, 1_000);
  const polled = nextOrderClock(first, { status: "pending", hintCode: "userSign", message: "Skriv in din säkerhetskod i BankID-appen." }, 8_000);
  assert.equal(polled.orderStartedAt, 1_000);
  assert.equal(polled.qrStartToken, "a");
  assert.equal(polled.qrStartSecret, "s");
  assert.equal(polled.hintCode, "userSign");
  const replaced = nextOrderClock(polled, { status: "pending", qrStartToken: "b", qrStartSecret: "s2", autoStartToken: "tok2" }, 9_000);
  assert.equal(replaced.orderStartedAt, 9_000);
  assert.equal(replaced.autoStartToken, "tok2");
});

test("the browser payload has a launch link and QR, and no personnummer", async () => {
  const fields = await clientOrderFields(
    { autoStartToken: "tok", qrStartToken: TOKEN, qrStartSecret: SECRET, orderStartedAt: 0, hint: "Starta BankID-appen." },
    5_000,
  );
  assert.equal(fields.autoStartUrl, "https://app.bankid.com/?autostarttoken=tok&redirect=null");
  assert.equal(fields.qrData.split(".")[2], "5");
  assert.match(fields.qrData, /^bankid\./);
  assert.match(fields.qrImage, /^data:image\/png;base64,/);
  assert.equal(fields.personalNumber, undefined);
  assert.equal(fields.ssn, undefined);
});

describe("BankID RP config and HTTP", { concurrency: 1 }, () => {
  test("env is explicit, the return URL is only https, and unset env stays off", async () => {
    await withEnv({ BANKID_ENV: undefined, BANKID_CERT_P12_BASE64: PFX_B64, BANKID_CERT_PASSPHRASE: PASSPHRASE, BANKID_RETURN_URL: undefined, BANKID_CA_CERT_PEM: undefined }, () => {
      assert.equal(bankidEnvironment("test"), "test");
      assert.equal(bankidEnvironment("Production"), "production");
      assert.equal(bankidEnvironment(""), "unconfigured");
      assert.equal(bankidEnvironment("oidc"), "unconfigured");
      assert.equal(bankidBaseUrl("production"), "https://appapi2.bankid.com/rp/v6.0");
      assert.equal(bankidBaseUrl("test"), "https://appapi2.test.bankid.com/rp/v6.0");
      assert.equal(bankidBaseUrl("unconfigured"), "");
      assert.equal(bankidReturnUrl("https://velio.nu/?bankid=klar"), "https://velio.nu/?bankid=klar");
      assert.equal(bankidReturnUrl("http://velio.nu/callback"), "");
      assert.equal(bankidReturnUrl(`https://velio.nu/${"a".repeat(600)}`), "");
      assert.equal(bankidEnvironment(), "unconfigured");
      assert.equal(bankidConfigured(), false);
      assert.equal(bankidReadiness().missing, "bankid");
      assert.deepEqual(bankidPfxBuffer(), PFX);
    });
  });

  test("a set env without a passphrase stays off, and a short p12 does not count", async () => {
    await withEnv({ ...READY, BANKID_ENV: "production", BANKID_CERT_PASSPHRASE: undefined }, () => {
      assert.equal(bankidCertReady(), false);
      assert.equal(bankidReadiness().missing, "bankid_cert");
      assert.equal(bankidBaseUrl(), "https://appapi2.bankid.com/rp/v6.0");
    });
    await withEnv({ ...READY, BANKID_CERT_P12_BASE64: Buffer.from("tiny").toString("base64") }, () => {
      assert.equal(bankidPfxBuffer(), null);
      assert.equal(bankidConfigured(), false);
    });
    await withEnv({ ...READY, BANKID_CERT_P12_BASE64: PFX_B64.replace(/(.{16})/g, "$1\n") }, () => {
      assert.deepEqual(bankidPfxBuffer(), PFX);
      assert.equal(bankidConfigured(), true);
    });
  });

  test("TLS options use the p12 buffer, the passphrase, and the bundled or overridden CA", async () => {
    await withEnv(READY, () => {
      const tls = bankidTlsOptions();
      assert.deepEqual(tls.pfx, PFX);
      assert.equal(tls.passphrase, PASSPHRASE);
      assert.equal(tls.ca, bundledCaPem("test"));
      assert.equal(tls.minVersion, "TLSv1.2");
      assert.equal(tls.rejectUnauthorized, true);
      assert.match(new X509Certificate(bankidCaPem()).subject, /Test BankID SSL Root CA/);
    });
    await withEnv({ ...READY, BANKID_ENV: "production" }, () => {
      assert.match(new X509Certificate(bankidCaPem()).subject, /CN=BankID SSL Root CA v1\b/);
    });
    const override = bundledCaPem("production").replace(/\n/g, "\\n");
    await withEnv({ ...READY, BANKID_CA_CERT_PEM: override }, () => {
      assert.equal(bankidCaPem(), bundledCaPem("production"));
    });
    await withEnv({ ...READY, BANKID_CA_CERT_PEM: "not-a-certificate" }, () => {
      assert.throws(() => bankidCaPem(), { code: "bankid_ca_invalid" });
    });
  });

  test("auth posts to /auth with mTLS and returnRisk, and does not send a personnummer", async () => {
    await withEnv({ ...READY, BANKID_RETURN_URL: "https://velio.nu/?bankid=klar" }, async () => {
      const { https, calls } = mockHttps(() => ({ status: 200, body: authOk() }));
      const started = await bankidAuth({ endUserIp: "203.0.113.5", userAgent: "Mozilla/5.0" }, { https });
      assert.equal(started.orderRef, ORDER);
      assert.equal(started.qrStartSecret, SECRET);
      const agent = calls.find((call) => call.kind === "agent");
      assert.deepEqual(agent.options.pfx, Buffer.from(PFX_B64, "base64"));
      assert.equal(agent.options.passphrase, PASSPHRASE);
      assert.equal(agent.options.ca, bundledCaPem("test"));
      const request = calls.find((call) => call.kind === "request");
      assert.equal(request.url, "https://appapi2.test.bankid.com/rp/v6.0/auth");
      assert.equal(request.options.method, "POST");
      assert.equal(request.options.headers["Content-Type"], "application/json");
      assert.equal(request.options.headers["Content-Type"].includes("charset"), false);
      const body = JSON.parse(request.body);
      assert.equal(body.endUserIp, "203.0.113.5");
      assert.equal(body.returnUrl, "https://velio.nu/?bankid=klar");
      assert.equal(body.returnRisk, true);
      assert.equal(body.web.userAgent, "Mozilla/5.0");
      assert.equal(body.userAgent, undefined);
      assert.equal(body.personalNumber, undefined);
      assert.equal(body.requirement, undefined);
      assert.equal(request.body.includes(PASSPHRASE), false);
      assert.equal(request.body.includes(PFX_B64), false);
    });
  });

  test("auth without config never opens a socket", async () => {
    await withEnv({ BANKID_ENV: undefined, BANKID_CERT_P12_BASE64: undefined, BANKID_CERT_PASSPHRASE: undefined, BANKID_CA_CERT_PEM: undefined, BANKID_RETURN_URL: undefined }, async () => {
      const { https, calls } = mockHttps(() => ({ status: 200, body: authOk() }));
      await assert.rejects(() => bankidAuth({ endUserIp: "203.0.113.5" }, { https }), { code: "bankid_not_configured" });
      assert.equal(calls.length, 0);
    });
  });

  test("collect covers pending, complete, failed and high risk", async () => {
    await withEnv(READY, async () => {
      const pending = mockHttps(() => ({ status: 200, body: JSON.stringify({ orderRef: ORDER, status: "pending", hintCode: "userSign" }) }));
      const pendingResponse = await bankidCollect(ORDER, { https: pending.https });
      assert.equal(pending.calls.find((call) => call.kind === "request").url, "https://appapi2.test.bankid.com/rp/v6.0/collect");
      assert.deepEqual(JSON.parse(pending.calls.find((call) => call.kind === "request").body), { orderRef: ORDER });
      assert.equal(describeCollect(pendingResponse.status, pendingResponse.data).status, "pending");
      assert.equal(describeCollect(pendingResponse.status, pendingResponse.data).hintCode, "userSign");

      const complete = mockHttps(() => ({
        status: 200,
        body: JSON.stringify({
          orderRef: ORDER,
          status: "complete",
          completionData: {
            user: { personalNumber: "200001011234", name: "Alex Johnson", givenName: "Alex", surname: "Johnson" },
            device: { ipAddress: "192.168.1.1", uhi: "abc" },
            signature: "c2lnbmF0dXJl",
            ocspResponse: "b2NzcA==",
            risk: "low",
          },
        }),
      }));
      const completeResponse = await bankidCollect(ORDER, { https: complete.https });
      const described = describeCollect(completeResponse.status, completeResponse.data);
      assert.equal(described.claims.ssn, "200001011234");
      assert.equal(described.claims.given_name, "Alex");
      assert.equal(JSON.stringify(described).includes("c2lnbmF0dXJl"), false);

      const failed = mockHttps(() => ({ status: 200, body: JSON.stringify({ orderRef: ORDER, status: "failed", hintCode: "userCancel" }) }));
      const failedResponse = await bankidCollect(ORDER, { https: failed.https });
      assert.equal(describeCollect(failedResponse.status, failedResponse.data).status, "failed");

      const high = mockHttps(() => ({
        status: 200,
        body: JSON.stringify({
          orderRef: ORDER,
          status: "complete",
          completionData: { risk: "high", user: { personalNumber: "200001011234", name: "Alex Johnson" }, signature: "c2ln" },
        }),
      }));
      const highResponse = await bankidCollect(ORDER, { https: high.https });
      assert.throws(() => describeCollect(highResponse.status, highResponse.data), { code: "bankid_high_risk" });
    });
  });

  test("cancel posts orderRef to /cancel and ignores an empty body", async () => {
    await withEnv({ ...READY, BANKID_ENV: "production" }, async () => {
      const { https, calls } = mockHttps(() => ({ status: 200, body: "" }));
      const cancelled = await bankidCancel(ORDER, { https });
      assert.equal(cancelled.status, 200);
      assert.deepEqual(cancelled.data, {});
      const request = calls.find((call) => call.kind === "request");
      assert.equal(request.url, "https://appapi2.bankid.com/rp/v6.0/cancel");
      assert.deepEqual(JSON.parse(request.body), { orderRef: ORDER });
      assert.equal(calls.find((call) => call.kind === "agent").options.ca, bundledCaPem("production"));
    });
  });

  test("BankID errors, timeouts and bad payloads stay free of certificate material", async () => {
    await withEnv(READY, async () => {
      const busy = mockHttps(() => ({ status: 400, body: JSON.stringify({ errorCode: "alreadyInProgress", details: "Order already in progress" }) }));
      await assert.rejects(() => bankidAuth({ endUserIp: "203.0.113.5" }, { https: busy.https }), (error) => {
        assert.equal(error.code, "bankid_alreadyInProgress");
        assert.equal(error.status, 400);
        assert.equal(String(error.message).includes(PASSPHRASE), false);
        assert.equal(String(error.message).includes(PFX_B64), false);
        return true;
      });

      const down = mockHttps(() => ({ status: 503, body: JSON.stringify({ errorCode: "maintenance", details: "down" }) }));
      await assert.rejects(() => bankidCollect(ORDER, { https: down.https }).then((response) => describeCollect(response.status, response.data)), {
        code: "bankid_maintenance",
      });

      const garbled = mockHttps(() => ({ status: 200, body: "not-json" }));
      await assert.rejects(() => bankidCollect(ORDER, { https: garbled.https }), { code: "bankid_bad_response" });

      const offline = mockHttps(() => ({ error: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }) }));
      await assert.rejects(() => bankidAuth({ endUserIp: "203.0.113.5" }, { https: offline.https }), (error) => {
        assert.equal(error.code, "bankid_network");
        assert.equal(String(error.message).includes(PASSPHRASE), false);
        return true;
      });

      const slow = mockHttps(() => ({ timeout: true }));
      await assert.rejects(() => bankidCancel(ORDER, { https: slow.https }), { code: "bankid_timeout" });

      await assert.rejects(() => bankidCollect("", { https: slow.https }), { code: "bankid_order_missing" });
    });
  });
});
