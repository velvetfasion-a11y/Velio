import test from "node:test";
import assert from "node:assert/strict";
import { cronAuthorized } from "../lib/cron-auth.js";

test("the payout cron refuses a missing or wrong secret", () => {
  assert.equal(cronAuthorized("Bearer right", ""), false);
  assert.equal(cronAuthorized("Bearer wrong", "right"), false);
  assert.equal(cronAuthorized("Bearer right", "right"), true);
});
