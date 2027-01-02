// Client copy of stripe-api/lib/se-bank-account.js (same clearing/account/IBAN checks, for inline validation on Ta ut pengar).
/**
 * Swedish bank account (clearing number + account number) -> SE IBAN, and IBAN validation.
 *
 * Source: Bankinfrastruktur i Sverige AB, "IBAN och svenskt nationellt kontonummer" (updated 2026-11-26),
 * https://www.bankinfrastruktur.se/framtidens-betalningsinfrastruktur/iban-och-svenskt-nationellt-kontonummer
 * The table maps each clearing range to an IBAN ID, an account type (1:1, 1:2, 2:1, 2:2, 2:3, 2:4) and a
 * conversion method (1-4). Stripe validates the resulting IBAN again, so this is a friendly first check.
 */

// [from, to, ibanId, type, variant, method]
const RANGES = [
  [1100, 1199, "300", 1, 1, 1], [1200, 1399, "120", 1, 1, 1], [1400, 2099, "300", 1, 2, 1],
  [2110, 2119, "211", 1, 2, 1], [2120, 2129, "212", 1, 1, 1], [2130, 2139, "213", 1, 1, 1],
  [2140, 2149, "214", 1, 2, 1], [2150, 2159, "215", 2, 4, 4], [2160, 2169, "216", 2, 4, 4],
  [2170, 2179, "217", 1, 1, 1], [2180, 2189, "218", 1, 1, 1], [2300, 2399, "230", 1, 2, 1],
  [2400, 2499, "120", 1, 1, 1], [3000, 3299, "300", 1, 1, 1], [3300, 3300, "300", 2, 1, 2],
  [3301, 3399, "300", 1, 1, 1], [3400, 3409, "902", 1, 1, 1], [3410, 3781, "300", 1, 1, 1],
  [3782, 3782, "300", 2, 1, 2], [3783, 3999, "300", 1, 1, 1], [4000, 4999, "300", 1, 2, 1],
  [5000, 5999, "500", 1, 1, 1], [6000, 6999, "600", 2, 2, 2], [7000, 7999, "800", 1, 1, 1],
  [8000, 8999, "800", 2, 3, 3], [9020, 9029, "902", 1, 2, 1], [9040, 9049, "904", 1, 2, 1],
  [9060, 9069, "902", 1, 1, 1], [9070, 9079, "907", 1, 1, 1], [9100, 9109, "910", 1, 2, 1],
  [9120, 9124, "500", 1, 1, 1], [9130, 9149, "500", 1, 1, 1], [9150, 9169, "915", 1, 2, 1],
  [9170, 9179, "917", 1, 1, 1], [9180, 9189, "918", 2, 1, 1], [9190, 9199, "919", 1, 2, 1],
  [9230, 9239, "923", 1, 1, 1], [9250, 9259, "925", 1, 1, 1], [9270, 9279, "927", 1, 1, 1],
  [9280, 9289, "928", 1, 1, 1], [9390, 9399, "939", 1, 2, 1], [9400, 9449, "940", 1, 1, 1],
  [9460, 9469, "946", 1, 1, 1], [9470, 9479, "947", 1, 2, 1], [9500, 9549, "950", 2, 3, 3],
  [9550, 9564, "955", 1, 2, 1], [9565, 9569, "955", 2, 4, 4], [9570, 9579, "957", 2, 1, 2],
  [9580, 9589, "958", 1, 1, 1], [9590, 9599, "959", 1, 2, 1], [9600, 9609, "960", 2, 4, 4],
  [9630, 9639, "963", 1, 1, 1], [9640, 9649, "964", 1, 2, 1], [9650, 9659, "965", 1, 2, 1],
  [9660, 9669, "966", 1, 2, 1], [9670, 9679, "967", 1, 2, 1], [9680, 9689, "968", 1, 1, 1],
  [9700, 9709, "970", 1, 2, 1], [9710, 9719, "971", 1, 2, 1], [9750, 9759, "975", 1, 2, 1],
  [9780, 9789, "978", 1, 2, 1], [9800, 9809, "980", 1, 2, 1], [9960, 9969, "950", 2, 3, 3],
];

export const BANK_ERRORS = {
  clearing: "Clearingnumret känns inte igen. Det är de fyra första siffrorna (fem för vissa Swedbank-konton).",
  account: "Kontonumret verkar inte stämma. Kontrollera siffrorna mot din bankapp.",
  iban: "IBAN-numret verkar inte stämma. Ett svenskt IBAN börjar med SE och har 24 tecken.",
  notSwedish: "Utbetalningar görs till ett svenskt bankkonto. Ange ett IBAN som börjar med SE.",
};

function bankError(message) {
  return Object.assign(new Error(message), { status: 400, field: "bank" });
}

const digits = (value) => String(value ?? "").replace(/[\s.\-]/g, "");

/** mod 11 with weights 1,2,..,10,1,2.. from the right (the Swedish "11-modul"). */
function mod11(number) {
  let sum = 0;
  for (let i = 0; i < number.length; i += 1) {
    const weight = (i % 10) + 1;
    sum += Number(number[number.length - 1 - i]) * weight;
  }
  return sum % 11 === 0;
}

/** Luhn ("10-modul"). */
function mod10(number) {
  let sum = 0;
  for (let i = 0; i < number.length; i += 1) {
    let d = Number(number[number.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export function findClearing(clearing4) {
  const n = Number(clearing4);
  return RANGES.find(([from, to]) => n >= from && n <= to) || null;
}

/** ISO 13616 check digits for a Swedish BBAN (IBAN ID + 17 digits). */
export function ibanCheckDigits(countryCode, bban) {
  const rearranged = (bban + countryCode + "00").toUpperCase().replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const ch of rearranged) rest = (rest * 10 + Number(ch)) % 97;
  return String(98 - rest).padStart(2, "0");
}

export function isValidIban(iban) {
  const value = String(iban || "").replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(value)) return false;
  const rearranged = (value.slice(4) + value.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const ch of rearranged) rest = (rest * 10 + Number(ch)) % 97;
  return rest === 1;
}

/**
 * Clearing + account -> { iban, last4 }. Throws a 400 with a Swedish message on bad input.
 * Checksums: type 1 and type 2:2 / 2:4 use mod 11, type 2:1 uses mod 10. Type 2:3 (Swedbank 8xxx,
 * Plusgirot) is only checked for length, because the banks say the check digit applies "som regel".
 */
export function swedishAccountToIban(clearingRaw, accountRaw) {
  const clearing = digits(clearingRaw);
  let account = digits(accountRaw);
  if (!/^\d{4,5}$/.test(clearing)) throw bankError(BANK_ERRORS.clearing);
  if (!/^\d{1,15}$/.test(account)) throw bankError(BANK_ERRORS.account);
  const range = findClearing(clearing.slice(0, 4));
  if (!range) throw bankError(BANK_ERRORS.clearing);
  const [, , ibanId, type, variant, method] = range;
  // Only Swedbank 8xxx-x has a fifth clearing digit.
  if (clearing.length === 5 && method !== 3) throw bankError(BANK_ERRORS.clearing);

  let bban17;
  if (type === 1) {
    account = account.replace(/^0+(?=\d{7}$)/, "");
    if (account.length < 7) account = account.padStart(7, "0");
    if (account.length !== 7) throw bankError(BANK_ERRORS.account);
    const weighed = variant === 1 ? clearing.slice(1, 4) + account : clearing.slice(0, 4) + account;
    if (!mod11(weighed)) throw bankError(BANK_ERRORS.account);
    bban17 = (clearing.slice(0, 4) + account).padStart(17, "0");
  } else if (variant === 1) {
    account = account.replace(/^0+(?=\d{10}$)/, "").padStart(10, "0");
    if (account.length !== 10 || !mod10(account)) throw bankError(BANK_ERRORS.account);
    bban17 = method === 1 ? (clearing.slice(0, 4) + account).padStart(17, "0") : account.padStart(17, "0");
  } else if (variant === 2) {
    account = account.replace(/^0+(?=\d{9}$)/, "").padStart(9, "0");
    if (account.length !== 9 || !mod11(account)) throw bankError(BANK_ERRORS.account);
    bban17 = account.padStart(17, "0");
  } else if (variant === 3) {
    account = account.replace(/^0+(?=\d{10}$)/, "");
    if (account.length < 6 || account.length > 10) throw bankError(BANK_ERRORS.account);
    bban17 = (clearing + account.padStart(10, "0")).padStart(17, "0");
  } else {
    account = account.replace(/^0+(?=\d{10}$)/, "").padStart(10, "0");
    if (account.length !== 10 || !mod11(account)) throw bankError(BANK_ERRORS.account);
    bban17 = (clearing.slice(0, 4) + account).padStart(17, "0");
  }
  if (bban17.length !== 17) throw bankError(BANK_ERRORS.account);
  const bban = ibanId + bban17;
  const iban = "SE" + ibanCheckDigits("SE", bban) + bban;
  return { iban, last4: iban.slice(-4) };
}

/** Accepts { iban } or { clearing, account }. Returns { iban, last4 } for a Swedish account. */
export function normalizeBankAccount(input = {}) {
  const ibanRaw = String(input.iban || "").replace(/\s/g, "").toUpperCase();
  if (ibanRaw) {
    if (!ibanRaw.startsWith("SE")) throw bankError(BANK_ERRORS.notSwedish);
    if (ibanRaw.length !== 24 || !isValidIban(ibanRaw)) throw bankError(BANK_ERRORS.iban);
    return { iban: ibanRaw, last4: ibanRaw.slice(-4) };
  }
  return swedishAccountToIban(input.clearing, input.account);
}
