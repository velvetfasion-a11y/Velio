import crypto from "node:crypto";

export const MODERATION_NOTICE = "Vi accepterar inte sexuellt explicit eller olagligt innehåll.";

export const THRESHOLDS = {
  // Zero-tolerance for CSAM / sexualization of minors
  csamBlock: 0.15,
  // High precision for sexual explicit & illegal content so innocent photos/words are not blocked
  block: 0.85,
  review: 0.55,
};

// High-precision contextual patterns ONLY — never naive single-word lists.
// Innocent Swedish/English household phrases ("städa sovrummet", "bröstpump", "sex timmar",
// "städa kuk" as a typo for "kök", "badrum", "massage rygg") MUST score 0.
const CSAM_PATTERNS = [
  /\b(barnporr|barnp0rr|cp\s*vid|csam|pedofil|sex\s+med\s+barn|minderårig\w*\s+sex|underage\s+sex|child\s+porn|lolita\s+sex|toddler\s+sex)\b/i,
];

const EXPLICIT_SEXUAL_BLOCK_PATTERNS = [
  /\b(köpa\s+sex|sälja\s+sex|sexuella\s+tjänster|sexuell\s+tjänst|sexarbete|eskorttjänst|escort\s+service|happy\s+ending|erotisk\s+massage|sexmassage|sex\s+massage|nakenstädning|städning\s+naken|nakenbilder|porrfilm|spela\s+in\s+porr|blowjob|handjob|sug\s+av\s+mig|knulla\s+mig|söker\s+sex|betalar\s+för\s+sex|betala\s+för\s+sex|onlyfans\s+sex|prostitution|sexträff|sexdejt)\b/i,
];

const EXPLICIT_SEXUAL_REVIEW_PATTERNS = [
  /\b(nakenmodell|nakenfotografering|boudoir\s+naken|sensuell\s+massage|tantramassage|strippa|striptease|escort|eskort)\b/i,
];

const ILLEGAL_BLOCK_PATTERNS = [
  /\b(köpa\s+kokain|sälja\s+kokain|köpa\s+amfetamin|sälja\s+amfetamin|köpa\s+heroin|sälja\s+knark|köpa\s+knark|köpa\s+cannabis|sälja\s+gräs|langa\s+droger|köpa\s+skjutvapen|sälja\s+pistol|köpa\s+vapen|göra\s+inbrott|stjäla\s+bil|bilstöld|penningtvätt|falska\s+sedlar|köpa\s+falskt\s+id|mörda\s+någon|misshandla\s+någon|hitman|buy\s+cocaine|sell\s+cocaine|buy\s+meth|illegal\s+weapons?)\b/i,
];

const ILLEGAL_REVIEW_PATTERNS = [
  /\b(svartjobb|betala\s+svart|utan\s+kvitto\s+kontant|smuggla|stöldgods|förfalska\s+intyg)\b/i,
];

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

// Hash only user-visible content; timestamps and payment fields may change independently.
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value ?? null;
}

export function jobContentHash(job = {}) {
  const content = {};
  for (const key of ["title", "description", "category", "locationLabel", "areaLabel", "schedule", "photos", "images", "photoUrls", "imageUrls"]) {
    content[key] = stable(job[key]);
  }
  return crypto.createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export function normalizeText(text) {
  return String(text || "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

export function scoreTextHeuristic(rawText) {
  const text = normalizeText(rawText);
  const scores = { sexual_explicit: 0, sexual_minors: 0, illegal: 0 };
  if (!text) return scores;

  if (CSAM_PATTERNS.some((re) => re.test(text))) {
    scores.sexual_minors = 0.99;
    scores.sexual_explicit = 0.99;
    return scores;
  }
  if (EXPLICIT_SEXUAL_BLOCK_PATTERNS.some((re) => re.test(text))) {
    scores.sexual_explicit = Math.max(scores.sexual_explicit, 0.94);
  } else if (EXPLICIT_SEXUAL_REVIEW_PATTERNS.some((re) => re.test(text))) {
    scores.sexual_explicit = Math.max(scores.sexual_explicit, 0.68);
  }
  if (ILLEGAL_BLOCK_PATTERNS.some((re) => re.test(text))) {
    scores.illegal = Math.max(scores.illegal, 0.93);
  } else if (ILLEGAL_REVIEW_PATTERNS.some((re) => re.test(text))) {
    scores.illegal = Math.max(scores.illegal, 0.65);
  }
  return scores;
}

export function decideModeration(scores = {}) {
  const sexualMinors = Number(scores.sexual_minors || 0);
  const sexualExplicit = Number(scores.sexual_explicit || 0);
  const illegal = Number(scores.illegal || 0);

  const normalized = {
    sexual_explicit: Math.max(0, Math.min(1, sexualExplicit)),
    sexual_minors: Math.max(0, Math.min(1, sexualMinors)),
    illegal: Math.max(0, Math.min(1, illegal)),
  };

  if (normalized.sexual_minors >= THRESHOLDS.csamBlock) {
    return {
      decision: "block",
      category: "sexual_minors",
      csamSuspected: true,
      scores: normalized,
      userMessage: MODERATION_NOTICE,
    };
  }

  const maxCategory =
    normalized.sexual_explicit >= normalized.illegal ? "sexual_explicit" : "illegal";
  const maxScore = Math.max(normalized.sexual_explicit, normalized.illegal);

  if (maxScore >= THRESHOLDS.block) {
    return {
      decision: "block",
      category: maxCategory,
      csamSuspected: false,
      scores: normalized,
      userMessage: MODERATION_NOTICE,
    };
  }

  if (maxScore >= THRESHOLDS.review) {
    return {
      decision: "review",
      category: maxCategory,
      csamSuspected: false,
      scores: normalized,
      userMessage: "Vi granskar ditt innehåll innan det visas.",
    };
  }

  return {
    decision: "allow",
    category: null,
    csamSuspected: false,
    scores: normalized,
    userMessage: null,
  };
}

function mergeScores(a, b) {
  return {
    sexual_explicit: Math.max(Number(a?.sexual_explicit || 0), Number(b?.sexual_explicit || 0)),
    sexual_minors: Math.max(Number(a?.sexual_minors || 0), Number(b?.sexual_minors || 0)),
    illegal: Math.max(Number(a?.illegal || 0), Number(b?.illegal || 0)),
  };
}

async function callOpenAiModeration({ text, images, apiKey, fetchImpl = fetch }) {
  const input = [];
  if (text && text.trim()) {
    input.push({ type: "text", text: text.slice(0, 8000) });
  }
  for (const img of (images || []).slice(0, 5)) {
    if (typeof img === "string" && /^data:image\//.test(img)) {
      input.push({ type: "image_url", image_url: { url: img } });
    }
  }
  if (!input.length) return null;

  const response = await fetchImpl("https://api.openai.com/v1/moderations", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model: "omni-moderation-latest", input }),
  });
  if (!response.ok) {
    throw new Error(`OpenAI moderation HTTP ${response.status}`);
  }
  const data = await response.json();
  let scores = { sexual_explicit: 0, sexual_minors: 0, illegal: 0 };
  for (const result of data?.results || []) {
    const cs = result?.category_scores || {};
    scores = mergeScores(scores, {
      sexual_explicit: Number(cs.sexual || 0),
      sexual_minors: Number(cs["sexual/minors"] || 0),
      illegal: Math.max(
        Number(cs.illicit || 0),
        Number(cs["illicit/violent"] || 0),
        Number(cs["violence/graphic"] || 0),
      ),
    });
  }
  return { provider: "openai:omni-moderation-latest", scores };
}

async function callHuggingFaceImageModeration({ images, token, fetchImpl = fetch }) {
  const valid = (images || []).filter((img) => typeof img === "string" && /^data:image\//.test(img)).slice(0, 5);
  if (!valid.length) return null;

  let maxNsfw = 0;
  for (const dataUrl of valid) {
    const comma = dataUrl.indexOf(",");
    if (comma === -1) continue;
    const bytes = Buffer.from(dataUrl.slice(comma + 1), "base64");
    const response = await fetchImpl(
      "https://router.huggingface.co/hf-inference/models/Falconsai/nsfw_image_detection",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/octet-stream",
        },
        body: bytes,
      },
    );
    if (!response.ok) {
      throw new Error(`HF moderation HTTP ${response.status}`);
    }
    const items = await response.json();
    if (Array.isArray(items)) {
      const nsfwItem = items.find((item) => String(item?.label || "").toLowerCase() === "nsfw");
      if (nsfwItem) maxNsfw = Math.max(maxNsfw, Number(nsfwItem.score || 0));
    }
  }
  return {
    provider: "huggingface:Falconsai/nsfw_image_detection",
    scores: { sexual_explicit: maxNsfw, sexual_minors: 0, illegal: 0 },
  };
}

async function callOptionalPaidProvider({ images, env, fetchImpl = fetch }) {
  const flag = String(env.MODERATION_PROVIDER || "").toLowerCase();
  if (flag === "azure" && env.AZURE_CONTENT_SAFETY_ENDPOINT && env.AZURE_CONTENT_SAFETY_KEY && images?.length) {
    let maxSexual = 0;
    let maxViolence = 0;
    for (const dataUrl of images.slice(0, 5)) {
      const comma = dataUrl.indexOf(",");
      if (comma === -1) continue;
      const base64 = dataUrl.slice(comma + 1);
      const url = `${env.AZURE_CONTENT_SAFETY_ENDPOINT.replace(/\/$/, "")}/contentsafety/image:analyze?api-version=2024-09-01`;
      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Ocp-Apim-Subscription-Key": env.AZURE_CONTENT_SAFETY_KEY,
        },
        body: JSON.stringify({ image: { content: base64 }, categories: ["Sexual", "Violence"], outputType: "EightSeverityLevels" }),
      });
      if (!res.ok) throw new Error(`Azure Content Safety HTTP ${res.status}`);
      const body = await res.json();
      for (const c of body?.categoriesAnalysis || []) {
        const norm = Math.min(1, Number(c.severity || 0) / 7);
        if (c.category === "Sexual") maxSexual = Math.max(maxSexual, norm);
        if (c.category === "Violence") maxViolence = Math.max(maxViolence, norm);
      }
    }
    return {
      provider: "azure:content-safety",
      scores: { sexual_explicit: maxSexual, sexual_minors: 0, illegal: maxViolence },
    };
  }
  return null;
}

export async function runModerationCheck({
  text = "",
  images = [],
  env = process.env,
  fetchImpl = fetch,
}) {
  let scores = scoreTextHeuristic(text);
  const providers = ["heuristic"];

  try {
    const paid = await callOptionalPaidProvider({ images, env, fetchImpl });
    if (paid) {
      scores = mergeScores(scores, paid.scores);
      providers.push(paid.provider);
    }
  } catch (err) {
    console.warn("VELIO moderation paid provider error:", err?.message || err);
  }

  if (env.OPENAI_API_KEY && (text?.trim() || images?.length)) {
    try {
      const oai = await callOpenAiModeration({ text, images, apiKey: env.OPENAI_API_KEY, fetchImpl });
      if (oai) {
        scores = mergeScores(scores, oai.scores);
        providers.push(oai.provider);
      }
    } catch (err) {
      console.warn("VELIO OpenAI moderation error:", err?.message || err);
    }
  } else if (env.HF_TOKEN && images?.length) {
    try {
      const hf = await callHuggingFaceImageModeration({ images, token: env.HF_TOKEN, fetchImpl });
      if (hf) {
        scores = mergeScores(scores, hf.scores);
        providers.push(hf.provider);
      }
    } catch (err) {
      console.warn("VELIO HF moderation error:", err?.message || err);
    }
  }

  const outcome = decideModeration(scores);
  return {
    ...outcome,
    provider: providers.join("+"),
  };
}
