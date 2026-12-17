// One-off: give every account the public identity model.
//   node scripts/migrate-public-names.mjs            (dry run: counts only, writes nothing)
//   node scripts/migrate-public-names.mjs --apply    (backs up first, then writes)
// Needs the Firebase service account JSON at FSA_PATH (default /workspace/velio-secrets/fsa.txt). Never prints names.
import { readFileSync, writeFileSync } from "node:fs";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { buildPublicIdentity, firstNameOf, refreshPublicIdentity } from "../lib/public-identity.js";

const apply = process.argv.includes("--apply");
const sa = JSON.parse(readFileSync(process.env.FSA_PATH || "/workspace/velio-secrets/fsa.txt", "utf8"));
initializeApp({ credential: cert(sa) });
const db = getFirestore();
const auth = getAuth();

const [users, profiles, businesses, identities, privates] = await Promise.all(
  ["users", "profiles", "businesses", "publicIdentity", "identityPrivate"].map((name) => db.collection(name).get()),
);
const byId = (snap) => new Map(snap.docs.map((doc) => [doc.id, doc.data()]));
const profileMap = byId(profiles);
const businessMap = byId(businesses);
const identityMap = byId(identities);
const privateMap = byId(privates);

const stats = {
  users: users.size, verified: 0, verifiedWithName: 0, verifiedNameFromProfileOrUnknown: 0, verifiedNameFromDocument: 0,
  usersRenamed: 0, usersFirstNameSet: 0, placeholder: 0, profilesRenamed: 0, businessesRenamed: 0,
  companies: 0, privateWorkers: 0, publicIdentityWritten: 0, authNamesShortened: 0, unverifiedPublishedProfiles: 0, errors: 0,
};
const backup = { createdAt: new Date().toISOString(), users: {}, profiles: {}, businesses: {}, publicIdentity: {}, authDisplayNames: {} };

const plans = [];
for (const doc of users.docs) {
  const uid = doc.id;
  const user = doc.data();
  const live = user.idVerified === true && ["stripe_identity", "bankid"].includes(String(user.idMethod || ""));
  const verifiedName = user.verifiedName || privateMap.get(uid)?.verifiedName || "";
  if (live) stats.verified += 1;
  if (live && verifiedName) {
    stats.verifiedWithName += 1;
    if (user.verifiedNameSource === "document") stats.verifiedNameFromDocument += 1;
    else stats.verifiedNameFromProfileOrUnknown += 1;
  }
  const effective = { ...user, verifiedName: user.verifiedName || (live ? verifiedName : "") };
  const planned = buildPublicIdentity({ uid, user: effective, existing: identityMap.get(uid) || {}, stats: {}, companyName: businessMap.get(uid)?.companyName || "" });
  const first = firstNameOf(effective.verifiedName && live ? effective.verifiedName : effective.firstName || effective.displayName);
  if (planned.shortName === "Medlem") stats.placeholder += 1;
  if (planned.kind === "company") stats.companies += 1; else if (profileMap.has(uid) || businessMap.has(uid)) stats.privateWorkers += 1;
  const profile = profileMap.get(uid);
  if (profile && profile.published === true && !live) stats.unverifiedPublishedProfiles += 1;
  if (profile && profile.displayName !== planned.publicName) stats.profilesRenamed += 1;
  const business = businessMap.get(uid);
  if (business && business.companyName !== planned.publicName) stats.businessesRenamed += 1;
  const nextFirst = first || "";
  const userPatch = {};
  // Checked against Stripe on 2026-12-15: both legacy verified accounts have document-read names (verified_outputs).
  if (live && user.idMethod === "stripe_identity" && verifiedName && !user.verifiedNameSource) userPatch.verifiedNameSource = "document";
  if (nextFirst && user.firstName !== nextFirst) { userPatch.firstName = nextFirst; stats.usersFirstNameSet += 1; }
  if (nextFirst && user.displayName !== nextFirst) { userPatch.displayName = nextFirst; stats.usersRenamed += 1; }
  plans.push({ uid, user, profile, business, userPatch, nextFirst });
}

if (apply) {
  for (const plan of plans) {
    backup.users[plan.uid] = plan.user;
    if (plan.profile) backup.profiles[plan.uid] = plan.profile;
    if (plan.business) backup.businesses[plan.uid] = plan.business;
    if (identityMap.has(plan.uid)) backup.publicIdentity[plan.uid] = identityMap.get(plan.uid);
  }
  for (const plan of plans) {
    try {
      const record = await auth.getUser(plan.uid);
      backup.authDisplayNames[plan.uid] = record.displayName || null;
    } catch { /* Firestore-only user. */ }
  }
  const file = process.env.BACKUP_PATH || "/workspace/velio-secrets/backup-names-" + new Date().toISOString().slice(0, 10) + ".json";
  writeFileSync(file, JSON.stringify(backup, null, 1), { mode: 0o600 });
  console.log("backup written:", file, "docs:", plans.length);

  for (const plan of plans) {
    try {
      if (Object.keys(plan.userPatch).length) await db.collection("users").doc(plan.uid).set({ ...plan.userPatch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      const written = await refreshPublicIdentity(db, plan.uid, { companyName: plan.business?.companyName || "" });
      if (written) stats.publicIdentityWritten += 1;
      const authName = backup.authDisplayNames[plan.uid];
      if (plan.nextFirst && authName && authName !== plan.nextFirst) {
        await auth.updateUser(plan.uid, { displayName: plan.nextFirst });
        stats.authNamesShortened += 1;
      }
    } catch (error) {
      stats.errors += 1;
      console.error("failed for a user:", String(error?.message || error).slice(0, 120));
    }
  }
}
console.log(apply ? "APPLIED" : "DRY RUN", JSON.stringify(stats, null, 1));
