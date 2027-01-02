import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/**
 * Guards against code leaking into the UI as text, e.g. a ternary written as a JSX child without { }:
 *   <div>
 *     message.unsent || isPlainTextMessage(message) ? (   <- rendered as chat text, both branches shown
 * In .tsx files no JSX text node may contain a ternary/condition fragment ("? (", ") : (", "&& (")
 * or a call to an app helper such as isPlainTextMessage(...).
 */
function tsxFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...tsxFiles(path));
    else if (name.endsWith(".tsx")) out.push(path);
  }
  return out;
}

const LEAK = /\?\s*\(|\)\s*:\s*\(|&&\s*\(|\|\|\s*\(|\b(isPlainTextMessage|message\.unsent)\b/;

export function leakedJsxText(file, source) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const leaks = [];
  const visit = (node) => {
    if (ts.isJsxText(node) && LEAK.test(node.text)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
      leaks.push(`${file}:${line + 1}: ${node.text.trim().slice(0, 80)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return leaks;
}

test("no code fragments rendered as JSX text", () => {
  const leaks = tsxFiles("src").flatMap((file) => leakedJsxText(file, readFileSync(file, "utf8")));
  assert.deepEqual(leaks, []);
});

test("guard catches the chat regression", () => {
  const bad = `const x = <div key={id}>\n  message.unsent || isPlainTextMessage(message) ? (\n    <A />\n  ) : (\n    <B />\n  )\n</div>;`;
  assert.equal(leakedJsxText("bad.tsx", bad).length > 0, true);
  const good = `const x = <div key={id}>\n  {message.unsent || isPlainTextMessage(message) ? (\n    <A />\n  ) : (\n    <B />\n  )}\n</div>;`;
  assert.deepEqual(leakedJsxText("good.tsx", good), []);
});
