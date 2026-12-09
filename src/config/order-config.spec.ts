import { loadOrderConfig } from './order-config';

describe('loadOrderConfig', () => {
  it('defaults to 3 decimal places and a $100 price', () => {
    const c = loadOrderConfig({});
    expect(c.quantityDecimalPlaces).toBe(3);
    expect(c.defaultPrice.toString()).toBe('100');
  });

  it('reads overrides', () => {
    const c = loadOrderConfig({ QUANTITY_DECIMAL_PLACES: '7', DEFAULT_STOCK_PRICE: '12.5' });
    expect(c.quantityDecimalPlaces).toBe(7);
    expect(c.defaultPrice.toString()).toBe('12.5');
  });

  it('allows 0 decimal places (whole shares only)', () => {
    expect(loadOrderConfig({ QUANTITY_DECIMAL_PLACES: '0' }).quantityDecimalPlaces).toBe(0);
  });

  it.each(['-1', '1.5', 'abc', '9', ' x'])('rejects QUANTITY_DECIMAL_PLACES=%p', (v) => {
    expect(() => loadOrderConfig({ QUANTITY_DECIMAL_PLACES: v })).toThrow(/QUANTITY_DECIMAL_PLACES/);
  });

  it.each(['0', '-5', 'abc', 'Infinity'])('rejects DEFAULT_STOCK_PRICE=%p', (v) => {
    expect(() => loadOrderConfig({ DEFAULT_STOCK_PRICE: v })).toThrow(/DEFAULT_STOCK_PRICE/);
  });
});
