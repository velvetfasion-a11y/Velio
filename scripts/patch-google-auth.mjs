// Makes "Fortsätt med Google" work inside the iOS app.
//
// Google blocks OAuth in embedded web views (disallowed_useragent), so firebase signInWithPopup /
// signInWithRedirect cannot work in the app. When running in the native shell this patches the
// compiled site (www/ only, never the website itself) so the Google button calls the native
// VelioGoogleAuth plugin (ASWebAuthenticationSession, see ios/App/App/VelioGoogleAuth.swift) and then
// signs the Firebase web SDK in with the returned Google ID token (signInWithCredential).
// In the app getAuth() also runs without Firebase's popup/redirect resolver: on iOS that resolver loads the
// gapi auth iframe from authDomain during auth initialisation, which never completes for a capacitor:// page and
// left every auth call (Google and e-post) waiting forever. Without it, auth uses IndexedDB/localStorage only.
// On the website nothing changes: the patched code falls back to signInWithPopup when the plugin is absent.
//
// The site ships as minified JS, so the patch finds the code by structure. Every step is asserted;
// if the site's bundle changes shape the build fails loudly instead of shipping a broken Google button.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function patchGoogleAuth(wwwDir) {
  const chunks = join(wwwDir, "_next", "static", "chunks");
  const files = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (n.endsWith(".js")) files.push(p);
    }
  };
  walk(chunks);

  // 1. firebase auth module: export the internal signInWithCredential as SIC.
  //    Found through signInWithEmailAndPassword, which is "return signInWithCredential(auth, EmailAuthProvider.credential(email, password))".
  const RX_SIC = /function \w+\(e,t,n\)\{return\(0,\w+\.xZ\)\(e\.app\)\?Promise\.reject\(\w+\(e\)\):(\w+)\(\(0,\w+\.Ku\)\(e\),\w+\.credential\(t,n\)\)\.catch/;
  const RX_EXPORTS = /\d+:\(\w,\w,\w\)=>\{(?:"use strict";)?\w\.d\(\w,\{/g;
  // 2. thin re-export module: 3885:(t,e,r)=>{"use strict";r.d(e,{HF:()=>n.Y,...
  const RX_REEXPORT = /(\{(?:"use strict";)?\w\.d\(\w,\{HF:\(\)=>(\w+)\.Y,)/;
  // 3. the Google sign-in function used by the site.
  const RX_GOOGLE = /let (\w)=new (\w+)\.HF;\1\.setCustomParameters\(\{prompt:"select_account"\}\);let (\w)=\(0,(\w+)\.firebaseAuth\)\(\);return\(0,\2\.df\)\(\3,\1\)\.then\(/g;

  // 4. getAuth(): initializeAuth(app, {popupRedirectResolver, persistence:[indexedDB, local, session]}).
  const RX_GETAUTH = /\(e,\{popupRedirectResolver:([\w$]+),persistence:\[([\w$]+),([\w$]+),([\w$]+)\]\}\)/;
  // 5. consumeRedirect(): getRedirectResult needs the resolver; there is never a redirect result in the app.
  const RX_REDIRECT = /let (\w)=await \(0,(\w+)\.Q4\)\(\(0,(\w+)\.firebaseAuth\)\(\)\);/g;
  const NATIVE = "(window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform())";

  // 6. e-post sign-in / sign-up: never leave the buttons disabled forever in the app.
  const RX_EMAIL = /"up"===e\?await \(0,(\w+)\.bk\)\((\w),(\w),(\w)\):await \(0,\1\.Ru\)\(\2,\3\)/g;
  let email = 0, photoTweak = 0;
  let sic = 0, reexport = 0, google = 0, getauth = 0, redirect = 0;
  for (const f of files) {
    let s = readFileSync(f, "utf8");
    let changed = false;

    const m = RX_SIC.exec(s);
    if (m && !s.includes("SIC:()=>" + m[1])) {
      let last = null, e;
      RX_EXPORTS.lastIndex = 0;
      while ((e = RX_EXPORTS.exec(s)) && e.index < m.index) last = e;
      if (!last) throw new Error("patch-google-auth: export table of the firebase auth module not found in " + f);
      const at = last.index + last[0].length;
      s = s.slice(0, at) + "SIC:()=>" + m[1] + "," + s.slice(at);
      sic++; changed = true;
    }

    if (RX_REEXPORT.test(s) && !/SIC:\(\)=>\w+\.SIC/.test(s)) {
      s = s.replace(RX_REEXPORT, (_, head, ns) => head + "SIC:()=>" + ns + ".SIC,");
      reexport++; changed = true;
    }

    s = s.replace(RX_GOOGLE, (_all, prov, fb, auth, site) => {
      google++; changed = true;
      return "let " + prov + "=new " + fb + ".HF;" + prov + '.setCustomParameters({prompt:"select_account"});let ' + auth + "=(0," + site + ".firebaseAuth)();" +
        "return(function(){var __c=window.Capacitor,__p=__c&&__c.isNativePlatform&&__c.isNativePlatform()&&__c.Plugins&&__c.Plugins.VelioGoogleAuth;" +
        "return __p?window.__velioTimeout(__p.signIn().catch(function(__x){if(__x&&__x.code==='CANCELLED')__x.code='auth/popup-closed-by-user';throw __x})" +
        ".then(function(__g){return(0," + fb + ".SIC)(" + auth + "," + fb + ".HF.credential(__g.idToken)).catch(function(__x){" +
        "if(__x&&__x.code==='auth/invalid-credential'){var __e=new Error('Google-kontot godk\\u00e4ndes inte av inloggningen. F\\u00f6rs\\u00f6k igen eller logga in med e-post.');__e.code='auth/google-rejected';throw __e}throw __x})}),90000)" +
        ":(0," + fb + ".df)(" + auth + "," + prov + ")})().then(";
    });

    s = s.replace(RX_GETAUTH, (_all, res, a, b, c) => {
      getauth++; changed = true;
      return "(e," + NATIVE + "?{persistence:[" + a + "," + b + "," + c + "]}:{popupRedirectResolver:" + res + ",persistence:[" + a + "," + b + "," + c + "]})";
    });
    s = s.replace(RX_REDIRECT, (_all, v, fb, site) => {
      redirect++; changed = true;
      return "let " + v + "=" + NATIVE + "?null:await (0," + fb + ".Q4)((0," + site + ".firebaseAuth)());";
    });

    s = s.replace(RX_EMAIL, (_all, m, a, b, c) => {
      email++; changed = true;
      return '"up"===e?await window.__velioTimeout((0,' + m + ".bk)(" + a + "," + b + "," + c + "),45000):await window.__velioTimeout((0," + m + ".Ru)(" + a + "," + b + "),45000)";
    });

    // Portfolio photos must stay under Firestore's 150 KB rule (photos/{uid}, isPhotoData): shrink them a bit more in the app.
    const small = s.replace(/720\/Math\.max\((\w)\.width,\1\.height\)/g, "640/Math.max($1.width,$1.height)").replace(/toDataURL\("image\/jpeg",\.72\)/g, 'toDataURL("image/jpeg",.6)');
    if (small !== s) { s = small; photoTweak++; changed = true; }

    if (changed) writeFileSync(f, s);
  }
  if (!google) throw new Error("patch-google-auth: Google sign-in code not found in the site bundle");
  if (!email) throw new Error("patch-google-auth: e-post sign-in call not found");
  if (!getauth) throw new Error("patch-google-auth: getAuth options not found");
  if (!redirect) throw new Error("patch-google-auth: getRedirectResult call not found");
  if (!sic || !reexport) throw new Error("patch-google-auth: firebase auth exports not found (sic=" + sic + ", reexport=" + reexport + ")");
  console.log("google auth patched: " + google + " sign-in function(s), " + sic + " auth module(s), " + reexport + " re-export(s), " + getauth + " getAuth, " + redirect + " redirect check(s), " + email + " e-post call(s), " + photoTweak + " photo-size tweak(s)");
}
