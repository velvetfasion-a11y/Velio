import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canShowHelperPhoto,
  isCompanyHelper,
  isHelperContacted,
  useSilhouetteAvatar,
} from "../src/lib/velio/helper-avatar-privacy.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

const individual = { id: "helper-1", name: "Julia R.", sellerKind: "private", title: "Privatperson", about: "Tar uppdrag som privatperson inom barnpassning." };
const misreadIndividual = { id: "helper-2", name: "Velvet", sellerKind: "company", title: "Velvet", about: "Personal och event." };
const company = { id: "biz-9", name: "Städ AB", sellerKind: "company", companyForm: "aktiebolag", title: "Städ AB" };

const empty = {
  accountId: "customer-1",
  chats: {},
  peers: {},
  conversationByProvider: {},
  bookings: [],
  posted: [],
  jobOffers: [],
};

test("uncontacted individual helper: photo hidden, dark silhouette on white", () => {
  assert.equal(isCompanyHelper(individual), false);
  assert.equal(canShowHelperPhoto(individual, empty), false);
  assert.equal(useSilhouetteAvatar(individual, empty, "data:image/jpeg;base64,abc"), true);
  // Letter-initial placeholder is replaced too.
  assert.equal(useSilhouetteAvatar(individual, empty, ""), true);
});

test("individual misread as company by the directory still hides the photo", () => {
  assert.equal(isCompanyHelper(misreadIndividual), false);
  assert.equal(canShowHelperPhoto(misreadIndividual, empty), false);
});

test("company with an explicit company form keeps its picture before contact", () => {
  assert.equal(isCompanyHelper(company), true);
  assert.equal(canShowHelperPhoto(company, empty), true);
  assert.equal(useSilhouetteAvatar(company, empty, ""), false);
});

test("opening an empty or placeholder chat does not count as contact", () => {
  const opened = { ...empty, chats: { "helper-1": [{ from: "system" }] }, conversationByProvider: { "helper-1": "c1" } };
  assert.equal(isHelperContacted("helper-1", opened), false);
  assert.equal(canShowHelperPhoto(individual, opened), false);
});

test("contacted individual helper (chat message) reveals the photo", () => {
  const sent = { ...empty, chats: { "helper-1": [{ from: "system" }, { from: "me" }] } };
  assert.equal(isHelperContacted("helper-1", sent), true);
  assert.equal(canShowHelperPhoto(individual, sent), true);
  assert.equal(useSilhouetteAvatar(individual, sent, "data:image/jpeg;base64,abc"), false);
  const received = { ...empty, chats: { "helper-1": [{ from: "them" }] } };
  assert.equal(canShowHelperPhoto(individual, received), true);
});

test("contacted via booking or accepted job reveals the photo", () => {
  const booked = { ...empty, bookings: [{ providerId: "helper-1" }] };
  assert.equal(canShowHelperPhoto(individual, booked), true);
  const job = { ...empty, posted: [{ ownerId: "customer-1", workerId: "helper-1" }] };
  assert.equal(canShowHelperPhoto(individual, job), true);
  const offer = { ...empty, jobOffers: [{ ownerId: "helper-1", jobOwnerId: "customer-1" }] };
  assert.equal(canShowHelperPhoto(individual, offer), true);
});

test("contacted individual without a photo falls back to the silhouette, not a letter", () => {
  const sent = { ...empty, chats: { "helper-1": [{ from: "me" }] } };
  assert.equal(useSilhouetteAvatar(individual, sent, ""), true);
});

test("the signed-in helper sees their own photo", () => {
  const own = { ...empty, accountId: "helper-1" };
  assert.equal(canShowHelperPhoto(individual, own), true);
  assert.equal(useSilhouetteAvatar(individual, own, "data:image/jpeg;base64,abc"), false);
  const ownBiz = { ...empty, accountId: "helper-1" };
  assert.equal(canShowHelperPhoto({ ...individual, id: "biz-helper-1" }, ownBiz), true);
});

test("avatar slots use the privacy component and the silhouette is dark on white", () => {
  const avatar = read("src/components/velio/helper-avatar.tsx");
  assert.match(avatar, /bg-white/);
  assert.match(avatar, /#111111/);
  assert.match(avatar, /border-\[#E5E7EB\]/);
  assert.match(avatar, /data-avatar="silhouette"/);
  for (const file of [
    "src/components/velio/home.tsx",
    "src/components/velio/service.tsx",
    "src/components/velio/profile.tsx",
    "src/components/velio/flows.tsx",
    "src/components/velio/chat-chrome.tsx",
  ]) {
    assert.match(read(file), /HelperAvatar|SilhouetteAvatar/, file);
  }
  const home = read("src/components/velio/home.tsx");
  assert.match(home, /top-\[3\.35rem\] right-3\.5/);
  assert.doesNotMatch(home, /absolute right-3\.5 bottom-3\.5 text-right/);
});
