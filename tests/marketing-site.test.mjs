import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { notifyMailto, storeIsLive } from "../src/lib/velio/app-store.ts";
import { SUPPORT_EMAIL } from "../src/lib/velio/legal-entity.ts";

test("the store link counts as live only when it is a real https link", () => {
  assert.equal(storeIsLive(""), false);
  assert.equal(storeIsLive("   "), false);
  assert.equal(storeIsLive("http://apps.apple.com/se/app/velio/id1"), false);
  assert.equal(storeIsLive("kommer snart"), false);
  assert.equal(storeIsLive("https://apps.apple.com/se/app/velio/id1"), true);
});

test("until the app is released the config constant is empty, so no made-up App Store link ships", () => {
  const src = readFileSync(new URL("../src/lib/velio/app-store.ts", import.meta.url), "utf8");
  assert.match(src, /const APP_STORE_URL_CONFIG = "";/);
  assert.equal(SUPPORT_EMAIL, "contact@velio.nu");
  assert.match(notifyMailto(SUPPORT_EMAIL) ?? "", /^mailto:contact@velio\.nu\?subject=/);
  assert.equal(notifyMailto(""), null);
});

test("the iOS app still opens the app UI at /: the boot script and the gate honour data-velio=app", () => {
  const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  // prepare-www sets data-velio="app" before this script runs; the script must keep it.
  assert.match(page, /app=d\.getAttribute\("data-velio"\)==="app"/);
  assert.match(page, /<AppGate>/);
  const gate = readFileSync(new URL("../src/components/public/app-gate.tsx", import.meta.url), "utf8");
  assert.match(gate, /root\.dataset\.velio === "app"/);
  assert.match(gate, /if \(app\) return <VelioApp \/>/);
});

test("the web version of the app lives at /app/ and the marketing pages exist", () => {
  for (const dir of ["app/app", "app/fa-hjalp", "app/tjana-pengar", "app/ladda-ner"]) {
    assert.ok(readFileSync(new URL("../" + dir + "/page.tsx", import.meta.url), "utf8").length > 100, dir);
  }
  const entry = readFileSync(new URL("../app/app/page.tsx", import.meta.url), "utf8");
  assert.match(entry, /setAttribute\("data-velio","app"\)/);
  assert.match(entry, /<AppEntry \/>/);
});
