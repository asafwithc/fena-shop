import type { Currency } from './domain';

// All money is handled as integer minor units (pence / cents). Percentages are
// handled as integer basis points (1% = 100 bps). This keeps every calculation in
// exact integer arithmetic; floats are never used for money.

const BPS_PER_WHOLE = 10_000;

/** Largest amount an order may total. Matches the Postgres `integer` column limit. */
export const MAX_MINOR_AMOUNT = 2_147_483_647;

/**
 * Returns `amount × bps / 10000`, rounded half up (0.5 → 1).
 * Only for non-negative amounts, which is all this domain needs.
 */
export function applyBps(amountMinor: number, bps: number): number {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new RangeError(`amount must be a non-negative integer, got ${amountMinor}`);
  }
  if (!Number.isInteger(bps) || bps < 0 || bps > BPS_PER_WHOLE) {
    throw new RangeError(`bps must be an integer between 0 and 10000, got ${bps}`);
  }
  const scaled = amountMinor * bps;
  if (!Number.isSafeInteger(scaled)) {
    throw new RangeError('amount too large to calculate safely');
  }
  return Math.floor((scaled + BPS_PER_WHOLE / 2) / BPS_PER_WHOLE);
}

/**
 * Converts a percentage (e.g. 12.5, or "12.50" as Postgres returns numeric) to basis points.
 * Rejects values outside (0, 100] or with more than 2 decimal places.
 */
export function percentToBps(percentage: number | string): number {
  const value = typeof percentage === 'string' ? Number(percentage) : percentage;
  if (!Number.isFinite(value) || value <= 0 || value > 100) {
    throw new RangeError(`percentage must be greater than 0 and at most 100, got ${percentage}`);
  }
  const bps = Math.round(value * 100);
  if (Math.abs(value * 100 - bps) > 1e-6) {
    throw new RangeError(`percentage may have at most 2 decimal places, got ${percentage}`);
  }
  return bps;
}

/** Formats basis points for display, e.g. 1250 → "12.5%". */
export function formatBps(bps: number): string {
  return `${bps / 100}%`;
}

/** Formats minor units for display, e.g. (49900, 'GBP') → "£499.00". */
export function formatMoney(amountMinor: number, currency: Currency): string {
  return new Intl.NumberFormat(currency === 'GBP' ? 'en-GB' : 'en-IE', {
    style: 'currency',
    currency,
  }).format(amountMinor / 100);
}
