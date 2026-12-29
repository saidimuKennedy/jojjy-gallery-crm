/** ISO 4217 currency helpers shared by the CRM UI and API. No dependencies:
 *  the list and symbols come from the platform's Intl data. */

export const DEFAULT_CURRENCY = "USD";

/** Paystack settles in this currency. */
export const PAYMENT_CURRENCY = "KES";

/** The only currencies the store supports. KES is the Paystack settlement currency. */
export const CURRENCY_CODES: string[] = ["KES", "USD", "EUR"];

export function isCurrencyCode(value: unknown): value is string {
  return (
    typeof value === "string" && CURRENCY_CODES.includes(value.toUpperCase())
  );
}

export function currencyName(code: string): string {
  try {
    return (
      new Intl.DisplayNames(["en"], { type: "currency" }).of(code) ?? code
    );
  } catch {
    return code;
  }
}

/** Currency code → "KES — Kenyan Shilling" for dropdown labels. */
export function currencyLabel(code: string): string {
  const name = currencyName(code);
  return name === code ? code : `${code} — ${name}`;
}
