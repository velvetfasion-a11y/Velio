export async function load(url, context, nextLoad) {
  if (url.endsWith("/stripe-api/lib/firebase.js")) {
    return {
      format: "module",
      shortCircuit: true,
      source: [
        'export async function requireAdmin() { return { uid: "admin1", admin: true }; }',
        "export function adminDb() { return globalThis.__supportTestDb; }",
        "export function adminAuth() { return {}; }",
        'export async function userFromRequest() { return { uid: "admin1" }; }',
      ].join("\n"),
    };
  }
  if (url.endsWith("/stripe-api/lib/push.js")) {
    const actual = await nextLoad(url, context);
    const source = typeof actual.source === "string" ? actual.source : Buffer.from(actual.source).toString();
    return {
      ...actual,
      source: source.replace(
        "export async function pushToUsers(db, uids, note, deps = {}) {",
        "export async function pushToUsers(db, uids, note, deps = {}) { globalThis.__supportTestPushes?.push({ uids, note }); return { sent: 1 };",
      ),
    };
  }
  return nextLoad(url, context);
}
