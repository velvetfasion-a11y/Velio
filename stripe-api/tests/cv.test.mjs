import test from "node:test";
import assert from "node:assert/strict";
import { extractPdfText, stripPii } from "../lib/cv.js";

test("stripPii removes emails, phones, personnummer, birthdates, postal codes, streets, and owner names", () => {
  const raw =
    "Julia Rupertsson, 19950728-1234, född 1995-07-28. E-post: julia@example.se, Tel: +46 70 123 45 67, Brommagatan 8, 872 30 Kramfors. Erfaren fotograf och redigering.";
  const clean = stripPii(raw, ["Julia Rupertsson"]);
  assert.ok(!clean.includes("julia@example.se"));
  assert.ok(!clean.includes("19950728"));
  assert.ok(!clean.includes("1995-07-28"));
  assert.ok(!clean.includes("070"));
  assert.ok(!clean.includes("123 45 67"));
  assert.ok(!clean.includes("Brommagatan 8"));
  assert.ok(!clean.includes("872 30"));
  assert.ok(!clean.toLowerCase().includes("julia"));
  assert.ok(!clean.toLowerCase().includes("rupertsson"));
  assert.ok(clean.includes("fotograf"));
  assert.ok(clean.includes("redigering"));
});

test("extractPdfText reads literal strings from a minimal PDF", () => {
  const fakePdf = Buffer.from("%PDF-1.4\n1 0 obj\n(Professionell fotograf med 5 ars erfarenhet)\nendobj\n%%EOF", "latin1");
  const text = extractPdfText(fakePdf);
  assert.ok(text.includes("Professionell fotograf"));
});
