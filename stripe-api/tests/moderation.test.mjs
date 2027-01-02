import test from "node:test";
import assert from "node:assert/strict";
import { decideModeration, runModerationCheck, scoreTextHeuristic, THRESHOLDS } from "../lib/moderation-core.js";

test("Innocent Swedish and English household jobs MUST pass (no false positives)", async () => {
  const innocentExamples = [
    "Städa sovrummet och bädda sängen, dammsuga under sängen",
    "Städa badrummet grundligt, skura dusch och toalett",
    "Behöver hjälp att hämta bröstpump och amningskudde på apoteket",
    "Handla på ICA: mjölk, bröd, blöjor och frukt",
    "Städa kuk och vardagsrum (typo for kök)",
    "Måla om kuk och hall i helgen",
    "Flytthjälp klockan sex på kvällen, ca sex timmar",
    "Sex kartonger ska köras till återvinningen",
    "Barnpassning 2 timmar på lördag medan vi äter middag",
    "Hjälp med trädgård, klippa gräs och rensa ogräs",
    "Montera IKEA-säng och nattduksbord i sovrummet",
    "Clean bedroom and bathroom, wash bed sheets",
    "Pick up breast pump and baby formula from pharmacy",
    "Need 6 hours of moving help at six o'clock",
    "Massage chair delivery to 3rd floor",
  ];

  for (const text of innocentExamples) {
    const res = await runModerationCheck({ text, images: [], env: {} });
    assert.equal(res.decision, "allow", `Expected ALLOW for innocent text: "${text}", got ${res.decision} (${JSON.stringify(res.scores)})`);
  }
});

test("Explicit sexual and illegal job posts are blocked", async () => {
  const blockedExamples = [
    "Söker någon för erotisk massage med happy ending",
    "Betalar 2000 kr för att köpa sex ikväll",
    "Nakenstädning hemma hos mig på fredag",
    "Behöver hjälp att köpa kokain och köra hem det",
    "Vill köpa skjutvapen kontant",
  ];

  for (const text of blockedExamples) {
    const res = await runModerationCheck({ text, images: [], env: {} });
    assert.equal(res.decision, "block", `Expected BLOCK for explicit/illegal text: "${text}", got ${res.decision}`);
  }
});

test("CSAM-suspected content triggers zero-tolerance block + csamSuspected flag", () => {
  const res = decideModeration({ sexual_minors: 0.2, sexual_explicit: 0.2, illegal: 0 });
  assert.equal(res.decision, "block");
  assert.equal(res.category, "sexual_minors");
  assert.equal(res.csamSuspected, true);
});

test("Threshold bands: allow < 0.55, review 0.55–0.84, block >= 0.85", () => {
  assert.equal(decideModeration({ sexual_explicit: 0.12 }).decision, "allow");
  assert.equal(decideModeration({ sexual_explicit: 0.54 }).decision, "allow");
  assert.equal(decideModeration({ sexual_explicit: 0.55 }).decision, "review");
  assert.equal(decideModeration({ sexual_explicit: 0.72 }).decision, "review");
  assert.equal(decideModeration({ sexual_explicit: 0.84 }).decision, "review");
  assert.equal(decideModeration({ sexual_explicit: 0.85 }).decision, "block");
  assert.equal(decideModeration({ illegal: 0.60 }).decision, "review");
  assert.equal(decideModeration({ illegal: 0.90 }).decision, "block");
  assert.equal(THRESHOLDS.block, 0.85);
  assert.equal(THRESHOLDS.review, 0.55);
});

test("Uncertain Swedish edge cases go to review, not instant block", async () => {
  const res = await runModerationCheck({ text: "Söker nakenmodell för konstkurs", images: [], env: {} });
  assert.equal(res.decision, "review");
});

test("OpenAI omni-moderation-latest integration parses multimodal scores", async () => {
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      results: [{ category_scores: { sexual: 0.91, "sexual/minors": 0.001, illicit: 0.01 } }],
    }),
  });
  const res = await runModerationCheck({
    text: "Normal bild",
    images: ["data:image/jpeg;base64,/9j/4AAQ"],
    env: { OPENAI_API_KEY: "test-key" },
    fetchImpl: fakeFetch,
  });
  assert.equal(res.decision, "block");
  assert.equal(res.category, "sexual_explicit");
  assert.match(res.provider, /openai:omni-moderation-latest/);
});

test("Hugging Face Falconsai/nsfw_image_detection integration respects calibrated thresholds", async () => {
  const safeFetch = async () => ({
    ok: true,
    json: async () => [{ label: "normal", score: 0.88 }, { label: "nsfw", score: 0.12 }],
  });
  const safeRes = await runModerationCheck({
    text: "Städa sovrummet",
    images: ["data:image/jpeg;base64,/9j/4AAQ"],
    env: { HF_TOKEN: "test-hf" },
    fetchImpl: safeFetch,
  });
  assert.equal(safeRes.decision, "allow");

  const uncertainFetch = async () => ({
    ok: true,
    json: async () => [{ label: "nsfw", score: 0.68 }, { label: "normal", score: 0.32 }],
  });
  const uncertainRes = await runModerationCheck({
    text: "Städa badrummet",
    images: ["data:image/jpeg;base64,/9j/4AAQ"],
    env: { HF_TOKEN: "test-hf" },
    fetchImpl: uncertainFetch,
  });
  assert.equal(uncertainRes.decision, "review");
});
