#!/usr/bin/env node
// App Store Connect API helper for the VELIO TestFlight workflow.
// Usage: node scripts/asc.mjs <preflight|wait|testers>
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (path to the .p8), BUNDLE_ID,
//      MARKETING_VERSION, BUILD_NUMBER, TESTER_EMAIL, BETA_GROUP (optional)
import { createSign } from "node:crypto";
import { readFileSync, appendFileSync } from "node:fs";

const env = (k, required = true) => {
  const v = (process.env[k] || "").trim();
  if (!v && required) fail("Missing " + k);
  return v;
};
function fail(msg) { console.error("::error::" + msg); process.exit(1); }
const b64url = (b) => Buffer.from(b).toString("base64url");

function token() {
  const header = { alg: "ES256", kid: env("ASC_KEY_ID"), typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: env("ASC_ISSUER_ID"), iat: now, exp: now + 15 * 60, aud: "appstoreconnect-v1" };
  const input = b64url(JSON.stringify(header)) + "." + b64url(JSON.stringify(payload));
  const sig = createSign("SHA256").update(input).sign({ key: readFileSync(env("ASC_KEY_PATH"), "utf8"), dsaEncoding: "ieee-p1363" });
  return input + "." + b64url(sig);
}

async function api(method, path, body) {
  const res = await fetch("https://api.appstoreconnect.apple.com" + path, {
    method,
    headers: { Authorization: "Bearer " + token(), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { errors: [{ status: res.status, code: "PARSE", detail: text.slice(0, 200) }] }; }
  return { status: res.status, ok: res.ok, json };
}
const errText = (r) => (r.json.errors || []).map((e) => e.status + " " + e.code + ": " + e.detail).join("; ") || "HTTP " + r.status;
const output = (k, v) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, k + "=" + v + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findApp(bundleId) {
  const r = await api("GET", "/v1/apps?filter[bundleId]=" + encodeURIComponent(bundleId) + "&limit=5");
  if (r.status === 401 || r.status === 403) fail("App Store Connect rejected the API key (" + errText(r) + "). Check ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 and the key's role.");
  if (!r.ok) fail("Could not list apps: " + errText(r));
  return (r.json.data || []).find((a) => a.attributes.bundleId === bundleId);
}

async function preflight() {
  const bundleId = env("BUNDLE_ID");
  const ids = await api("GET", "/v1/bundleIds?filter[identifier]=" + encodeURIComponent(bundleId) + "&limit=20");
  if (!ids.ok) fail("Could not read bundle IDs: " + errText(ids));
  if (!(ids.json.data || []).some((b) => b.attributes.identifier === bundleId)) {
    const c = await api("POST", "/v1/bundleIds", { data: { type: "bundleIds", attributes: { identifier: bundleId, name: "VELIO", platform: "IOS" } } });
    if (!c.ok) fail("Could not register bundle ID " + bundleId + ": " + errText(c));
    console.log("Registered bundle ID " + bundleId);
  } else console.log("Bundle ID " + bundleId + " is registered");
  const app = await findApp(bundleId);
  if (!app) fail("No App Store Connect app record uses " + bundleId + ". Create it once: App Store Connect > Apps > + > New App (iOS, name VELIO, bundle ID " + bundleId + "), then re-run.");
  console.log("App record: " + app.attributes.name + " (" + app.id + ")");
  output("app_id", app.id);
}

async function findBuild(appId) {
  const q = "/v1/builds?filter[app]=" + appId + "&filter[version]=" + encodeURIComponent(env("BUILD_NUMBER")) +
    "&filter[preReleaseVersion.version]=" + encodeURIComponent(env("MARKETING_VERSION")) + "&limit=1";
  const r = await api("GET", q);
  if (!r.ok) fail("Could not read builds: " + errText(r));
  return (r.json.data || [])[0];
}

async function wait() {
  const app = await findApp(env("BUNDLE_ID"));
  if (!app) fail("App record not found");
  const deadline = Date.now() + 75 * 60 * 1000;
  while (Date.now() < deadline) {
    const build = await findBuild(app.id);
    const state = build?.attributes?.processingState;
    console.log(new Date().toISOString() + " build " + env("MARKETING_VERSION") + " (" + env("BUILD_NUMBER") + "): " + (state || "not visible yet"));
    if (state === "VALID") { output("build_id", build.id); return; }
    if (state === "FAILED" || state === "INVALID") fail("Apple processing ended with " + state + ". Check the email Apple sent to the account holder.");
    await sleep(60 * 1000);
  }
  fail("Timed out waiting for Apple to process the build");
}

async function testers() {
  const app = await findApp(env("BUNDLE_ID"));
  if (!app) fail("App record not found");
  const build = await findBuild(app.id);
  if (!build) fail("Build not found");
  const groupName = env("BETA_GROUP", false) || "VELIO Internal";
  const email = env("TESTER_EMAIL").toLowerCase();

  const gl = await api("GET", "/v1/apps/" + app.id + "/betaGroups?limit=200");
  if (!gl.ok) fail("Could not read beta groups: " + errText(gl));
  let group = (gl.json.data || []).find((g) => g.attributes.name === groupName && g.attributes.isInternalGroup);
  if (!group) {
    const c = await api("POST", "/v1/betaGroups", { data: { type: "betaGroups",
      attributes: { name: groupName, isInternalGroup: true, hasAccessToAllBuilds: true },
      relationships: { app: { data: { type: "apps", id: app.id } } } } });
    if (!c.ok) fail("Could not create internal group: " + errText(c));
    group = c.json.data;
    console.log("Created internal TestFlight group " + groupName);
  } else console.log("Using internal TestFlight group " + groupName);

  const add = await api("POST", "/v1/betaTesters", { data: { type: "betaTesters", attributes: { email },
    relationships: { betaGroups: { data: [{ type: "betaGroups", id: group.id }] } } } });
  if (add.ok) console.log("Added tester to " + groupName);
  else {
    const found = await api("GET", "/v1/betaTesters?filter[email]=" + encodeURIComponent(email) + "&limit=1");
    const tester = (found.json.data || [])[0];
    if (!tester) fail("Could not add tester (" + errText(add) + "). Internal testers must already be users on the App Store Connect team (Users and Access).");
    const link = await api("POST", "/v1/betaGroups/" + group.id + "/relationships/betaTesters", { data: [{ type: "betaTesters", id: tester.id }] });
    if (!link.ok && link.status !== 409) fail("Could not add tester to group: " + errText(link));
    console.log("Tester is in " + groupName);
  }

  const lb = await api("POST", "/v1/betaGroups/" + group.id + "/relationships/builds", { data: [{ type: "builds", id: build.id }] });
  if (!lb.ok) console.log("Note: linking build to group returned " + errText(lb) + " (internal groups with access to all builds get it automatically)");
  console.log("Done: build " + env("MARKETING_VERSION") + " (" + env("BUILD_NUMBER") + ") is available to " + groupName + ". Install from the TestFlight app.");
}

const cmd = process.argv[2];
const run = { preflight, wait, testers }[cmd];
if (!run) fail("Unknown command " + cmd);
await run();
