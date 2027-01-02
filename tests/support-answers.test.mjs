import assert from "node:assert/strict";
import test from "node:test";
import {
  SUPPORT_CHIPS,
  clockLabel,
  contextTag,
  jobPaymentState,
  ownJobs,
  supportAnswer,
  unreadSupportReplies,
  withdrawableAt,
  withContext,
} from "../src/lib/velio/support-answers.ts";

const NOW = new Date(2026, 11, 31, 14, 30).getTime();
const MIN = 60000;
const helper = "helper-1";

const wallet = (extra = {}) => ({ available: 0, pending: 0, credited: 0, locked: 0, lockedUntil: null, accountState: "connected", ...extra });
const ctx = (extra = {}) => ({ accountId: helper, isHelper: true, jobs: [], wallet: wallet(), idVerified: true, now: NOW, ...extra });
const job = (id, extra = {}) => ({ id, title: "Städning", ownerId: "cust", workerId: helper, status: "completed", updatedAt: NOW - 60 * MIN, ...extra });

test("the five quick chips are there, in Swedish", () => {
  assert.deepEqual(SUPPORT_CHIPS.map((c) => c.label), ["Varför kom ingen betalning?", "När kan jag ta ut pengar?", "Problem med ett jobb", "Konto & BankID", "Annat"]);
  assert.equal(supportAnswer("other", ctx()), null, "Annat goes straight to the chat");
});

test("helper: customer has not paid yet", () => {
  const answer = supportAnswer("missing_payment", ctx({ jobs: [job("j1", { paymentStatus: "requires_payment" })] }));
  assert.equal(answer.title, "Ingen betalning än");
  assert.equal(answer.tone, "wait");
  assert.match(answer.lines[0], /Kunden har inte betalat än/);
  assert.equal(answer.jobs[0].id, "j1");
});

test("helper: paid 12 min ago, withdrawable 30 min after payment", () => {
  const paidAt = NOW - 12 * MIN;
  const answer = supportAnswer("missing_payment", ctx({ jobs: [job("j1", { paymentStatus: "succeeded", payoutStatus: "scheduled", paidAt })] }));
  assert.equal(answer.tone, "wait");
  assert.equal(withdrawableAt({ id: "j1", paidAt }), paidAt + 30 * MIN);
  assert.match(answer.lines[0], /Betald\. Kan tas ut kl 14:48 \(om 18 min\)/);
  assert.equal(answer.jobs[0].status, "Kan tas ut kl 14:48");
});

test("helper: paid and released, money is on the VELIO account", () => {
  const answer = supportAnswer("missing_payment", ctx({ jobs: [job("j1", { paymentStatus: "succeeded", payoutStatus: "paid", paidAt: NOW - 120 * MIN })], wallet: wallet({ available: 450 }) }));
  assert.equal(answer.title, "Betalningen har kommit");
  assert.equal(answer.tone, "ok");
  assert.ok(answer.lines.some((line) => line.includes("450 kr kan tas ut nu")));
});

test("helper: refunded and paused payouts are flagged", () => {
  assert.equal(jobPaymentState(job("j", { paymentStatus: "refunded" }), "helper", NOW).tone, "warn");
  assert.equal(jobPaymentState(job("j", { paymentStatus: "succeeded", payoutStatus: "on_hold" }), "helper", NOW).status, "Pausad");
});

test("helper: latest job decides, older jobs are listed after it", () => {
  const jobs = [
    job("old", { paymentStatus: "succeeded", payoutStatus: "paid", paidAt: NOW - 3 * 86400000 }),
    job("new", { paymentStatus: "requires_payment", updatedAt: NOW - 10 * MIN }),
    { id: "someone-else", ownerId: "a", workerId: "b", paymentStatus: "succeeded" },
  ];
  const answer = supportAnswer("missing_payment", ctx({ jobs }));
  assert.equal(answer.title, "Ingen betalning än");
  assert.deepEqual(answer.jobs.map((j) => j.id), ["new", "old"]);
  assert.deepEqual(ownJobs({ accountId: helper, jobs }).map((x) => x.role), ["helper", "helper"]);
});

test("customer: paid job shows the payment went through", () => {
  const answer = supportAnswer("missing_payment", ctx({ accountId: "cust", isHelper: false, jobs: [job("j1", { paymentStatus: "succeeded", paidAt: NOW - MIN })] }));
  assert.equal(answer.title, "Betalningen har kommit");
  assert.equal(answer.jobs[0].role, "customer");
});

test("when can I withdraw: available, locked, waiting for payment", () => {
  const ready = supportAnswer("withdraw_when", ctx({ wallet: wallet({ available: 300 }) }));
  assert.equal(ready.title, "300 kr att ta ut nu");
  assert.ok(ready.lines[0].includes("30 min efter att kunden betalat"));
  assert.ok(ready.lines[0].includes("Betalningen är godkännandet"));

  const locked = supportAnswer("withdraw_when", ctx({ wallet: wallet({ locked: 450, lockedUntil: NOW + 18 * MIN }) }));
  assert.equal(locked.tone, "wait");
  assert.equal(locked.title, "Kan tas ut kl 14:48");

  const unpaid = supportAnswer("withdraw_when", ctx({ jobs: [job("j1", { paymentStatus: "requires_payment" })] }));
  assert.equal(unpaid.title, "Väntar på kundens betalning");

  const noAccount = supportAnswer("withdraw_when", ctx({ wallet: wallet({ available: 300, accountState: "none" }) }));
  assert.equal(noAccount.payoutSetup, true);
});

test("customer asking about withdrawals gets the helper rule", () => {
  const answer = supportAnswer("withdraw_when", ctx({ accountId: "cust", isHelper: false }));
  assert.equal(answer.title, "Gäller hjälpare");
});

test("job problem lists own jobs to attach; account shows BankID status", () => {
  const problem = supportAnswer("job_problem", ctx({ jobs: [job("j1"), job("j2", { ownerId: helper, workerId: "other" })] }));
  assert.equal(problem.jobs.length, 2);
  assert.equal(supportAnswer("account", ctx()).title, "ID verifierat");
  assert.equal(supportAnswer("account", ctx({ idVerified: false, idStatus: "pending" })).title, "ID granskas");
});

test("attached job id goes in front of the message for the admin", () => {
  assert.equal(withContext("Varför kom ingen betalning?", { jobId: "job_1" }), "📎 Jobb: job_1\nVarför kom ingen betalning?");
  assert.equal(withContext("Hej", { paymentId: "pi_1" }), "📎 Betalning: pi_1\nHej");
  assert.equal(withContext("Hej", null), "Hej");
  assert.equal(contextTag({ jobId: "job_1" }), "Jobb: job_1");
});

test("unread counts only admin replies after the last read", () => {
  const messages = [
    { senderRole: "customer", createdAtMs: 10 },
    { senderRole: "admin", createdAtMs: 20 },
    { senderRole: "admin", createdAtMs: 40 },
  ];
  assert.equal(unreadSupportReplies(messages, 0), 2);
  assert.equal(unreadSupportReplies(messages, 30), 1);
  assert.equal(unreadSupportReplies(messages, 50), 0);
});

test("clock label shows the day when it is not today", () => {
  assert.equal(clockLabel(NOW + 5 * MIN, NOW), "kl 14:35");
  assert.match(clockLabel(NOW + 2 * 86400000, NOW), /jan/);
});

import { activeSupportRole as activeRole } from "../src/lib/velio/support-answers.ts";

test("a helper whose only jobs are ones they posted still gets the helper answer", () => {
  const jobs = [
    { id: "own1", title: "Någon handlar mat, apoteksvaror", ownerId: helper, status: "open", updatedAt: NOW },
    { id: "own2", title: "Plantering av träd", ownerId: helper, status: "open", updatedAt: NOW - MIN },
  ];
  for (const role of [undefined, "helper"]) {
    const answer = supportAnswer("missing_payment", ctx({ jobs, ...(role ? { role } : {}) }));
    assert.equal(answer.title, "Ingen betalning än");
    assert.match(answer.lines.join(" "), /Kunden har inte betalat än/);
    assert.doesNotMatch(answer.lines.join(" "), /Du har inte betalat/);
    assert.deepEqual(answer.jobs, []);
  }
});

test("each role gets its own payment wording", () => {
  const jobs = [
    { id: "mine", title: "Städning", ownerId: "me", status: "assigned", paymentStatus: "requires_payment", updatedAt: NOW },
    { id: "work", title: "Trädgård", ownerId: "other", workerId: "me", status: "assigned", paymentStatus: "requires_payment", updatedAt: NOW - MIN },
  ];
  const asHelper = supportAnswer("missing_payment", ctx({ accountId: "me", jobs, role: "helper" }));
  assert.match(asHelper.lines[0], /Kunden har inte betalat än/);
  assert.deepEqual(asHelper.jobs.map((j) => j.id), ["work"]);

  const asCustomer = supportAnswer("missing_payment", ctx({ accountId: "me", jobs, role: "customer" }));
  assert.equal(asCustomer.lines[0], "Du har inte betalat det här jobbet än.");
  assert.deepEqual(asCustomer.jobs.map((j) => j.id), ["mine"]);
  assert.deepEqual(supportAnswer("job_problem", ctx({ accountId: "me", jobs, role: "customer" })).jobs.map((j) => j.id), ["mine"]);

  const pureCustomer = supportAnswer("missing_payment", ctx({ accountId: "me", isHelper: false, jobs: [jobs[0]] }));
  assert.equal(pureCustomer.lines[0], "Du har inte betalat det här jobbet än.");

  assert.equal(activeRole({ accountMode: "business", isHelperAccount: true }), "helper");
  assert.equal(activeRole({ accountMode: "customer", entry: "wallet", isHelperAccount: false }), "helper");
  assert.equal(activeRole({ accountMode: "customer", isHelperAccount: true }), "helper");
  assert.equal(activeRole({ accountMode: "customer", entry: "profile", isHelperAccount: false }), "customer");
});
