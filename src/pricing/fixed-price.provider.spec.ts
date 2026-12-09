import Decimal from 'decimal.js';
import { FixedPriceProvider } from './fixed-price.provider';

describe('FixedPriceProvider', () => {
  it('prices every symbol at the configured price', async () => {
    const prices = await new FixedPriceProvider(new Decimal(100)).getPrices(['AAPL', 'TSLA']);
    expect([...prices.entries()].map(([s, p]) => [s, p.toString()])).toEqual([
      ['AAPL', '100'],
      ['TSLA', '100'],
    ]);
  });

  it('returns an empty map for no symbols', async () => {
    expect((await new FixedPriceProvider(new Decimal(100)).getPrices([])).size).toBe(0);
  });
});
