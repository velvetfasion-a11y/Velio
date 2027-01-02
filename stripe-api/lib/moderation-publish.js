import crypto from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { decideModeration, scoreTextHeuristic, jobContentHash } from "./moderation-core.js";
import { recordModerationReport } from "./moderation.js";

export const QUEUED_MESSAGE = "Granskas – publiceras snart";
const IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

export function validId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128 &&
    !value.includes("/") && value !== "." && value !== ".." && !/^__.*__$/.test(value);
}

function collectText(value, out, depth = 0) {
  if (depth > 8) { out.invalid = true; return; }
  if (typeof value === "string") { if (value.trim()) out.parts.push(value); return; }
  if (Array.isArray(value)) { for (const item of value) collectText(item, out, depth + 1); return; }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      out.parts.push(key);
      collectText(item, out, depth + 1);
    }
  }
}

export function jobContent(job = {}) {
  const out = { parts: [], invalid: false };
  for (const key of ["title", "description", "category", "locationLabel", "areaLabel"]) {
    if (typeof job[key] === "string" && job[key].trim()) out.parts.push(job[key]);
  }
  if (job.schedule) collectText(job.schedule, out);
  const images = [];
  for (const key of ["photos", "images", "photoUrls", "imageUrls"]) {
    if (job[key] === undefined || job[key] === null) continue;
    if (!Array.isArray(job[key])) out.invalid = true;
    else images.push(...job[key]);
  }
  return { text: out.parts.join("\n"), images, invalid: out.invalid };
}

function reviewOutcome(base, reason, provider = "unavailable") {
  if (base.decision === "block") return { ...base, provider };
  return {
    ...base,
    decision: "review",
    category: base.category || "unavailable",
    userMessage: QUEUED_MESSAGE,
    provider,
    reason,
  };
}

/** Strict moderation used before publishing anything visible to other users. */
export async function strictModerationCheck({ text = "", images = [], invalid = false, env = process.env, fetchImpl = fetch } = {}) {
  let scores = scoreTextHeuristic(text);
  const local = decideModeration(scores);
  const provider = "openai:omni-moderation-latest";
  if (local.decision === "block") return { ...local, provider: "heuristic" };
  if (invalid || !Array.isArray(images) || images.length > 5 ||
      images.some((img) => typeof img !== "string" || img.length > 150000 || !IMAGE.test(img)) ||
      text.length > 40000) {
    return reviewOutcome(local, "content_not_checkable");
  }
  if (!env.OPENAI_API_KEY) {
    return reviewOutcome(local, images.length ? "image_check_unavailable" : "text_check_unavailable");
  }
  try {
    const chunks = [];
    for (let i = 0; i < text.length; i += 8000) chunks.push(text.slice(i, i + 8000));
    if (!chunks.length) chunks.push("");
    for (let i = 0; i < chunks.length; i++) {
      const input = [];
      if (chunks[i].trim()) input.push({ type: "text", text: chunks[i] });
      if (i === 0) for (const img of images) input.push({ type: "image_url", image_url: { url: img } });
      if (!input.length) continue;
      const response = await fetchImpl("https://api.openai.com/v1/moderations", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.OPENAI_API_KEY}` },
        body: JSON.stringify({ model: "omni-moderation-latest", input }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error(`OpenAI moderation HTTP ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data?.results) || data.results.length < input.length) {
        // Some responses combine all inputs into one result; require at least one valid result only
        // when the provider returns a single aggregate result.
        if (!(Array.isArray(data?.results) && data.results.length === 1)) throw new Error("OpenAI moderation returned no valid result");
      }
      for (const result of data.results) {
        const cs = result?.category_scores;
        if (!cs || typeof cs !== "object" || typeof cs.sexual !== "number" ||
            typeof cs["sexual/minors"] !== "number") throw new Error("OpenAI moderation returned an invalid result");
        const values = {
          sexual_explicit: cs.sexual,
          sexual_minors: cs["sexual/minors"],
          illegal: Math.max(Number(cs.illicit || 0), Number(cs["illicit/violent"] || 0), Number(cs["violence/graphic"] || 0)),
        };
        for (const [key, value] of Object.entries(values)) {
          if (!Number.isFinite(value)) throw new Error("OpenAI moderation returned an invalid score");
          scores[key] = Math.max(scores[key] || 0, value);
        }
        // A flagged result from the provider always needs at least a human review.
        if (result.flagged === true && decideModeration(scores).decision === "allow") {
          scores.illegal = Math.max(scores.illegal || 0, 0.6);
        }
      }
    }
  } catch (error) {
    console.warn("VELIO strict moderation provider error:", error?.message || "unknown");
    return reviewOutcome(decideModeration(scores), "provider_error", provider);
  }
  const outcome = decideModeration(scores);
  return { ...outcome, provider, userMessage: outcome.decision === "review" ? QUEUED_MESSAGE : outcome.userMessage };
}

function now() { return FieldValue.serverTimestamp(); }

function reportData({ type, uid, jobId = null, text = "", images = [], outcome, extra = {} }) {
  const stored = outcome.csamSuspected ? [] : images.filter((img) => typeof img === "string" && IMAGE.test(img));
  return {
    type, uid, jobId, messageId: null, conversationId: null,
    decision: outcome.decision,
    status: outcome.decision === "block" ? "blocked" : "pending",
    category: outcome.category || "unavailable",
    csamSuspected: Boolean(outcome.csamSuspected),
    scores: outcome.scores || {},
    provider: outcome.provider || "unavailable",
    reason: outcome.reason || "",
    textSnippet: outcome.csamSuspected ? "" : String(text || "").slice(0, 400),
    imagePreview: extra.media || extra.enforcement ? null : (stored[0] || null),
    imageSha256: images[0] && typeof images[0] === "string" ? crypto.createHash("sha256").update(images[0]).digest("hex") : null,
    createdAt: now(), updatedAt: now(),
    ...extra,
  };
}

async function criticalAlert(db, reportId, uid, jobId, outcome, text, images, type) {
  if (!outcome?.csamSuspected) return;
  // Reuse the existing alert path without storing the suspected image.
  try {
    const { upsertAlert } = await import("./alerts.js");
    await upsertAlert(db, {
      key: `moderation:${reportId}`,
      type: "csam_suspected",
      severity: "critical",
      title: "AKUT: Misstänkt olagligt material (CSAM)",
      body: "Materialet sparades INTE. Se till att ärendet granskas.",
      userId: uid, jobId, reportId,
    });
  } catch {
    console.warn("VELIO moderation alert could not be saved", type, reportId);
  }
}

export async function publishModeratedJob(db, { jobId, uid, check = strictModerationCheck }) {
  if (!validId(jobId)) throw failure(403, "Du kan bara granska dina egna uppdrag");
  const ref = db.collection("jobs").doc(jobId);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.ownerId !== uid) throw failure(403, "Du kan bara granska dina egna uppdrag");
  const job = snap.data();
  if (job.status !== "pending_review") {
    const decision = job.status === "open" ? "allow" : job.status === "rejected" ? "block" : "review";
    return {
      decision, category: null, csamSuspected: false,
      userMessage: decision === "block" ? "Uppdraget publicerades inte. Vi accepterar inte sexuellt explicit eller olagligt innehåll." : null,
      reportId: null, provider: "existing", jobStatus: job.status,
    };
  }

  const content = jobContent(job);
  const hash = jobContentHash(job);
  let outcome;
  try {
    outcome = await check(content);
  } catch {
    outcome = reviewOutcome(decideModeration(scoreTextHeuristic(content.text)), "provider_error");
  }
  if (!outcome || !["allow", "block", "review"].includes(outcome.decision)) {
    outcome = reviewOutcome(decideModeration({}), "invalid_result");
  }
  if (content.images.length && outcome.decision === "allow" && outcome.provider !== "openai:omni-moderation-latest") {
    outcome = reviewOutcome(outcome, "image_check_unavailable");
  }

  const reports = await db.collection("moderationReports").where("jobId", "==", jobId).limit(50).get();
  const related = reports.docs.filter((d) => {
    const r = d.data() || {};
    return r.uid === uid && ["pending", "blocked"].includes(r.status);
  });
  // An admin may not publish a later edit based on an earlier decision.
  const newRef = db.collection("moderationReports").doc();

  const result = await db.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (!current.exists || current.data()?.ownerId !== uid) throw failure(403, "Du kan bara granska dina egna uppdrag");
    const data = current.data();
    if (data.status !== "pending_review" || jobContentHash(data) !== hash) {
      return {
        decision: data.status === "open" ? "allow" : data.status === "rejected" ? "block" : "review",
        category: null, csamSuspected: false, userMessage: QUEUED_MESSAGE,
        reportId: null, provider: outcome.provider || "", jobStatus: data.status,
      };
    }
    let reportId = null;
    if (outcome.decision === "allow") {
      if (data.workerId || data.assignedWorkerId) {
        throw failure(409, "Uppdraget kan inte publiceras eftersom det redan har en utförare.");
      }
      tx.set(ref, { status: "open", updatedAt: now() }, { merge: true });
    } else {
      const existing = related.find((d) => d.data().contentHash === hash && d.data().decision === outcome.decision);
      if (existing) reportId = existing.id;
      else {
        reportId = newRef.id;
        tx.set(newRef, reportData({ type: "job", uid, jobId, text: content.text, images: content.images, outcome, extra: { contentHash: hash, enforcement: true } }));
      }
      if (outcome.decision === "block") tx.set(ref, { status: "rejected", updatedAt: now() }, { merge: true });
    }
    for (const d of related) {
      if (d.id !== reportId && (outcome.decision === "allow" || d.data().contentHash !== hash)) {
        tx.set(d.ref, { status: "superseded", updatedAt: now() }, { merge: true });
      }
    }
    const jobStatus = outcome.decision === "allow" ? "open" : outcome.decision === "block" ? "rejected" : "pending_review";
    return {
      decision: outcome.decision,
      category: outcome.category || null,
      csamSuspected: Boolean(outcome.csamSuspected),
      userMessage: outcome.decision === "block"
        ? "Uppdraget publicerades inte. Vi accepterar inte sexuellt explicit eller olagligt innehåll."
        : outcome.decision === "review" ? QUEUED_MESSAGE : null,
      reportId,
      provider: outcome.provider || "",
      jobStatus,
    };
  });
  if (result.reportId && outcome.csamSuspected) await criticalAlert(db, result.reportId, uid, jobId, outcome, "", [], "job");
  return result;
}

async function chatAvailable(db, chatId, uid, tx = null) {
  if (!validId(chatId)) throw failure(403, "Du kan inte skicka meddelanden här");
  const get = (ref) => tx ? tx.get(ref) : ref.get();
  const chatRef = db.collection("chats").doc(chatId);
  const chat = await get(chatRef);
  const participants = chat.exists ? chat.data()?.participantIds : null;
  if (!Array.isArray(participants) || !participants.includes(uid)) throw failure(403, "Du kan inte skicka meddelanden här");
  for (const peer of participants) {
    if (peer === uid) continue;
    for (const id of [`${uid}_${peer}`, `${peer}_${uid}`]) {
      const blocked = await get(db.collection("blocks").doc(id));
      if (blocked.exists) throw failure(403, "Du kan inte skicka meddelanden här");
    }
  }
  return chatRef;
}

export async function moderateProfilePhotos(db, { uid, avatar, work, check = strictModerationCheck }) {
  const hasAvatar = avatar !== undefined;
  const hasWork = work !== undefined;
  if (!hasAvatar && !hasWork) throw failure(400, "Ingen bild angavs");
  const images = [];
  if (hasAvatar && avatar !== null) images.push(avatar);
  if (hasWork) {
    if (!Array.isArray(work) || work.length > 4) throw failure(400, "Ogiltiga bilder");
    images.push(...work);
  }
  if (images.some((img) => typeof img !== "string" || img.length > 150000 || !IMAGE.test(img))) throw failure(400, "Ogiltiga bilder");

  const ref = db.collection("photos").doc(uid);
  const before = await ref.get();
  const previous = before.exists ? before.data() || {} : {};
  const known = new Set([previous.avatar, ...(Array.isArray(previous.work) ? previous.work : [])].filter(Boolean));
  const unchecked = [...new Set(images.filter((img) => !known.has(img)))];
  let outcome;
  if (unchecked.length) {
    try { outcome = await check({ text: "", images: unchecked }); }
    catch { outcome = reviewOutcome(decideModeration({}), "provider_error"); }
    if (!outcome || (outcome.decision === "allow" && outcome.provider !== "openai:omni-moderation-latest")) {
      outcome = reviewOutcome(decideModeration({}), "image_check_unavailable");
    }
  } else outcome = { ...decideModeration({}), provider: "existing" };

  const payload = { uid };
  if (hasAvatar) payload.avatar = avatar === null ? FieldValue.delete() : avatar;
  if (hasWork) payload.work = work;

  if (outcome.decision === "allow") {
    await db.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (JSON.stringify(current.exists ? current.data() : null) !== JSON.stringify(before.exists ? previous : null)) {
        throw failure(409, "Bilderna ändrades under tiden. Försök igen.");
      }
      tx.set(ref, { ...payload, updatedAt: now() }, { merge: true });
    });
    return { decision: "allow", category: null, reportId: null, provider: outcome.provider, userMessage: null };
  }

  const report = db.collection("moderationReports").doc();
  await report.set(reportData({
    type: hasWork ? "provider_photo" : "profile_photo", uid, images: unchecked, outcome,
    extra: {
      enforcement: true,
      media: outcome.csamSuspected || outcome.decision === "block" ? null : {
        ...(hasAvatar ? { avatar } : {}),
        ...(hasWork ? { work } : {}),
      },
    },
  }));
  await criticalAlert(db, report.id, uid, null, outcome, "", [], "profile_photo");
  return {
    decision: outcome.decision, category: outcome.category || null, reportId: report.id,
    provider: outcome.provider || "",
    userMessage: outcome.decision === "block"
      ? "Vi accepterar inte sexuellt explicit eller olagligt innehåll."
      : "Granskas – publiceras snart",
  };
}

export async function moderateChatImage(db, { uid, chatId, image, jobId = null, check = strictModerationCheck }) {
  if (typeof image !== "string" || image.length > 4000 || !IMAGE.test(image)) throw failure(400, "Ogiltig bild");
  if (jobId !== null && !validId(jobId)) throw failure(400, "Ogiltigt uppdrag");
  await chatAvailable(db, chatId, uid);
  let outcome;
  try { outcome = await check({ text: "", images: [image] }); }
  catch { outcome = reviewOutcome(decideModeration({}), "provider_error"); }
  if (!outcome || (outcome.decision === "allow" && outcome.provider !== "openai:omni-moderation-latest")) {
    outcome = reviewOutcome(decideModeration({}), "image_check_unavailable");
  }
  const message = { senderId: uid, text: image, createdAt: now(), ...(jobId ? { jobId } : {}) };
  if (outcome.decision === "allow") {
    const chatRef = db.collection("chats").doc(chatId);
    const ref = chatRef.collection("messages").doc();
    await db.runTransaction(async (tx) => {
      await chatAvailable(db, chatId, uid, tx);
      tx.set(ref, message);
    });
    return { decision: "allow", reportId: null, messageId: ref.id, category: null, provider: outcome.provider, userMessage: null };
  }
  const report = db.collection("moderationReports").doc();
  await report.set(reportData({
    type: "chat_image", uid, conversationId: chatId, images: [image], outcome,
    extra: { enforcement: true, conversationId: chatId, media: outcome.csamSuspected || outcome.decision === "block" ? null : { chatId, image, jobId } },
  }));
  await criticalAlert(db, report.id, uid, null, outcome, "", [], "chat_image");
  return {
    decision: outcome.decision, reportId: report.id, messageId: null,
    category: outcome.category || null, provider: outcome.provider || "",
    userMessage: outcome.decision === "block"
      ? "Vi accepterar inte sexuellt explicit eller olagligt innehåll."
      : "Granskas – publiceras snart",
  };
}

export async function reviewModeratedReport(db, { id, adminUid, action }) {
  const ref = db.collection("moderationReports").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw failure(404, "Ärendet finns inte");
    const data = snap.data() || {};
    if (data.status === "superseded") throw failure(409, "Uppdraget har ändrats. Granska det senaste ärendet.");

    const writes = [];
    if (data.jobId) {
      if (!validId(data.jobId)) throw failure(403, "Uppdraget tillhör inte den som skapade ärendet");
      const jobRef = db.collection("jobs").doc(data.jobId);
      const jobSnap = await tx.get(jobRef);
      if (jobSnap.exists) {
        const job = jobSnap.data() || {};
        if (!data.uid || job.ownerId !== data.uid) throw failure(403, "Uppdraget tillhör inte den som skapade ärendet");
        if (action === "approve" && data.contentHash && jobContentHash(job) !== data.contentHash) {
          throw failure(409, "Uppdraget har ändrats. Granska det senaste ärendet.");
        }
        if (action === "approve") {
          if (job.status === "pending_review" || job.status === "rejected") {
            if (!data.contentHash) {
              // Older reports contain client-supplied content. Queue the actual job for review instead.
              const current = jobContent(job);
              const fresh = db.collection("moderationReports").doc();
              tx.set(fresh, reportData({
                type: "job", uid: job.ownerId, jobId: data.jobId, text: current.text, images: current.images,
                outcome: reviewOutcome(decideModeration(scoreTextHeuristic(current.text)), "legacy_report"),
                extra: { contentHash: jobContentHash(job), enforcement: true },
              }));
              tx.set(ref, { status: "superseded", updatedAt: now() }, { merge: true });
              return { ...data, supersededLegacy: true };
            }
            if (job.workerId || job.assignedWorkerId) {
              throw failure(409, "Uppdraget kan inte publiceras eftersom det redan har en utförare.");
            }
            writes.push(() => tx.set(jobRef, { status: "open", updatedAt: now() }, { merge: true }));
          }
        } else {
          writes.push(() => tx.set(jobRef, { status: "rejected", updatedAt: now() }, { merge: true }));
        }
      }
    } else if (action === "approve" && data.media && ["pending"].includes(data.status)) {
      if (data.type === "chat_image") {
        const chatRef = await chatAvailable(db, data.media.chatId, data.uid, tx);
        const messageRef = chatRef.collection("messages").doc();
        writes.push(() => tx.set(messageRef, {
          senderId: data.uid, text: data.media.image, createdAt: now(),
          ...(data.media.jobId ? { jobId: data.media.jobId } : {}),
        }));
      } else if (data.type === "profile_photo" || data.type === "provider_photo") {
        const photoRef = db.collection("photos").doc(data.uid);
        const payload = { uid: data.uid, updatedAt: now() };
        if (Object.prototype.hasOwnProperty.call(data.media, "avatar")) payload.avatar = data.media.avatar ?? FieldValue.delete();
        if (Array.isArray(data.media.work)) payload.work = data.media.work;
        writes.push(() => tx.set(photoRef, payload, { merge: true }));
      }
    }
    for (const write of writes) write();
    tx.set(ref, {
      status: action === "approve" ? "approved" : "rejected",
      reviewedBy: adminUid, reviewedAt: now(), updatedAt: now(),
      ...(data.media ? { media: FieldValue.delete() } : {}),
    }, { merge: true });
    return data;
  });
}

export async function checkBookingDescription(db, { jobId, uid, description, check = strictModerationCheck }) {
  const outcome = await check({ text: description, images: [] });
  if (outcome.decision === "allow") return;
  await recordModerationReport(db, { type: "job", uid, jobId: null, text: description, images: [], outcome: {
    ...outcome,
    category: outcome.category || "unavailable",
  } });
  throw failure(409, outcome.decision === "block"
    ? "Ändringen sparades inte. Vi accepterar inte sexuellt explicit eller olagligt innehåll."
    : "Ändringen sparades inte eftersom beskrivningen behöver granskas. Försök igen senare.");
}
