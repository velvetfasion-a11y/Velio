// CI only: switch the App target to manual signing with the stored Apple Distribution
// certificate and App Store profile, so CI never creates a new certificate.
// Usage: node scripts/ci-manual-signing.mjs "<profile name>" <team id>
import { readFileSync, writeFileSync } from "node:fs";
const [profileName, team] = process.argv.slice(2);
if (!profileName || !team) { console.error("usage: ci-manual-signing.mjs <profile name> <team id>"); process.exit(1); }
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
if (patched < 1) { console.error("App target build settings not found"); process.exit(1); }
writeFileSync(file, s);
console.log("manual signing set on " + patched + " App configuration(s)");
