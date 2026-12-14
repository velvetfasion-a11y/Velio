import test from "node:test";
import assert from "node:assert/strict";
import { clientError, isStripeError } from "../lib/api-errors.js";

const silence = () => {
  const original = console.error;
  console.error = () => {};
  return () => { console.error = original; };
};

test("a raw Stripe activation error becomes a Swedish message", () => {
  const restore = silence();
  const error = Object.assign(new Error("Your account must be activated in order to create accounts. You can activate your accounts at https://dashboard.stripe.com/account/onboarding."), { stripe: true, status: 400 });
  const out = clientError(error, "fallback", { where: "t" });
  restore();
  assert.equal(isStripeError(error), true);
  assert.equal(out.status, 503);
  assert.match(out.message, /Utbetalningar är inte tillgängliga/);
  assert.doesNotMatch(out.message, /stripe|dashboard|activated/i);
});

test("SDK errors are replaced too", () => {
  const restore = silence();
  const error = Object.assign(new Error("No such customer: cus_123"), { type: "StripeInvalidRequestError", code: "resource_missing", statusCode: 404 });
  const out = clientError(error, "fallback", { where: "t" });
  restore();
  assert.equal(out.status, 404);
  assert.doesNotMatch(out.message, /cus_123/);
});

test("our own Swedish errors pass through", () => {
  const error = Object.assign(new Error("Du måste logga in"), { status: 401 });
  assert.deepEqual(clientError(error, "fallback"), { status: 401, message: "Du måste logga in" });
});

test("unexpected server errors use the fallback", () => {
  const restore = silence();
  const out = clientError(new Error("ECONNRESET internal detail"), "Något gick fel", { where: "t" });
  restore();
  assert.deepEqual(out, { status: 500, message: "Något gick fel" });
});
