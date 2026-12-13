// Makes "Fortsätt med Google" work inside the iOS app.
//
// Google blocks OAuth in embedded web views (disallowed_useragent), so firebase signInWithPopup /
// signInWithRedirect cannot work in the app. When running in the native shell this patches the
// compiled site (www/ only, never the website itself) so the Google button calls the native
// VelioGoogleAuth plugin (ASWebAuthenticationSession, see ios/App/App/VelioGoogleAuth.swift) and then
// signs the Firebase web SDK in with the returned Google ID token (signInWithCredential).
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
  const RX_REEXPORT = /(\{"use strict";\w\.d\(\w,\{HF:\(\)=>(\w+)\.Y,)/;
  // 3. the Google sign-in function used by the site.
  const RX_GOOGLE = /let (\w)=new (\w+)\.HF;\1\.setCustomParameters\(\{prompt:"select_account"\}\);let (\w)=\(0,(\w+)\.firebaseAuth\)\(\);return\(0,\2\.df\)\(\3,\1\)\.then\(/g;

  let sic = 0, reexport = 0, google = 0;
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
        "return __p?__p.signIn().catch(function(__x){if(__x&&__x.code==='CANCELLED')__x.code='auth/popup-closed-by-user';throw __x})" +
        ".then(function(__g){return(0," + fb + ".SIC)(" + auth + "," + fb + ".HF.credential(__g.idToken))})" +
        ":(0," + fb + ".df)(" + auth + "," + prov + ")})().then(";
    });

    if (changed) writeFileSync(f, s);
  }
  if (!google) throw new Error("patch-google-auth: Google sign-in code not found in the site bundle");
  if (!sic || !reexport) throw new Error("patch-google-auth: firebase auth exports not found (sic=" + sic + ", reexport=" + reexport + ")");
  console.log("google auth patched: " + google + " sign-in function(s), " + sic + " auth module(s), " + reexport + " re-export(s)");
}
