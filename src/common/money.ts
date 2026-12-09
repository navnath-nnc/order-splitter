import Decimal from 'decimal.js';

/**
 * Splits `totalCents` across `weights` so that the parts sum to exactly `totalCents`.
 * Uses the largest-remainder method: every part gets its floored share, then the
 * leftover cents go to the parts with the biggest fractional remainders (ties broken
 * by original order, so the result is deterministic).
 */
export function allocateCents(totalCents: number, weights: Decimal[]): number[] {
  if (!Number.isInteger(totalCents) || totalCents < 0) {
    throw new RangeError('totalCents must be a non-negative integer');
  }
  if (weights.length === 0) {
    throw new RangeError('weights must not be empty');
  }
  const weightSum = weights.reduce((acc, w) => acc.plus(w), new Decimal(0));
  if (weights.some((w) => w.isNegative()) || weightSum.isZero()) {
    throw new RangeError('weights must be non-negative and sum to more than zero');
  }

  const shares = weights.map((w, index) => {
    const exact = w.mul(totalCents).div(weightSum);
    const floored = exact.floor();
    return { index, floored: floored.toNumber(), remainder: exact.minus(floored) };
  });

  let leftover = totalCents - shares.reduce((acc, s) => acc + s.floored, 0);
  const byRemainder = [...shares].sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  for (const share of byRemainder) {
    if (leftover === 0) break;
    share.floored += 1;
    leftover -= 1;
  }
  return shares.map((s) => s.floored);
}

export const centsToDecimal = (cents: number): Decimal => new Decimal(cents).div(100);

export const toCents = (amount: Decimal): number => amount.mul(100).toNumber();
