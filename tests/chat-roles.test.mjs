import assert from "node:assert/strict";
import test from "node:test";
import { chatRoleForPeer, chatVisibleInMode } from "../src/lib/velio/chat-roles.ts";

// Julia (customer) and Velvet (helper) on the deleted job oC8YVfQj9aLD5sBId7sT: Velvet offered on Julia's job.
const offers = [{ ownerId: "velvet", jobOwnerId: "julia", status: "pending" }];

test("chat roles follow the offers", () => {
  assert.equal(chatRoleForPeer("velvet", "julia", { offers }), "customer");
  assert.equal(chatRoleForPeer("julia", "velvet", { offers }), "helper");
  assert.equal(chatRoleForPeer("someone", "julia", { offers }), "unknown");
  assert.equal(chatRoleForPeer("julia", "julia", { offers }), "unknown");
});

test("customer view hides helper-only chats and helper view hides customer-only chats", () => {
  assert.equal(chatVisibleInMode("customer", "business"), false);
  assert.equal(chatVisibleInMode("customer", "customer"), true);
  assert.equal(chatVisibleInMode("helper", "customer"), false);
  assert.equal(chatVisibleInMode("helper", "business"), true);
  assert.equal(chatVisibleInMode("both", "customer"), true);
  assert.equal(chatVisibleInMode("unknown", "business"), true);
});
