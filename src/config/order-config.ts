import Decimal from 'decimal.js';

export const ORDER_CONFIG = Symbol('ORDER_CONFIG');

export interface OrderConfig {
  /** Max decimal places allowed on share quantities (e.g. 3 today, maybe 7 later). */
  quantityDecimalPlaces: number;
  /** Price applied to any stock the partner did not supply a price for. */
  defaultPrice: Decimal;
}

export const MAX_QUANTITY_DECIMAL_PLACES = 8;

/**
 * Reads configuration from the environment and fails fast on bad values:
 *   QUANTITY_DECIMAL_PLACES  integer 0..8   (default 3)
 *   DEFAULT_STOCK_PRICE      positive number (default 100)
 */
export function loadOrderConfig(env: Record<string, string | undefined> = process.env): OrderConfig {
  const rawDp = env.QUANTITY_DECIMAL_PLACES?.trim() || '3';
  if (!/^\d+$/.test(rawDp) || Number(rawDp) > MAX_QUANTITY_DECIMAL_PLACES) {
    throw new Error(
      `QUANTITY_DECIMAL_PLACES must be an integer between 0 and ${MAX_QUANTITY_DECIMAL_PLACES}, got "${rawDp}"`,
    );
  }

  const rawPrice = env.DEFAULT_STOCK_PRICE?.trim() || '100';
  let defaultPrice: Decimal;
  try {
    defaultPrice = new Decimal(rawPrice);
  } catch {
    throw new Error(`DEFAULT_STOCK_PRICE must be a positive number, got "${rawPrice}"`);
  }
  if (!defaultPrice.isFinite() || defaultPrice.lte(0)) {
    throw new Error(`DEFAULT_STOCK_PRICE must be a positive number, got "${rawPrice}"`);
  }

  return { quantityDecimalPlaces: Number(rawDp), defaultPrice };
}
