export async function load(url, context, nextLoad) {
  if (url.endsWith("/stripe-api/lib/firebase.js")) {
    return {
      format: "module",
      shortCircuit: true,
      source: [
        'export async function requireAdmin() { throw Object.assign(new Error("Logga in igen"), { status: 401 }); }',
        "export function adminDb() { return globalThis.__moderationTestDb; }",
        "export function adminAuth() { return {}; }",
        'export async function userFromRequest(req) { const uid = req.headers.authorization; if (!uid) throw Object.assign(new Error("Logga in igen"), { status: 401 }); return { uid }; }',
      ].join("\n"),
    };
  }
  return nextLoad(url, context);
}
