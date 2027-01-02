import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("job sheet: the Adress card opens an inline choice and never leaves the sheet", () => {
  const flows = read("src/components/velio/flows.tsx");
  const book = flows.slice(flows.indexOf("export function BookSheet()"), flows.indexOf("export function RequestSheet()"));
  assert.doesNotMatch(book, /go\("addresses"\)/);
  assert.match(book, /data-testid="book-address"/);
  assert.match(book, /Använd min nuvarande plats/);
  assert.match(book, /Ange en annan adress/);
  assert.match(book, /Ändra/);
  assert.match(book, /aria-expanded=\{pickerOpen\}/);
});

test("back from the address page returns to a sheet that opened it", () => {
  const store = read("src/lib/velio/store.ts");
  assert.match(store, /sheetParked/);
  const back = store.slice(store.indexOf("goBack: () => {"), store.indexOf("goBack: () => {") + 600);
  assert.match(back, /sheet: restore/);
});

test("address page: no redundant helper text or subheadings", () => {
  const profile = read("src/components/velio/profile.tsx");
  assert.doesNotMatch(profile, /Spara hem, jobb eller en annan plats\./);
  assert.match(profile, /Använd min nuvarande plats/);
  assert.match(profile, /placeholder="Ange en annan adress"/);
});
