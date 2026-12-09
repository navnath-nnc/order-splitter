import Decimal from 'decimal.js';
import { PriceProvider } from './price-provider';

/**
 * PoC price source: every stock costs the same configured price ($100 by default).
 * Partner-supplied prices take priority over this in OrdersService.
 */
export class FixedPriceProvider implements PriceProvider {
  constructor(private readonly price: Decimal) {}

  async getPrices(symbols: string[]): Promise<Map<string, Decimal>> {
    return new Map(symbols.map((s) => [s, this.price]));
  }
}
