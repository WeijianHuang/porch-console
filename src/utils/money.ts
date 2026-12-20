import Decimal from 'decimal.js'

/** Amounts arrive as strings; format with fixed-point math, never floats (ADR-0004). */
export function formatCNY(value: string): string {
  const amount = new Decimal(value)
  if (!amount.isFinite()) throw new Error(`非法金额: ${value}`)
  return `¥${amount.toFixed(2)}`
}

export function isValidMoney(value: string): boolean {
  try {
    return new Decimal(value).isFinite()
  } catch {
    return false
  }
}

/** Line amount = unit price × quantity, rounded to the schema's 2 decimals.
 * Display only: the server snapshots the authoritative amount. */
export function lineAmount(unitPrice: string, quantity: number): string {
  return new Decimal(unitPrice).times(quantity).toFixed(2)
}

/** Sum of decimal strings; returns a 2-decimal string so callers never pass a
 * float to an endpoint that compares decimals exactly (design/03 §8 submit). */
export function sumAmounts(values: string[]): string {
  return values
    .reduce((total, value) => total.plus(new Decimal(value)), new Decimal(0))
    .toFixed(2)
}

/** Fixed-point subtraction clamped at zero, for the payable-after-rounding
 * figure (ADR-0033). A rounding larger than the subtotal can never produce a
 * negative payable. */
export function subtractAmount(minuend: string, subtrahend: string): string {
  const result = new Decimal(minuend).minus(new Decimal(subtrahend))
  return (result.isNegative() ? new Decimal(0) : result).toFixed(2)
}

/** Compare two decimal strings for exact equality (combined-payment total vs
 * payable). Never use JS `===` on money strings from different computations. */
export function amountsEqual(a: string, b: string): boolean {
  return new Decimal(a).equals(new Decimal(b))
}
