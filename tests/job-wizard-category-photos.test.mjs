import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  jobPhotosFromData,
  photosForNewJob,
  resolveJobWizardContext,
  resumedJobCategory,
} from "../src/lib/velio/job-wizard.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const home = read("src/components/velio/home.tsx");
const service = read("src/components/velio/service.tsx");
const store = read("src/lib/velio/store.ts");
const wizard = home.slice(home.indexOf("function JobSheet() {"), home.indexOf("function ReviewRow"));

test("a category page opens the wizard with that category and optional subservice", () => {
  assert.deepEqual(resolveJobWizardContext(undefined, { screen: "service", serviceId: "flytt" }), { serviceId: "flytt", subcategoryId: null });
  const catalog = JSON.parse(read("src/lib/velio/categories.json"));
  const flytt = catalog.categories.find((c) => c.id === "flytt");
  assert.ok(flytt.subcategories.some((s) => s.name === "Flytthjälp"));
  const sub = flytt.subcategories[0].id;
  assert.deepEqual(resolveJobWizardContext({ serviceId: "flytt", subcategoryId: sub }, { screen: "home", serviceId: "stad" }), { serviceId: "flytt", subcategoryId: sub });
});

test("the generic Hem entry starts empty even after browsing another category", () => {
  assert.deepEqual(resolveJobWizardContext({ serviceId: null }, { screen: "home", serviceId: "flytt" }), { serviceId: null, subcategoryId: null });
  assert.deepEqual(resolveJobWizardContext({ serviceId: null }, { screen: "service", serviceId: "flytt" }), { serviceId: null, subcategoryId: null });
  assert.deepEqual(resolveJobWizardContext(undefined, { screen: "home", serviceId: "flytt" }), { serviceId: null, subcategoryId: null });
  assert.deepEqual(resolveJobWizardContext({ serviceId: null, subcategoryId: "flytthjalp" }, { screen: "home", serviceId: null }), { serviceId: null, subcategoryId: null });
});

test("an old draft never overrides the current category", () => {
  const old = { serviceId: "stad", subcategoryId: "hemstad" };
  assert.deepEqual(resumedJobCategory({ serviceId: "flytt", subcategoryId: null }, old), { serviceId: "flytt", subcategoryId: null, sameCategory: false });
  assert.deepEqual(resumedJobCategory({ serviceId: "flytt", subcategoryId: null }, { serviceId: "flytt", subcategoryId: "barhjalp" }), { serviceId: "flytt", subcategoryId: "barhjalp", sameCategory: true });
  assert.deepEqual(resumedJobCategory({ serviceId: null }, old), { ...old, sameCategory: true });
  assert.deepEqual(resumedJobCategory({ serviceId: null }, { serviceId: null, subcategoryId: null }), { serviceId: null, subcategoryId: null, sameCategory: true });
});

test("the wizard starts from its entry context and requires a category", () => {
  assert.doesNotMatch(wizard, /useState<ServiceId>\("stad"\)/);
  assert.match(wizard, /state\.jobWizardContext/);
  assert.equal((wizard.match(/if \(!serviceId\)/g) || []).length, 2);
  assert.match(wizard, /disabled=\{\(step === 0 && !serviceId\)/);
  assert.match(wizard, /serviceById\(serviceId\)\?\.subcategories/);
  assert.match(store, /set\(\{ sheet, jobWizardContext: resolveJobWizardContext\(context,/);
  const persisted = store.slice(store.indexOf("partialize:"), store.indexOf("jobDraft: state.jobDraft") + 2000);
  assert.doesNotMatch(persisted.slice(0, persisted.indexOf("mapMode: state.mapMode")), /jobWizardContext/);
});

test("every create-job entry point passes its own context", () => {
  assert.match(home, /onClick=\{\(\) => setSheet\("job", \{ serviceId: null \}\)\}\s+className="velio-tap velio-nudge-parent vh-home-create"/);
  assert.doesNotMatch(home + service, /setSheet\("job"\)/);
  assert.match(service, /setSheet\("job", \{ serviceId: service\.id, subcategoryId: subId \}\)/);
  assert.equal((service.match(/onClick=\{createJob\}/g) || []).length, 3);
  assert.equal((home.match(/setSheet\("job", searchContext\)/g) || []).length, 3);
});

const photo = "data:image/jpeg;base64,AAAA";

test("job photos are optional, limited to five, and read from existing fields", () => {
  assert.deepEqual(photosForNewJob(undefined), []);
  assert.deepEqual(photosForNewJob([photo]), [photo]);
  assert.equal(photosForNewJob(Array(5).fill(photo)).length, 5);
  assert.throws(() => photosForNewJob(Array(6).fill(photo)));
  assert.throws(() => photosForNewJob(["data:image/svg+xml;base64,AAAA"]));
  assert.throws(() => photosForNewJob(["javascript:alert(1)"]));
  assert.deepEqual(jobPhotosFromData({ photos: [photo], images: ["https://example.com/a.jpg", "javascript:alert(1)"] }), [photo, "https://example.com/a.jpg"]);
  assert.deepEqual(jobPhotosFromData({}), []);
});

test("photos are saved on the job and shown to customers and helpers", () => {
  const cloud = read("src/lib/firebase/cloud.ts");
  assert.match(cloud, /if \(photos\.length\) payload\.photos = photos;/);
  assert.match(cloud, /jobPhotosFromData\(data\)/);
  assert.match(wizard, /<JobPhotoPicker /);
  assert.match(wizard, /step === 5[\s\S]*<JobPhotos photos=\{photos\} \/>/);
  const business = read("src/components/velio/business-home.tsx");
  assert.match(business, /<JobPhotos photos=\{job\.photos\} \/>/);
  assert.match(business, /job\.photos\?\.\[0\] \|\| jobImage/);
  const rules = read("firestore.rules");
  assert.match(rules, /'schedule', 'photos', 'budget'/);
  assert.match(rules, /isValidJobPhotos\(request\.resource\.data\.photos\)/);
});
