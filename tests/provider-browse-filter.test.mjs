import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { excludeOwnProviders, isOwnProvider } from "../src/lib/velio/helper-avatar-privacy.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

const me = "uid-julia";
const ownBiz = { id: "biz-" + me, name: "Julia R." };
const ownUid = { id: me, name: "Julia R." };
const ownByOwner = { id: "listing-7", ownerUid: me, name: "Julia R." };
const velvet = { id: "velvet-1", name: "Velvet" };
const otherBiz = { id: "biz-someone-else", name: "Städ AB" };
const list = [ownBiz, velvet, ownUid, otherBiz, ownByOwner];

test("own helper is recognised by providerId biz-<uid>, bare uid and ownerUid", () => {
  const viewer = { accountId: me, loggedIn: true };
  assert.equal(isOwnProvider(ownBiz, viewer), true);
  assert.equal(isOwnProvider(ownUid, viewer), true);
  assert.equal(isOwnProvider(ownByOwner, viewer), true);
  assert.equal(isOwnProvider({ id: "x", uid: me }, viewer), true);
  assert.equal(isOwnProvider({ id: "y", userId: "biz-" + me }, viewer), true);
  assert.equal(isOwnProvider(velvet, viewer), false);
  assert.equal(isOwnProvider(otherBiz, viewer), false);
});

test("excludeOwnProviders removes only the signed-in person's own listings", () => {
  const kept = excludeOwnProviders(list, { accountId: me, loggedIn: true });
  assert.deepEqual(kept.map((item) => item.id), ["velvet-1", "biz-someone-else"]);
});

test("signed-out viewers keep every helper", () => {
  assert.deepEqual(excludeOwnProviders(list, { accountId: null, loggedIn: false }), list);
  assert.deepEqual(excludeOwnProviders(list, { accountId: null }), list);
  assert.deepEqual(excludeOwnProviders(list, { accountId: me, loggedIn: false }), list);
  assert.equal(isOwnProvider(ownBiz, { accountId: null }), false);
});

test("customer browse surfaces exclude the own profile; business and Min profil do not", () => {
  const home = read("src/components/velio/home.tsx");
  assert.match(home, /excludeOwnProviders\(directory, \{ accountId, loggedIn \}\)\s*\.filter/);
  assert.equal((home.match(/excludeOwnProviders\(directory/g) ?? []).length, 2, "Home list and search hits");
  const service = read("src/components/velio/service.tsx");
  assert.match(service, /list: excludeOwnProviders\(directory, \{ accountId, loggedIn \}\)/);
  assert.match(read("src/components/velio/profile.tsx"), /!isOwnProvider\(person, \{ accountId, loggedIn: true \}\)/);
  for (const file of ["src/components/velio/business-home.tsx", "src/components/velio/business-setup.tsx"]) {
    assert.doesNotMatch(read(file), /excludeOwnProviders|isOwnProvider/, file);
  }
});

test("customer helper cards show the work first and the helper name second", () => {
  const home = read("src/components/velio/home.tsx");
  assert.match(home, /font-bold text-\[#111111\]">\{trade\}<\/span>[\s\S]{0,200}text-\[#6B7280\]">\{name\}<\/span>/);
  assert.match(home, /block font-semibold">\{providerTradeNames\(provider\)/);
  const service = read("src/components/velio/service.tsx");
  assert.equal((service.match(/font-semibold">\{service\.name\}<\/span>/g) ?? []).length, 2, "list card and map preview card");
  assert.match(read("src/components/velio/map.tsx"), /providerTradeNames\(person\)\[0\][\s\S]{0,200}\{person\.name\}/);
});
