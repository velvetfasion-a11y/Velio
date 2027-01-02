// Types for the client copy of stripe-api/lib/se-bank-account.js.
export const BANK_ERRORS: { clearing: string; account: string; iban: string; notSwedish: string };
export function isValidIban(iban: string): boolean;
export function swedishAccountToIban(clearing: string, account: string): { iban: string; last4: string };
export function normalizeBankAccount(input?: { iban?: string; clearing?: string; account?: string }): { iban: string; last4: string };
