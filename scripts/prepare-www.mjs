// Copies the static velio.nu export (repo root on this branch, published from main)
// into www/ for Capacitor, and turns on VELIO app mode in every HTML page.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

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
const SNIPPET =
  '<script>(function(){var d=document.documentElement;d.setAttribute("data-velio","app");' +
  'd.setAttribute("data-velio-native","ios");try{localStorage.setItem("velio-entered","1")}catch(e){}})();<\/script>';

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
if (!readdirSync(out).includes("index.html")) throw new Error("www/index.html missing: static export not found");
console.log("www ready: " + pages + " HTML pages in app mode");
