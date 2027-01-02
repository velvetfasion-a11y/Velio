import { inflateSync } from "node:zlib";
import { FieldValue } from "firebase-admin/firestore";

const MAX_PDF_BYTES = 450 * 1024; // ~450 KB raw PDF (<= ~600 KB base64, safely inside Firestore 1 MiB doc limit)

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

/**
 * Lightweight pure-Node PDF text extractor (no external native deps).
 * Extracts readable text from uncompressed literal strings and FlateDecode streams.
 */
export function extractPdfText(buffer) {
  const raw = buffer.toString("latin1");
  const chunks = [];

  const collectStrings = (text) => {
    // Match PDF literal strings inside parentheses (...)
    const matches = text.match(/\((?:\\.|[^\\()])*\)/g);
    if (!matches) return;
    for (const m of matches) {
      const inner = m
        .slice(1, -1)
        .replace(/\\n/g, " ")
        .replace(/\\r/g, " ")
        .replace(/\\t/g, " ")
        .replace(/\\([()\\])/g, "$1")
        .replace(/[^\x20-\x7E\u00C0-\u00FF]/g, " ")
        .trim();
      if (inner.length >= 2) chunks.push(inner);
    }
  };

  collectStrings(raw);

  // Also decompress FlateDecode streams
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  let count = 0;
  while ((match = streamRegex.exec(raw)) !== null && count < 40) {
    count += 1;
    try {
      const streamBytes = Buffer.from(match[1], "latin1");
      const inflated = inflateSync(streamBytes).toString("latin1");
      collectStrings(inflated);
    } catch {
      // Not a FlateDecode stream or compressed with another filter; skip cleanly.
    }
  }

  return chunks.join(" ").replace(/\s+/g, " ").trim().slice(0, 12000);
}

/**
 * Strip personal data (emails, phone numbers, Swedish personnummer, birthdates, postal codes, owner name)
 * so no PII ever enters an AI summary or prompt.
 */
export function stripPii(text, ownerNames = []) {
  let out = String(text || "");
  // Emails
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[borttagen]");
  // Swedish personnummer (YYYYMMDD-XXXX or YYMMDD-XXXX or 10/12 digits)
  out = out.replace(/\b(?:19|20)?\d{6}[-+\s]?\d{4}\b/g, "[borttagen]");
  // Birthdates YYYY-MM-DD / DD/MM/YYYY
  out = out.replace(/\b(?:19|20)\d{2}[-/.](?:0[1-9]|1[0-2])[-/.](?:0[1-9]|[12]\d|3[01])\b/g, "[borttagen]");
  out = out.replace(/\b(?:0[1-9]|[12]\d|3[01])[-/.](?:0[1-9]|1[0-2])[-/.](?:19|20)\d{2}\b/g, "[borttagen]");
  // Phone numbers (Swedish +46 / 07x / 08 / generic 7+ digit phone patterns)
  out = out.replace(/(?:\+46|0046|0)[\s-]?\d{1,3}(?:[\s-]?\d{2,4}){2,3}\b/g, "[borttagen]");
  // Swedish postal codes (e.g. 111 22 or 87230)
  out = out.replace(/\b\d{3}\s\d{2}\b/g, "[borttagen]");
  // Common Swedish street address patterns (e.g. Storgatan 12, Sveavägen 4B)
  out = out.replace(/\b[A-ZÅÄÖ][a-zåäö]+(?:gatan|vägen|gränd|torget|allén|stigen|platsen|backen)\s+\d+[A-Za-z]?\b/gi, "[borttagen]");
  // Remove owner name tokens (>= 3 chars)
  for (const name of ownerNames) {
    for (const token of String(name || "").split(/\s+/)) {
      const clean = token.trim();
      if (clean.length >= 3) {
        const escaped = clean.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
        out = out.replace(new RegExp("\\b" + escaped + "\\b", "gi"), "[borttagen]");
      }
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

const SKILL_KEYWORDS = [
  "fotograf", "foto", "video", "redigering", "städning", "flyttstäd", "trädgård", "snickare",
  "målare", "elektriker", "vvs", "rörmokare", "montering", "ikea", "flytt", "transport",
  "barnvakt", "omsorg", "it", "support", "dator", "nätverk", "ekonomi", "bokföring",
  "redovisning", "kock", "catering", "hundvakt", "läxhjälp", "körkort", "b-körkort",
  "certifierad", "behörig", "utbildning", "examen", "projektledning", "kundservice",
];

function fallbackSummary(sanitizedText) {
  const lower = sanitizedText.toLowerCase();
  const skills = SKILL_KEYWORDS.filter((kw) => lower.includes(kw)).slice(0, 12);
  return {
    skills,
    experience: [],
    certifications: [],
  };
}

/**
 * Optional AI analysis hook. Uses OPENAI_API_KEY if present in env.
 * When no AI key is configured, returns status "pending_ai_key" with safe non-PII keyword fallback.
 */
async function analyzeQualifications(sanitizedText) {
  const apiKey = process.env.OPENAI_API_KEY || "";
  if (!apiKey || !sanitizedText) {
    return {
      analysisStatus: apiKey ? "ready" : "pending_ai_key",
      summary: fallbackSummary(sanitizedText),
    };
  }
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + apiKey,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Du extraherar yrkeskvalifikationer från ett anonymiserat CV på svenska. Returnera ENDAST JSON med nycklarna skills (string[]), experience (string[]), certifications (string[]). Inkludera ALDRIG namn, telefonnummer, e-post, adress, födelsedatum, personnummer eller annan personlig information.",
          },
          {
            role: "user",
            content: sanitizedText.slice(0, 6000),
          },
        ],
      }),
    });
    if (!response.ok) {
      return { analysisStatus: "pending_ai_key", summary: fallbackSummary(sanitizedText) };
    }
    const data = await response.json();
    const rawJson = data?.choices?.[0]?.message?.content || "{}";
    const parsed = JSON.parse(rawJson);
    const cleanList = (arr) =>
      Array.isArray(arr)
        ? arr
            .map((item) => stripPii(String(item || "")).slice(0, 80))
            .filter((item) => item && !item.includes("[borttagen]"))
            .slice(0, 15)
        : [];
    return {
      analysisStatus: "ready",
      summary: {
        skills: cleanList(parsed.skills),
        experience: cleanList(parsed.experience),
        certifications: cleanList(parsed.certifications),
      },
    };
  } catch {
    return { analysisStatus: "pending_ai_key", summary: fallbackSummary(sanitizedText) };
  }
}

export async function uploadCvForUser(db, uid, body) {
  if (body?.consent !== true) {
    fail(400, "Du behöver godkänna villkoren för CV-analys innan du laddar upp.");
  }
  const rawName = String(body?.fileName || "cv.pdf").trim().slice(0, 120);
  const fileName = rawName.toLowerCase().endsWith(".pdf") ? rawName : rawName + ".pdf";
  const b64 = String(body?.pdfBase64 || "").replace(/^data:application\/pdf;base64,/, "").trim();
  if (!b64) fail(400, "Välj en PDF-fil först.");
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 10) fail(400, "Filen verkar vara tom.");
  if (buf.length > MAX_PDF_BYTES) fail(413, "PDF-filen får vara högst 450 KB.");
  if (buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
    fail(400, "Endast PDF-filer stöds.");
  }

  const [userSnap, pubSnap] = await Promise.all([
    db.collection("users").doc(uid).get(),
    db.collection("publicIdentity").doc(uid).get(),
  ]);
  const ownerNames = [
    userSnap.data()?.displayName,
    userSnap.data()?.verifiedName,
    userSnap.data()?.firstName,
    pubSnap.data()?.publicName,
    pubSnap.data()?.shortName,
  ].filter(Boolean);

  const rawText = extractPdfText(buf);
  const sanitizedText = stripPii(rawText, ownerNames);
  const { analysisStatus, summary } = await analyzeQualifications(sanitizedText);

  const now = FieldValue.serverTimestamp();
  const batch = db.batch();
  // Private doc: never readable by any client (firestore.rules: allow read, write: if false)
  batch.set(db.collection("helperCvs").doc(uid), {
    uid,
    fileName,
    sizeBytes: buf.length,
    pdfBase64: b64,
    sanitizedText: sanitizedText.slice(0, 6000),
    summary,
    analysisStatus,
    consent: true,
    consentAt: now,
    updatedAt: now,
  });
  // Safe owner-only metadata doc: no raw PDF, no raw text, no PII
  batch.set(db.collection("helperCvMeta").doc(uid), {
    uid,
    hasCv: true,
    fileName,
    sizeBytes: buf.length,
    analysisStatus,
    skillsCount: summary.skills.length,
    consentAt: now,
    updatedAt: now,
  });
  await batch.commit();

  return {
    ok: true,
    hasCv: true,
    fileName,
    sizeBytes: buf.length,
    analysisStatus,
    skillsCount: summary.skills.length,
  };
}

export async function getCvStatusForUser(db, uid) {
  const snap = await db.collection("helperCvMeta").doc(uid).get();
  if (!snap.exists) return { hasCv: false };
  const d = snap.data();
  return {
    hasCv: Boolean(d.hasCv),
    fileName: d.fileName || "cv.pdf",
    sizeBytes: d.sizeBytes || 0,
    analysisStatus: d.analysisStatus || "pending_ai_key",
    skillsCount: d.skillsCount || 0,
  };
}

export async function deleteCvForUser(db, uid) {
  const batch = db.batch();
  batch.delete(db.collection("helperCvs").doc(uid));
  batch.delete(db.collection("helperCvMeta").doc(uid));
  await batch.commit();
  return { ok: true, hasCv: false };
}
