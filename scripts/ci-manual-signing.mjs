// CI only: switch the App target to manual signing with the stored Apple Distribution
// certificate and App Store profile, so CI never creates a new certificate.
// Also gates the Apple Pay entitlement (com.apple.developer.in-app-payments) on whether
// the installed provisioning profile actually authorizes merchant.nu.velio.app, so
// TestFlight builds succeed even before the merchant ID is linked in the Apple Developer Portal.
// Usage: node scripts/ci-manual-signing.mjs "<profile name>" <team id> [pp.plist]
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [profileName, team, profilePlistPath] = process.argv.slice(2);
if (!profileName || !team) {
  console.error("usage: ci-manual-signing.mjs <profile name> <team id> [pp.plist]");
  process.exit(1);
}

const file = "ios/App/App.xcodeproj/project.pbxproj";
let s = readFileSync(file, "utf8");
let patched = 0;
s = s.replace(/buildSettings = \{([^}]*?PRODUCT_BUNDLE_IDENTIFIER = nu\.velio\.app;[^}]*?)\};/g, (all, body) => {
  let b = body.replace(/\n\s*(CODE_SIGN_STYLE|CODE_SIGN_IDENTITY|"CODE_SIGN_IDENTITY\[sdk=iphoneos\*\]"|PROVISIONING_PROFILE_SPECIFIER|DEVELOPMENT_TEAM) = [^;]*;/g, "");
  b = b.replace(/\s*$/, "\n");
  b += "\t\t\t\tCODE_SIGN_STYLE = Manual;\n\t\t\t\tCODE_SIGN_IDENTITY = \"Apple Distribution\";\n\t\t\t\tDEVELOPMENT_TEAM = " + team + ";\n\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = \"" + profileName + "\";\n\t\t\t";
  patched++;
  return "buildSettings = {" + b + "};";
});
if (patched < 1) {
  console.error("App target build settings not found");
  process.exit(1);
}
writeFileSync(file, s);
console.log("manual signing set on " + patched + " App configuration(s)");

const MERCHANT_ID = "merchant.nu.velio.app";
if (profilePlistPath && existsSync(profilePlistPath)) {
  const plist = readFileSync(profilePlistPath, "utf8");
  const hasMerchant = plist.includes("<string>" + MERCHANT_ID + "</string>");
  if (hasMerchant) {
    console.log("Apple Pay entitlement active: provisioning profile authorizes " + MERCHANT_ID);
  } else {
    const entPath = "ios/App/App/App.entitlements";
    if (existsSync(entPath)) {
      const ent = readFileSync(entPath, "utf8");
      const stripped = ent.replace(/\s*<key>com\.apple\.developer\.in-app-payments<\/key>\s*<array>[\s\S]*?<\/array>/, "");
      writeFileSync(entPath, stripped);
    }
    const infoPath = "ios/App/App/Info.plist";
    if (existsSync(infoPath)) {
      const info = readFileSync(infoPath, "utf8");
      const cleared = info.replace(
        /<key>VelioApplePayMerchantID<\/key>\s*<string>[^<]*<\/string>/,
        "<key>VelioApplePayMerchantID</key>\n\t<string></string>"
      );
      writeFileSync(infoPath, cleared);
    }
    console.log("Apple Pay entitlement stripped for this CI build: provisioning profile does not yet list " + MERCHANT_ID);
  }
}
