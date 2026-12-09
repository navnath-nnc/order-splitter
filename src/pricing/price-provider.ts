import Decimal from 'decimal.js';

export const PRICE_PROVIDER = Symbol('PRICE_PROVIDER');

/** Raised when one or more symbols are not tradable / not known to the provider. */
export class UnknownSymbolError extends Error {
  constructor(public readonly symbols: string[]) {
    super(`Unknown symbol(s): ${symbols.join(', ')}`);
  }
}

/** Raised when the upstream quote source fails or returns unusable data. */
export class PriceUnavailableError extends Error {}

export interface PriceProvider {
  /** Latest price per symbol, in USD. Must reject with UnknownSymbolError / PriceUnavailableError. */
  getPrices(symbols: string[]): Promise<Map<string, Decimal>>;
}
