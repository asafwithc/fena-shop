import { describe, expect, it } from 'vitest';
import { applyBps, formatBps, formatMoney, percentToBps } from '../src/money';

describe('applyBps', () => {
  it('calculates exact percentages', () => {
    expect(applyBps(10_000, 2000)).toBe(2000); // 20% of £100.00
    expect(applyBps(0, 2300)).toBe(0);
  });

  it('rounds half up', () => {
    expect(applyBps(50, 2300)).toBe(12); // 11.5 → 12
    expect(applyBps(1666, 2000)).toBe(333); // 333.2 → 333
    expect(applyBps(1999, 2300)).toBe(460); // 459.77 → 460
    expect(applyBps(8999, 1250)).toBe(1125); // 1124.875 → 1125
  });

  it('rejects negative, fractional or unsafe inputs', () => {
    expect(() => applyBps(-1, 2000)).toThrow(RangeError);
    expect(() => applyBps(1.5, 2000)).toThrow(RangeError);
    expect(() => applyBps(100, 10_001)).toThrow(RangeError);
    expect(() => applyBps(Number.MAX_SAFE_INTEGER, 2000)).toThrow(RangeError);
  });
});

describe('percentToBps', () => {
  it('accepts numbers and Postgres numeric strings', () => {
    expect(percentToBps(20)).toBe(2000);
    expect(percentToBps(12.5)).toBe(1250);
    expect(percentToBps('12.50')).toBe(1250);
    expect(percentToBps(0.29)).toBe(29); // 0.29 * 100 is 28.999... in floating point
    expect(percentToBps(100)).toBe(10_000);
  });

  it('rejects out-of-range or over-precise values', () => {
    expect(() => percentToBps(0)).toThrow(RangeError);
    expect(() => percentToBps(100.01)).toThrow(RangeError);
    expect(() => percentToBps('abc')).toThrow(RangeError);
    expect(() => percentToBps(12.345)).toThrow(RangeError);
  });
});

describe('formatting', () => {
  it('formats money in each currency', () => {
    expect(formatMoney(49_900, 'GBP')).toBe('£499.00');
    expect(formatMoney(69_799, 'EUR')).toBe('€697.99');
  });

  it('formats basis points as a percentage', () => {
    expect(formatBps(1250)).toBe('12.5%');
    expect(formatBps(2000)).toBe('20%');
  });
});
