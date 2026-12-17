// One-off: rebuild the public "Om" text of every worker listing so it no longer contains the person's full name.
//   node scripts/migrate-om-text.mjs            (dry run: counts only, writes nothing)
//   node scripts/migrate-om-text.mjs --apply    (backs up first, then writes)
// Needs the Firebase service account JSON at FSA_PATH (default /workspace/velio-secrets/fsa.txt). Never prints names or texts.
import { readFileSync, writeFileSync } from "node:fs";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { refreshPublicIdentity } from "../lib/public-identity.js";
import { rebuildOmText } from "./om-text.mjs";

const apply = process.argv.includes("--apply");
const sa = JSON.parse(readFileSync(process.env.FSA_PATH || "/workspace/velio-secrets/fsa.txt", "utf8"));
initializeApp({ credential: cert(sa) });
const db = getFirestore();
const auth = getAuth();

const [users, profiles, businesses, identities, privates] = await Promise.all(
  ["users", "profiles", "businesses", "publicIdentity", "identityPrivate"].map((name) => db.collection(name).get()),
);
const byId = (snap) => new Map(snap.docs.map((doc) => [doc.id, doc.data()]));
const userMap = byId(users);
const profileMap = byId(profiles);
const businessMap = byId(businesses);
const identityMap = byId(identities);
const privateMap = byId(privates);

const stats = {
  businesses: businesses.size, profiles: profiles.size, businessTextsChanged: 0, profileBiosChanged: 0,
  publishedBusinessesChanged: 0, fullNameLeftInText: 0, publicIdentityRefreshed: 0, errors: 0,
};
const backup = { createdAt: new Date().toISOString(), businesses: {}, profiles: {}, publicIdentity: {} };

async function namesFor(uid) {
  const user = userMap.get(uid) || {};
  const priv = privateMap.get(uid) || {};
  const names = [user.verifiedName, priv.verifiedName, user.displayName, user.name, user.fullName,
    [user.firstName, user.lastName].filter(Boolean).join(" "), profileMap.get(uid)?.displayName];
  const business = businessMap.get(uid);
  const kind = identityMap.get(uid)?.kind === "company" ? "company" : "private";
  if (business?.companyName && kind !== "company") names.push(business.companyName);
  try { names.push((await auth.getUser(uid)).displayName); } catch { /* Firestore-only user. */ }
  return { names: names.filter(Boolean).map(String), kind, companyName: kind === "company" ? String(business?.companyName || "") : "" };
}

const containsFull = (text, names, companyName) => names.some((name) => name.trim().split(/\s+/).length >= 2 && name !== companyName && text.toLocaleLowerCase("sv-SE").includes(name.trim().toLocaleLowerCase("sv-SE")));

const plans = [];
const uids = new Set([...businessMap.keys(), ...profileMap.keys()]);
for (const uid of uids) {
  const who = await namesFor(uid);
  const business = businessMap.get(uid);
  const profile = profileMap.get(uid);
  const plan = { uid, businessPatch: null, profilePatch: null };
  if (business && typeof business.description === "string") {
    const next = rebuildOmText(business.description, { ...who, serviceArea: business.serviceArea || profile?.serviceArea || "" });
    if (next !== business.description) {
      plan.businessPatch = { description: next };
      stats.businessTextsChanged += 1;
      if (business.published !== false) stats.publishedBusinessesChanged += 1;
    }
    if (containsFull(next, who.names, who.companyName)) stats.fullNameLeftInText += 1;
  }
  if (profile && typeof profile.bio === "string") {
    const next = rebuildOmText(profile.bio, { ...who, serviceArea: profile.serviceArea || business?.serviceArea || "" });
    if (next !== profile.bio) { plan.profilePatch = { bio: next }; stats.profileBiosChanged += 1; }
    if (containsFull(next, who.names, who.companyName)) stats.fullNameLeftInText += 1;
  }
  plans.push(plan);
}

if (apply) {
  for (const plan of plans) {
    if (businessMap.has(plan.uid)) backup.businesses[plan.uid] = businessMap.get(plan.uid);
    if (profileMap.has(plan.uid)) backup.profiles[plan.uid] = profileMap.get(plan.uid);
    if (identityMap.has(plan.uid)) backup.publicIdentity[plan.uid] = identityMap.get(plan.uid);
  }
  const file = process.env.BACKUP_PATH || "/workspace/velio-secrets/backup-om-text-" + new Date().toISOString().slice(0, 10) + ".json";
  writeFileSync(file, JSON.stringify(backup, null, 1), { mode: 0o600 });
  console.log("backup written:", file, "accounts:", plans.length);
  for (const plan of plans) {
    try {
      if (plan.businessPatch) await db.collection("businesses").doc(plan.uid).set({ ...plan.businessPatch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      if (plan.profilePatch) await db.collection("profiles").doc(plan.uid).set({ ...plan.profilePatch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      if (userMap.has(plan.uid)) {
        const written = await refreshPublicIdentity(db, plan.uid, { companyName: businessMap.get(plan.uid)?.companyName || "" });
        if (written) stats.publicIdentityRefreshed += 1;
      }
    } catch (error) {
      stats.errors += 1;
      console.error("failed for an account:", String(error?.message || error).slice(0, 120));
    }
  }
}
console.log(apply ? "APPLIED" : "DRY RUN", JSON.stringify(stats, null, 1));
