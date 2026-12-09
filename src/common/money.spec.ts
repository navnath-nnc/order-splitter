import Decimal from 'decimal.js';
import { allocateCents } from './money';

const d = (...n: number[]) => n.map((x) => new Decimal(x));

describe('allocateCents', () => {
  it('splits evenly when divisible', () => {
    expect(allocateCents(10000, d(60, 40))).toEqual([6000, 4000]);
  });

  it('always sums to the total (thirds of $1.00)', () => {
    const parts = allocateCents(100, d(33.3333, 33.3333, 33.3334));
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('gives the extra cent to the largest remainder', () => {
    expect(allocateCents(100, d(1, 1, 1))).toEqual([34, 33, 33]); // tie -> first wins
    expect(allocateCents(101, d(50, 50))).toEqual([51, 50]);
  });

  it('handles zero total', () => {
    expect(allocateCents(0, d(50, 50))).toEqual([0, 0]);
  });

  it('handles a single holding', () => {
    expect(allocateCents(12345, d(100))).toEqual([12345]);
  });

  it('is exact for many small weights', () => {
    const weights = Array.from({ length: 100 }, () => new Decimal(1));
    const parts = allocateCents(9999, weights);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(9999);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
  });

  it.each([
    [-1, d(100)],
    [1.5, d(100)],
    [100, []],
    [100, d(0, 0)],
    [100, d(-10, 110)],
  ])('rejects invalid input (%p, %p)', (total, weights) => {
    expect(() => allocateCents(total as number, weights as Decimal[])).toThrow(RangeError);
  });
});
