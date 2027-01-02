// Rebuilds the public "Om" text of a worker listing without the person's name.
// Pure function, used by scripts/migrate-om-text.mjs and tested in tests/ux-fixes.test.mjs.

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function unshoutWord(word) {
  const letters = word.replace(/[^\p{L}]/gu, "");
  if (letters.length > 1 && letters === letters.toLocaleUpperCase("sv-SE") && letters !== letters.toLocaleLowerCase("sv-SE")) {
    return word.charAt(0) + word.slice(1).toLocaleLowerCase("sv-SE");
  }
  return word;
}

/** "Kalle Persson" -> "Kalle P." */
export function shortOf(fullName) {
  const words = String(fullName || "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return unshoutWord(words[0] || "");
  const first = unshoutWord(words[0]);
  const initial = words[words.length - 1].replace(/^[^\p{L}]+/u, "").charAt(0).toLocaleUpperCase("sv-SE");
  return initial ? first + " " + initial + "." : first;
}

/** Public area for the text: the district/city before " · ", never "Din plats just nu" or a street address. */
export function publicWhere(serviceArea) {
  const head = String(serviceArea || "").split("·")[0].trim();
  if (!head || /din plats/i.test(head) || /\d/.test(head)) return "ditt område";
  return head;
}

const TEMPLATE = /^([\s\S]*?)\s+tar uppdrag (som privatperson )?inom ([\s\S]+?) kring ([\s\S]+?)\.\s*$/;

/**
 * desc: the stored description ("<first paragraph>\n\nPriser\n...").
 * names: full names of the account holder (legal/verified name, display names). Multi-word names are replaced by
 *   their short form; single first names are left alone (the first name is public anyway).
 */
export function rebuildOmText(desc, { names = [], serviceArea = "", kind = "private", companyName = "" } = {}) {
  const text = String(desc || "");
  const cut = text.indexOf("\n\n");
  let head = cut >= 0 ? text.slice(0, cut) : text;
  const tail = cut >= 0 ? text.slice(cut) : "";
  const match = TEMPLATE.exec(head);
  if (match) {
    const who = match[1].trim();
    const where = /din plats/i.test(match[4]) || /\d/.test(match[4]) ? publicWhere(serviceArea) : match[4].trim();
    const keepCompany = kind === "company" && companyName && who === companyName;
    head = keepCompany
      ? who + " tar uppdrag " + (match[2] || "") + "inom " + match[3] + " kring " + where + "."
      : "Tar uppdrag " + (match[2] || "") + "inom " + match[3] + " kring " + where + ".";
  }
  const full = [...new Set(names.map((name) => String(name || "").trim()).filter((name) => name.split(/\s+/).length >= 2))]
    .sort((a, b) => b.length - a.length);
  for (const name of full) {
    if (kind === "company" && name === companyName) continue;
    head = head.replace(new RegExp(escapeRegExp(name), "giu"), shortOf(name));
  }
  return head + tail;
}
