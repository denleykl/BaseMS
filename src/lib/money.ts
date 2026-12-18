/**
 * Integer money. Amounts are whole numbers of minor units (or whole shillings for
 * `amountKes`); nothing here multiplies or divides by a fraction.
 */
export const MAX_INT32 = 2_147_483_647;

/** ISO 4217 exponents that differ from 2. */
const MINOR_UNIT_DIGITS: Readonly<Record<string, number>> = {
  BIF: 0, DJF: 0, GNF: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0,
  BHD: 3, JOD: 3, KWD: 3, OMR: 3, TND: 3,
};

export function minorUnitDigits(currency: string): number {
  return MINOR_UNIT_DIGITS[currency] ?? 2;
}

export function assertMoneyInteger(value: number): number {
  if (!Number.isSafeInteger(value)) throw new RangeError("Money must be a safe integer");
  return value;
}

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 250000 KES minor -> "KES 2,500.00" using string slicing only. */
export function formatMinor(amountMinor: number, currency: string): string {
  assertMoneyInteger(amountMinor);
  const digits = minorUnitDigits(currency);
  const sign = amountMinor < 0 ? "-" : "";
  const text = String(Math.abs(amountMinor)).padStart(digits + 1, "0");
  const whole = digits === 0 ? text : text.slice(0, -digits);
  const fraction = digits === 0 ? "" : `.${text.slice(-digits)}`;
  return `${sign}${currency} ${group(whole)}${fraction}`;
}

/** 2500 -> "KES 2,500" for whole-shilling fields. */
export function formatKes(amountKes: number): string {
  assertMoneyInteger(amountKes);
  return `${amountKes < 0 ? "-" : ""}KES ${group(String(Math.abs(amountKes)))}`;
}

/** Parses "2,500" style input. Returns null for anything that is not a non-negative whole number. */
export function parseWholeAmount(text: string): number | null {
  const cleaned = text.trim().replace(/,(?=\d{3}(?:\D|$))/g, "");
  if (!/^\d{1,10}$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return value <= MAX_INT32 ? value : null;
}
