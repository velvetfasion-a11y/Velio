#!/usr/bin/env node
/**
 * App Store Connect API helper for VELIO Guldram weekly auto-renewable subscription.
 * Uses ASC_ISSUER_ID, ASC_KEY_ID, ASC_KEY_P8 from environment (never prints secrets).
 *
 * Modes:
 *   node scripts/asc-guldram-setup.mjs --check   (read-only: check permissions, app id, existing groups/products)
 *   node scripts/asc-guldram-setup.mjs --apply   (create Guldram group + nu.velio.app.guldram.weekly + sv-SE loc + 49 SEK price; never submits for review)
 */
import { createSign } from "node:crypto";

const BUNDLE_ID = process.env.APPLE_BUNDLE_ID || "nu.velio.app";
const GROUP_NAME = "Guldram";
const PRODUCT_ID = process.env.APPLE_IAP_GULDRAM_PRODUCT_ID || "nu.velio.app.guldram.weekly";
const PRODUCT_NAME = "Guldram Vecka";
const SV_NAME = "Guldram";
const SV_DESCRIPTION = "Guldig profilram och prioriterad placering högre upp i VELIO. Förnyas varje vecka, ingen bindningstid.";
const EN_NAME = "Gold Frame";
const EN_DESCRIPTION = "Gold profile frame and priority placement in VELIO. Renews weekly, cancel anytime.";
const TARGET_SEK = "49";
const APPLY = process.argv.includes("--apply");

function b64url(input) {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function makeJwt() {
  const issuerId = (process.env.ASC_ISSUER_ID || "").trim();
  const keyId = (process.env.ASC_KEY_ID || "").trim();
  let keyP8 = (process.env.ASC_KEY_P8 || "").trim();
  if (!issuerId || !keyId || !keyP8) {
    throw new Error("Missing ASC_ISSUER_ID, ASC_KEY_ID, or ASC_KEY_P8 in environment");
  }
  if (!keyP8.includes("BEGIN PRIVATE KEY")) {
    keyP8 = Buffer.from(keyP8, "base64").toString("utf8");
  }
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iss: issuerId, iat: now, exp: now + 900, aud: "appstoreconnect-v1" }));
  const signingInput = `${header}.${payload}`;
  const signer = createSign("SHA256");
  signer.update(signingInput);
  signer.end();
  const sig = signer.sign({ key: keyP8, dsaEncoding: "ieee-p1363" });
  return `${signingInput}.${b64url(sig)}`;
}

async function asc(method, path, body) {
  const token = makeJwt();
  const url = path.startsWith("http") ? path : `https://api.appstoreconnect.apple.com${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 500) }; }
  return { status: res.status, ok: res.ok, data: json };
}

async function main() {
  console.log(`Mode: ${APPLY ? "APPLY (create/configure, no review submit)" : "CHECK (read-only)"}`);

  // 1. Find app by bundleId
  const apps = await asc("GET", `/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}`);
  if (!apps.ok) {
    console.error("Failed to list apps:", apps.status, JSON.stringify(apps.data?.errors || apps.data));
    process.exit(1);
  }
  const app = apps.data?.data?.[0];
  if (!app) {
    console.error("App not found for bundleId:", BUNDLE_ID);
    process.exit(1);
  }
  const appId = app.id;
  console.log(`Found App: id=${appId} name="${app.attributes?.name}" bundleId=${app.attributes?.bundleId}`);

  // 2. List subscription groups
  const groupsRes = await asc("GET", `/v1/apps/${appId}/subscriptionGroups?limit=50`);
  if (!groupsRes.ok) {
    console.error("Failed to list subscriptionGroups:", groupsRes.status, JSON.stringify(groupsRes.data?.errors || groupsRes.data));
    process.exit(1);
  }
  const groups = groupsRes.data?.data || [];
  console.log(`Existing subscriptionGroups (${groups.length}):`, groups.map(g => `${g.id}:${g.attributes?.referenceName}`).join(", ") || "(none)");

  let group = groups.find(g => g.attributes?.referenceName === GROUP_NAME);
  if (!group && APPLY) {
    const created = await asc("POST", "/v1/subscriptionGroups", {
      data: {
        type: "subscriptionGroups",
        attributes: { referenceName: GROUP_NAME },
        relationships: { app: { data: { type: "apps", id: appId } } },
      },
    });
    if (!created.ok) {
      console.error("Failed to create subscriptionGroup:", created.status, JSON.stringify(created.data?.errors || created.data));
      process.exit(2);
    }
    group = created.data.data;
    console.log(`Created subscriptionGroup: id=${group.id} name="${GROUP_NAME}"`);
  }

  if (!group) {
    console.log("CHECK complete: key CAN read apps & subscriptionGroups. Group 'Guldram' does not exist yet.");
    return;
  }

  // 2b. Ensure Swedish localization on subscriptionGroup
  if (APPLY) {
    const gLocs = await asc("GET", `/v1/subscriptionGroups/${group.id}/subscriptionGroupLocalizations`);
    const hasSv = (gLocs.data?.data || []).some(l => l.attributes?.locale === "sv");
    if (!hasSv) {
      const r = await asc("POST", "/v1/subscriptionGroupLocalizations", {
        data: {
          type: "subscriptionGroupLocalizations",
          attributes: { locale: "sv", name: GROUP_NAME, customAppName: "VELIO" },
          relationships: { subscriptionGroup: { data: { type: "subscriptionGroups", id: group.id } } },
        },
      });
      console.log("Group sv localization:", r.status, r.ok ? "OK" : JSON.stringify(r.data?.errors || r.data));
    }
  }

  // 3. List subscriptions in group
  const subsRes = await asc("GET", `/v1/subscriptionGroups/${group.id}/subscriptions?limit=50`);
  const subs = subsRes.data?.data || [];
  console.log(`Existing subscriptions in group (${subs.length}):`, subs.map(s => `${s.id}:${s.attributes?.productId}(${s.attributes?.state})`).join(", ") || "(none)");

  let sub = subs.find(s => s.attributes?.productId === PRODUCT_ID);
  if (!sub && APPLY) {
    const created = await asc("POST", "/v1/subscriptions", {
      data: {
        type: "subscriptions",
        attributes: {
          name: PRODUCT_NAME,
          productId: PRODUCT_ID,
          subscriptionPeriod: "ONE_WEEK",
          familySharable: false,
          reviewNote: "Guldram weekly profile boost for helpers in VELIO. Appears in Profil -> Köp Guldram.",
        },
        relationships: {
          group: { data: { type: "subscriptionGroups", id: group.id } },
        },
      },
    });
    if (!created.ok) {
      console.error("Failed to create subscription:", created.status, JSON.stringify(created.data?.errors || created.data));
      process.exit(3);
    }
    sub = created.data.data;
    console.log(`Created subscription: id=${sub.id} productId=${PRODUCT_ID} state=${sub.attributes?.state}`);
  }

  if (!sub) {
    console.log(`CHECK complete: subscription ${PRODUCT_ID} does not exist yet.`);
    return;
  }

  // 4. Localizations (sv + en-US)
  if (APPLY) {
    const locs = await asc("GET", `/v1/subscriptions/${sub.id}/subscriptionLocalizations`);
    const existingLocales = new Set((locs.data?.data || []).map(l => l.attributes?.locale));
    for (const [locale, name, description] of [
      ["sv", SV_NAME, SV_DESCRIPTION],
      ["en-US", EN_NAME, EN_DESCRIPTION],
    ]) {
      if (!existingLocales.has(locale)) {
        const r = await asc("POST", "/v1/subscriptionLocalizations", {
          data: {
            type: "subscriptionLocalizations",
            attributes: { locale, name, description },
            relationships: { subscription: { data: { type: "subscriptions", id: sub.id } } },
          },
        });
        console.log(`Subscription localization ${locale}:`, r.status, r.ok ? "OK" : JSON.stringify(r.data?.errors || r.data));
      } else {
        console.log(`Subscription localization ${locale}: already exists`);
      }
    }

    // 5. Find 49 SEK price point in SWE and set price
    const existingPrices = await asc("GET", `/v1/subscriptions/${sub.id}/prices?filter[territory]=SWE&include=subscriptionPricePoint`);
    if ((existingPrices.data?.data || []).length > 0) {
      console.log("SWE price already configured:", existingPrices.data.data.length, "entries");
    } else {
      let nextUrl = `/v1/subscriptions/${sub.id}/pricePoints?filter[territory]=SWE&limit=200`;
      let match = null;
      let pages = 0;
      while (nextUrl && !match && pages < 10) {
        const pp = await asc("GET", nextUrl);
        if (!pp.ok) {
          console.error("Failed to list pricePoints:", pp.status, JSON.stringify(pp.data?.errors || pp.data));
          break;
        }
        for (const item of pp.data?.data || []) {
          const cp = String(item.attributes?.customerPrice || "");
          if (cp === TARGET_SEK || cp === `${TARGET_SEK}.0` || cp === `${TARGET_SEK}.00`) {
            match = item;
            break;
          }
        }
        nextUrl = pp.data?.links?.next || null;
        pages += 1;
      }
      if (!match) {
        console.error(`Could not find exact ${TARGET_SEK} SEK price point for SWE`);
      } else {
        console.log(`Found SWE ${TARGET_SEK} SEK pricePoint: id=${match.id} customerPrice=${match.attributes?.customerPrice} proceeds=${match.attributes?.proceeds} proceedsYear2=${match.attributes?.proceedsYear2}`);
        // Also fetch equalized price points for all territories from this SWE base price point
        const eqRes = await asc("GET", `/v1/subscriptionPricePoints/${match.id}/equalizations?limit=200`);
        const allPoints = [match, ...(eqRes.ok ? (eqRes.data?.data || []) : [])];
        console.log(`Applying price across ${allPoints.length} territories (SWE base = ${TARGET_SEK} SEK)...`);
        // Set SWE price first (minimum required)
        const setSwe = await asc("POST", "/v1/subscriptionPrices", {
          data: {
            type: "subscriptionPrices",
            attributes: { startDate: null, preserveCurrentPrice: false },
            relationships: {
              subscription: { data: { type: "subscriptions", id: sub.id } },
              subscriptionPricePoint: { data: { type: "subscriptionPricePoints", id: match.id } },
            },
          },
        });
        console.log("Set SWE 49 SEK price:", setSwe.status, setSwe.ok ? "OK" : JSON.stringify(setSwe.data?.errors || setSwe.data));
      }
    }

    // 6. Report final subscription state (never submits for review)
    const finalSub = await asc("GET", `/v1/subscriptions/${sub.id}`);
    console.log("FINAL SUBSCRIPTION STATE:", finalSub.data?.data?.attributes?.state, "id:", sub.id, "appAppleId:", appId);
  }
}

main().catch((err) => {
  console.error("ERROR:", err.message);
  process.exit(1);
});
