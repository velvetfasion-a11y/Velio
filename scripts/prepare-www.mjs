// Copies the static velio.nu export (repo root on this branch, published from main)
// into www/ for Capacitor, and turns on VELIO app mode in every HTML page.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { patchGoogleAuth } from "./patch-google-auth.mjs";

const root = resolve(import.meta.dirname, "..");
const out = join(root, "www");

// Not part of the web app (native project, tooling, repo metadata, GitHub Pages only files).
const EXCLUDE = new Set([
  ".git", ".gitignore", "node_modules", "www", "ios", "android", "assets", "scripts", "ci",
  "package.json", "package-lock.json", "capacitor.config.json", "README.md", "IOS.md", "CNAME",
]);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of readdirSync(root)) {
  if (EXCLUDE.has(name) || name.startsWith(".")) continue;
  cpSync(join(root, name), join(out, name), { recursive: true });
}

// The site enters app mode (data-velio="app") from localStorage "velio-entered" or
// display-mode: standalone. A WKWebView is neither, so set the flag before the
// site's own boot script runs. "velio-native" lets the site detect the iOS shell.
const NATIVE_CSS =
  // Full-bleed on every iPhone: the site caps its phone frame at 26.25rem (420px), which leaves white strips
  // on wider iPhones (Plus/Pro Max). Keep content below the status bar and the bottom bar above the home indicator.
  "html[data-velio-native]{background:#fff}" +
  "html[data-velio-native] .max-w-phone{max-width:none;padding-top:env(safe-area-inset-top);background-color:#fff}" +
  "html[data-velio-native] .max-w-phone header.sticky{padding-top:.5rem}" +
  "html[data-velio-native] .max-w-phone nav.absolute.bottom-3{bottom:max(.75rem,calc(env(safe-area-inset-bottom) - .25rem))}" +
  // The VELIO wordmark is Cormorant Garamond. Bundle it so the logo is crisp and correct from the first frame and offline
  // (Google Fonts alone gave a Georgia flash on launch and Georgia with no network). Same family name, so it just works.
  "@font-face{font-family:'Cormorant Garamond';font-style:normal;font-weight:500 700;font-display:block;src:url(/_velio-fonts/cormorant-garamond-latin.woff2) format('woff2')}" +
  // Letter-spacing adds a trailing gap after the last letter, which pushes a centered wordmark left. Pad the start with the same gap.
  "html[data-velio-native] [class*='tracking-[0.22em]'].font-serif{padding-left:.22em}" +
  "html[data-velio-native] [class*='tracking-[0.28em]'].font-serif{padding-left:.28em}" +
  "html[data-velio-native] [class*='tracking-[0.32em]'].font-serif{padding-left:.32em}" +
  "html[data-velio-native] .font-serif{-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}";
// App-only: route <input type="file"> clicks to the native photo picker (ios/App/App/VelioImagePicker.swift).
const IMAGE_PICKER_JS = "(function(){function toast(m){try{var t=document.createElement(\"div\");t.textContent=m;t.setAttribute(\"role\",\"alert\");t.style.cssText=\"position:fixed;left:16px;right:16px;top:calc(env(safe-area-inset-top) + 12px);z-index:2147483647;background:#111;color:#fff;padding:12px 14px;border-radius:14px;font:500 14px/1.35 -apple-system,system-ui,sans-serif;text-align:center\";document.body.appendChild(t);setTimeout(function(){t.remove()},5000)}catch(e){}}function toFile(im){var bin=atob(im.base64),u=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return new File([u],im.name||\"foto.jpg\",{type:im.type||\"image/jpeg\"})}document.addEventListener(\"click\",function(ev){var t=ev.target;if(!t||t.tagName!==\"INPUT\"||t.type!==\"file\")return;var c=window.Capacitor,p=c&&c.Plugins&&c.Plugins.VelioImagePicker;if(!p)return;ev.preventDefault();ev.stopPropagation();p.pick({multiple:!!t.multiple,limit:6}).then(function(r){var files=((r&&r.images)||[]).map(toFile);if(!files.length)return;var dt=new DataTransfer();files.forEach(function(f){dt.items.add(f)});t.files=dt.files;t.dispatchEvent(new Event(\"input\",{bubbles:true}));t.dispatchEvent(new Event(\"change\",{bubbles:true}))}).catch(function(e){if(e&&e.code===\"CANCELLED\")return;toast(\"Kunde inte l\\u00e4gga till bilden: \"+((e&&e.message)||\"ok\\u00e4nt fel\"))})},true);window.addEventListener(\"unhandledrejection\",function(e){var m=e&&e.reason&&e.reason.message;if(m===\"bild\"||m===\"Bilden kunde inte l\\u00e4sas\")toast(\"Bilden kunde inte l\\u00e4sas. Prova en annan bild.\")});})();";

const SNIPPET =
  '<script>(function(){var d=document.documentElement;d.setAttribute("data-velio","app");' +
  'd.setAttribute("data-velio-native","ios");try{localStorage.setItem("velio-entered","1")}catch(e){}' +
  // Used by patch-google-auth.mjs: rejects with a readable error instead of leaving sign-in buttons disabled forever.
  'window.__velioTimeout=function(p,ms){return Promise.race([p,new Promise(function(_r,j){setTimeout(function(){' +
  'var e=new Error("Inloggningen tog f\\u00f6r l\\u00e5ng tid. Kontrollera anslutningen och f\\u00f6rs\\u00f6k igen.");e.code="auth/timeout";j(e)},ms)})])};' +
  '})();<\/script>' +
  "<script>" + IMAGE_PICKER_JS.replace(/<\/script/gi, "<\\/script") + "<\/script>" +
  "<style>" + NATIVE_CSS + "</style>";

let pages = 0;
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!name.endsWith(".html")) continue;
    const html = readFileSync(p, "utf8");
    if (html.includes("data-velio-native")) continue;
    const i = html.indexOf("<head>");
    if (i === -1) continue;
    writeFileSync(p, html.slice(0, i + 6) + SNIPPET + html.slice(i + 6));
    pages++;
  }
};
walk(out);
mkdirSync(join(out, "_velio-fonts"), { recursive: true });
cpSync(join(root, "scripts", "fonts", "cormorant-garamond-latin.woff2"), join(out, "_velio-fonts", "cormorant-garamond-latin.woff2"));
patchGoogleAuth(out);
if (!readdirSync(out).includes("index.html")) throw new Error("www/index.html missing: static export not found");
console.log("www ready: " + pages + " HTML pages in app mode");
