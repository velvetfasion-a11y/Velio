/**
 * VE-27: one place for splitting a registered (BankID / ID document) name into parts, and for the
 * public "Förnamn E." format. Plain JavaScript so velio-api (stripe-api/lib/person-name.js) and the app
 * (src/lib/velio/person-name.ts re-exports this file) use exactly the same rule.
 *
 * Split rule: words are separated by whitespace. The first word is the first name, the last word is the
 * last name, and every word in between is a middle name. This is only a starting point: double surnames
 * ("Johansson Berg") and particles ("af Klint") come out wrong, so the person reviews and can correct
 * the three parts before they are saved.
 */

function wordsOf(value) {
  return String(value ?? "")
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/**
 * "Anna Maria Svensson" -> { firstName: "Anna", middleName: "Maria", lastName: "Svensson" }
 * "Karl-Johan af Klint" -> { firstName: "Karl-Johan", middleName: "af", lastName: "Klint" }
 * "Anna" -> { firstName: "Anna", middleName: "", lastName: "" }
 */
export function splitRegisteredName(fullName) {
  const words = wordsOf(fullName);
  if (words.length === 0) return { firstName: "", middleName: "", lastName: "" };
  if (words.length === 1) return { firstName: words[0], middleName: "", lastName: "" };
  return { firstName: words[0], middleName: words.slice(1, -1).join(" "), lastName: words[words.length - 1] };
}

/**
 * All given names (first name + middle names) as one string, used to tell whether a typed first name
 * carries middle names that belong in the separate middle-name field.
 */
export function givenNamesPart(fullName) {
  const { firstName, middleName } = splitRegisteredName(fullName);
  return [firstName, middleName].filter(Boolean).join(" ");
}

function capital(letter) {
  return letter.toLocaleUpperCase("sv-SE");
}

/**
 * The name other people see: first name + first letter of the last name, e.g. "Julia R.".
 * - formatPublicName("Julia", "Rensé") -> "Julia R."
 * - formatPublicName("Anna Maria Svensson") -> "Anna S." (a full name is split with the rule above)
 * - formatPublicName("Anna S.") -> "Anna S." (already public: unchanged)
 * - one word -> that word. Empty -> "".
 * Never includes a middle name.
 */
export function formatPublicName(first, last) {
  if (last !== undefined && last !== null) {
    const firstWords = wordsOf(first);
    const lastWords = wordsOf(last);
    if (!firstWords.length) return "";
    const initial = lastWords.length ? lastWords[lastWords.length - 1].replace(/^[^\p{L}]+/u, "").charAt(0) : "";
    return initial && /\p{L}/u.test(initial) ? firstWords[0] + " " + capital(initial) + "." : firstWords[0];
  }
  const words = wordsOf(first);
  if (!words.length) return "";
  if (words.length === 1) return words[0];
  const tail = words[words.length - 1];
  if (words.length === 2 && /^\p{L}\.?$/u.test(tail)) return words[0] + " " + capital(tail.charAt(0)) + ".";
  return formatPublicName(words[0], tail);
}

/** Stripe gets first name and last name only. The middle name is never part of either. */
export function stripeNameFields(parts) {
  const firstName = wordsOf(parts?.firstName ?? parts?.givenName).join(" ");
  const lastName = wordsOf(parts?.lastName ?? parts?.surname).join(" ");
  return { given_name: firstName, surname: lastName };
}

/** Bank account holder: first name + last name, no middle name. */
export function accountHolderName(first, last) {
  return [wordsOf(first).join(" "), wordsOf(last).join(" ")].filter(Boolean).join(" ");
}

/**
 * Display name of a helper/provider card: a company keeps its company name, a private person is shown
 * as "Förnamn E." (formatPublicName). Used everywhere a provider name appears in the app.
 */
export function shownName(provider) {
  const name = String(provider?.name ?? "").trim();
  if (!name || provider?.sellerKind === "company") return name;
  return formatPublicName(name) || name;
}
