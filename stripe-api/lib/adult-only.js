export const ADULT_ONLY_MESSAGE = "Du behöver vara 18 år för att använda VELIO";

function ageOn(dob, now) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dob || ""));
  if (!m) return null;
  const [year, month, day] = m.slice(1).map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(now).split("-").map(Number);
  return parts[0] - year - (parts[1] < month || (parts[1] === month && parts[2] < day) ? 1 : 0);
}

export function adultStatus(user = {}, priv = {}, now = new Date()) {
  user = user || {};
  priv = priv || {};
  // Only dates obtained from an identity check count.
  const dob = ageOn(priv.dob, now) !== null
    ? priv.dob
    : (priv.dobDeclared && user.dob === priv.dobDeclared ? "" : user.dob);
  const age = ageOn(dob, now);
  if (age !== null) return age >= 18 ? "adult" : "underage";
  if (user.adultVerified === true || user.ageBand === "adult") return "adult";
  if (user.adultVerified === false || ["under_18", "youth_16_17", "minor_13_15", "under_13"].includes(user.ageBand)) return "underage";
  return "unknown";
}

export function adultOnlyError(status = 403) {
  return Object.assign(new Error(ADULT_ONLY_MESSAGE), {
    status,
    code: "adult_only",
    extra: { code: "adult_only" },
  });
}

export async function accountAdultStatus(db, uid, { refresh = true, now = new Date() } = {}) {
  const [u, p] = await Promise.all([
    db.collection("users").doc(uid).get(),
    db.collection("identityPrivate").doc(uid).get(),
  ]);
  let user = u.exists ? u.data() || {} : {};
  let priv = p.exists ? p.data() || {} : {};
  let status = adultStatus(user, priv, now);
  if (refresh && priv.dob && (status === "adult" || status === "underage")) {
    const band = status === "adult" ? "adult" : "under_18";
    if (user.ageBand !== band || user.adultVerified !== (status === "adult")) {
      await db.collection("users").doc(uid).set({ ageBand: band, adultVerified: status === "adult" }, { merge: true });
    }
  }
  if (status === "unknown" && refresh && user.idVerified === true) {
    try {
      const [{ stripeClient, stripeIsLive }, { refreshVerifiedDob }] = await Promise.all([
        import("./stripe.js"),
        import("./stripe-identity.js"),
      ]);
      await refreshVerifiedDob(stripeClient(), db, uid, { live: stripeIsLive() });
      const [u2, p2] = await Promise.all([
        db.collection("users").doc(uid).get(),
        db.collection("identityPrivate").doc(uid).get(),
      ]);
      status = adultStatus(u2.data() || {}, p2.data() || {}, now);
    } catch {
      /* Never ask the user for a self-declared birth date. */
    }
  }
  return status;
}

export async function assertAdult(db, uid, options = {}) {
  if (!uid) return;
  if (await accountAdultStatus(db, uid, options) === "underage") throw adultOnlyError();
}

export async function assertHelperMayTakeJob({ db, workerUser, workerId, job, now = new Date() }) {
  const uid = workerId || job?.workerId;
  if (db && uid) {
    // Tests and internal callers may pass a worker snapshot without identity collections.
    const statusFromSnapshot = adultStatus(workerUser || {}, {}, now);
    if (statusFromSnapshot === "underage") throw adultOnlyError();
    await assertAdult(db, uid, { now });
    return;
  }
  if (adultStatus(workerUser || {}, {}, now) === "underage") throw adultOnlyError();
}

export async function assertPayoutOnboardingAllowed(db, uid, options = {}) {
  return assertAdult(db, uid, options);
}
