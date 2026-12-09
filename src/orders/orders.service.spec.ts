import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import Decimal from 'decimal.js';
import { Clock } from '../common/clock';
import { MarketCalendarService } from '../market/market-calendar.service';
import { FixedPriceProvider } from '../pricing/fixed-price.provider';
import { PriceProvider, UnknownSymbolError } from '../pricing/price-provider';
import { OrderConfig } from '../config/order-config';
import { OrderSide } from './domain/split-order';
import { SplitOrderRequestDto } from './dto/split-order.dto';
import { OrdersService } from './orders.service';
import { InMemoryOrdersRepository } from './repository/in-memory-orders.repository';

class FixedClock extends Clock {
  constructor(public current: Date) {
    super();
  }
  now() {
    return this.current;
  }
}

const OPEN = new Date('2026-12-09T15:00:00Z'); // Wed 10:00 ET
const CLOSED = new Date('2026-12-12T15:00:00Z'); // Saturday

const config = (over: Partial<OrderConfig> = {}): OrderConfig => ({
  quantityDecimalPlaces: 3,
  defaultPrice: new Decimal(100),
  ...over,
});

function build(opts: { config?: Partial<OrderConfig>; provider?: PriceProvider; now?: Date } = {}) {
  const cfg = config(opts.config);
  const provider: PriceProvider = opts.provider ?? new FixedPriceProvider(cfg.defaultPrice);
  jest.spyOn(provider, 'getPrices');
  const clock = new FixedClock(opts.now ?? OPEN);
  const repo = new InMemoryOrdersRepository();
  const service = new OrdersService(repo, provider, new MarketCalendarService(), clock, cfg);
  return { service, provider, clock, repo };
}

const req = (over: Partial<SplitOrderRequestDto> = {}): SplitOrderRequestDto => ({
  userId: 'u1',
  side: OrderSide.BUY,
  amount: 100,
  portfolio: [
    { symbol: 'AAPL', weight: 60 },
    { symbol: 'TSLA', weight: 40 },
  ],
  ...over,
});

const stubProvider = (impl: PriceProvider['getPrices']): PriceProvider => ({ getPrices: impl });

describe('OrdersService.split', () => {
  it('splits the example: $100 into 60/40 AAPL/TSLA at the fixed $100 price', async () => {
    const { order, replayed } = await build().service.split(req());

    expect(replayed).toBe(false);
    expect(order.side).toBe('BUY');
    expect(order.items).toEqual([
      {
        symbol: 'AAPL',
        weight: '60',
        amount: '60.00',
        price: '100',
        priceSource: 'DEFAULT',
        quantity: '0.600',
        value: '60.00',
      },
      {
        symbol: 'TSLA',
        weight: '40',
        amount: '40.00',
        price: '100',
        priceSource: 'DEFAULT',
        quantity: '0.400',
        value: '40.00',
      },
    ]);
    expect(order.requestedAmount).toBe('100.00');
    expect(order.unallocatedAmount).toBe('0.00');
    expect(order.status).toBe('PENDING_EXECUTION');
  });

  it('supports SELL orders with the same breakdown', async () => {
    const { order } = await build().service.split(req({ side: OrderSide.SELL }));
    expect(order.side).toBe('SELL');
    expect(order.items.map((i) => i.quantity)).toEqual(['0.600', '0.400']);
  });

  describe('price priority', () => {
    it('uses the partner price over the fixed price', async () => {
      const { order } = await build().service.split(
        req({
          portfolio: [
            { symbol: 'AAPL', weight: 60, price: 200 },
            { symbol: 'TSLA', weight: 40 },
          ],
        }),
      );
      expect(order.items[0]).toMatchObject({ price: '200', priceSource: 'PARTNER', quantity: '0.300' });
      expect(order.items[1]).toMatchObject({ price: '100', priceSource: 'DEFAULT', quantity: '0.400' });
    });

    it('only asks the provider for symbols the partner did not price', async () => {
      const { service, provider } = build();
      await service.split(
        req({
          portfolio: [
            { symbol: 'AAPL', weight: 60, price: 200 },
            { symbol: 'TSLA', weight: 40 },
          ],
        }),
      );
      expect(provider.getPrices).toHaveBeenCalledWith(['TSLA']);
    });

    it('does not call the provider at all when every holding is priced', async () => {
      const { service, provider } = build();
      await service.split(
        req({
          portfolio: [
            { symbol: 'AAPL', weight: 60, price: 50 },
            { symbol: 'TSLA', weight: 40, price: 25 },
          ],
        }),
      );
      expect(provider.getPrices).not.toHaveBeenCalled();
    });

    it('honours a configured default price', async () => {
      const { order } = await build({ config: { defaultPrice: new Decimal(50) } }).service.split(req());
      expect(order.items[0]).toMatchObject({ price: '50', quantity: '1.200' });
    });
  });

  describe('configurable quantity decimal places', () => {
    const single = (price: number, amount = 100) =>
      req({ amount, portfolio: [{ symbol: 'AAPL', weight: 100, price }] });

    it('rounds down to 3 decimal places by default', async () => {
      const { order } = await build().service.split(single(7));
      expect(order.items[0].quantity).toBe('14.285'); // 100/7 = 14.2857142857...
    });

    it('allows 7 decimal places when configured', async () => {
      const { order } = await build({ config: { quantityDecimalPlaces: 7 } }).service.split(single(7));
      expect(order.items[0].quantity).toBe('14.2857142');
    });

    it('supports whole shares only (0 decimal places)', async () => {
      const { order } = await build({ config: { quantityDecimalPlaces: 0 } }).service.split(single(7));
      expect(order.items[0].quantity).toBe('14');
      expect(order.unallocatedAmount).toBe('2.00');
    });

    it('pads quantities to the configured precision', async () => {
      const { order } = await build({ config: { quantityDecimalPlaces: 5 } }).service.split(req());
      expect(order.items.map((i) => i.quantity)).toEqual(['0.60000', '0.40000']);
    });

    it('rejects an amount that rounds to zero shares at the configured precision', async () => {
      const lowPrecision = build({ config: { quantityDecimalPlaces: 3 } });
      await expect(
        lowPrecision.service.split(req({ amount: 0.01, portfolio: [{ symbol: 'AAPL', weight: 100 }] })),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      // 0.01 / 100 = 0.0001 shares: representable once 4+ decimal places are allowed
      const highPrecision = build({ config: { quantityDecimalPlaces: 4 } });
      const { order } = await highPrecision.service.split(
        req({ amount: 0.01, portfolio: [{ symbol: 'AAPL', weight: 100 }] }),
      );
      expect(order.items[0].quantity).toBe('0.0001');
    });
  });

  it('executes immediately when the market is open', async () => {
    const { order } = await build().service.split(req());
    expect(order.executeImmediately).toBe(true);
    expect(order.executeAt).toBe(OPEN.toISOString());
  });

  it('schedules for the next open when the market is closed', async () => {
    const { order } = await build({ now: CLOSED }).service.split(req());
    expect(order.executeImmediately).toBe(false);
    expect(order.executeAt).toBe('2026-12-14T14:30:00.000Z');
  });

  it('rounds quantity down so value never exceeds the allocation, and reports the leftover', async () => {
    const { order } = await build().service.split(
      req({
        portfolio: [
          { symbol: 'AAPL', weight: 60, price: 190.5 },
          { symbol: 'TSLA', weight: 40, price: 245.3 },
        ],
      }),
    );
    expect(order.items[0].quantity).toBe('0.314'); // 60 / 190.5 = 0.31496...
    for (const i of order.items) expect(new Decimal(i.value).lte(i.amount)).toBe(true);
    const spent = order.items.reduce((a, i) => a.plus(i.value), new Decimal(0));
    expect(spent.plus(order.unallocatedAmount).toFixed(2)).toBe('100.00');
    expect(new Decimal(order.unallocatedAmount).gt(0)).toBe(true);
  });

  it('allocated amounts always sum to the requested amount (no lost cents)', async () => {
    const { order } = await build().service.split(
      req({
        portfolio: [
          { symbol: 'a', weight: 33.3333 },
          { symbol: 'b', weight: 33.3333 },
          { symbol: 'c', weight: 33.3334 },
        ],
      }),
    );
    const total = order.items.reduce((a, i) => a.plus(i.amount), new Decimal(0));
    expect(total.toFixed(2)).toBe('100.00');
  });

  it('normalises symbols to upper case', async () => {
    const { order } = await build().service.split(req({ portfolio: [{ symbol: 'aapl', weight: 100 }] }));
    expect(order.items[0].symbol).toBe('AAPL');
  });

  it('handles a single-holding portfolio', async () => {
    const { order } = await build().service.split(req({ portfolio: [{ symbol: 'AAPL', weight: 100 }] }));
    expect(order.items).toHaveLength(1);
    expect(order.items[0].amount).toBe('100.00');
  });

  describe('validation', () => {
    it.each([
      [
        'weights below 100',
        [
          { symbol: 'AAPL', weight: 60 },
          { symbol: 'TSLA', weight: 30 },
        ],
      ],
      [
        'weights above 100',
        [
          { symbol: 'AAPL', weight: 60 },
          { symbol: 'TSLA', weight: 50 },
        ],
      ],
    ])('rejects %s', async (_n, portfolio) => {
      await expect(build().service.split(req({ portfolio }))).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects duplicate symbols (case-insensitive)', async () => {
      await expect(
        build().service.split(
          req({
            portfolio: [
              { symbol: 'AAPL', weight: 50 },
              { symbol: 'aapl', weight: 50 },
            ],
          }),
        ),
      ).rejects.toThrow(/Duplicate symbol/);
    });

    it('accepts decimal weights that sum exactly to 100 (no float drift)', async () => {
      const portfolio = [
        { symbol: 'AAPL', weight: 33.3 },
        { symbol: 'TSLA', weight: 33.3 },
        { symbol: 'MSFT', weight: 33.4 },
      ];
      const { order } = await build().service.split(req({ portfolio }));
      expect(order.items).toHaveLength(3);
    });

    it('rejects an amount that leaves a holding with 0 cents', async () => {
      const portfolio = [
        { symbol: 'AAPL', weight: 99.99 },
        { symbol: 'TSLA', weight: 0.01 },
      ];
      await expect(build().service.split(req({ amount: 0.01, portfolio }))).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
    });
  });

  describe('price provider errors', () => {
    // The service logs provider failures; keep expected-error stacks out of the test output.
    beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation());
    afterEach(() => jest.restoreAllMocks());

    it('maps unknown symbols to 422', async () => {
      const provider = stubProvider(async (symbols) => {
        throw new UnknownSymbolError(symbols);
      });
      await expect(build({ provider }).service.split(req())).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('maps provider outages to 502', async () => {
      const provider = stubProvider(async () => {
        throw new Error('timeout');
      });
      await expect(build({ provider }).service.split(req())).rejects.toBeInstanceOf(BadGatewayException);
    });

    it.each(['0', '-5'])('maps an invalid provider quote (%s) to 502', async (bad) => {
      const provider = stubProvider(async (symbols) => new Map(symbols.map((s) => [s, new Decimal(bad)])));
      await expect(build({ provider }).service.split(req())).rejects.toBeInstanceOf(BadGatewayException);
    });

    it('maps a missing provider quote to 502', async () => {
      const provider = stubProvider(async () => new Map([['AAPL', new Decimal(100)]]));
      await expect(build({ provider }).service.split(req())).rejects.toBeInstanceOf(BadGatewayException);
    });

    it('does not persist anything when pricing fails', async () => {
      const provider = stubProvider(async () => {
        throw new Error('down');
      });
      const { service, repo } = build({ provider });
      await service.split(req()).catch(() => undefined);
      expect((await repo.find({ page: 1, limit: 10 })).total).toBe(0);
    });
  });

  describe('idempotency', () => {
    it('replays the original order for the same key and payload', async () => {
      const { service, provider } = build();
      const first = await service.split(req(), 'key-1');
      const second = await service.split(req(), 'key-1');
      expect(second.replayed).toBe(true);
      expect(second.order.id).toBe(first.order.id);
      expect(provider.getPrices).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['amount', { amount: 200 }],
      ['side', { side: OrderSide.SELL }],
      [
        'partner price',
        {
          portfolio: [
            { symbol: 'AAPL', weight: 60, price: 5 },
            { symbol: 'TSLA', weight: 40 },
          ],
        },
      ],
    ])('returns 409 when the key is reused with a different %s', async (_n, change) => {
      const { service } = build();
      await service.split(req(), 'key-1');
      await expect(service.split(req(change), 'key-1')).rejects.toBeInstanceOf(ConflictException);
    });

    it('scopes keys per user', async () => {
      const { service } = build();
      const a = await service.split(req({ userId: 'a' }), 'k');
      const b = await service.split(req({ userId: 'b' }), 'k');
      expect(a.order.id).not.toBe(b.order.id);
    });

    it('creates a new order each time without a key', async () => {
      const { service } = build();
      const a = await service.split(req());
      const b = await service.split(req());
      expect(a.order.id).not.toBe(b.order.id);
    });

    it('rejects a concurrent retry with 409 while the first request is in flight', async () => {
      let resolvePrices!: (prices: Map<string, Decimal>) => void;
      const provider = stubProvider(() => new Promise((resolve) => (resolvePrices = resolve)));
      const { service, repo } = build({ provider });

      const first = service.split(req(), 'key-1');
      await expect(service.split(req(), 'key-1')).rejects.toThrow(/still being processed/);

      resolvePrices(
        new Map([
          ['AAPL', new Decimal(100)],
          ['TSLA', new Decimal(100)],
        ]),
      );
      await first;
      expect((await repo.find({ page: 1, limit: 10 })).total).toBe(1);
      expect((await service.split(req(), 'key-1')).replayed).toBe(true);
    });

    it('releases the key when the request fails so the client can retry', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      let fail = true;
      const provider = stubProvider(async (symbols) => {
        if (fail) throw new Error('down');
        return new Map(symbols.map((s) => [s, new Decimal(100)]));
      });
      const { service } = build({ provider });

      await expect(service.split(req(), 'key-1')).rejects.toBeInstanceOf(BadGatewayException);
      fail = false;
      const retry = await service.split(req(), 'key-1');
      expect(retry.replayed).toBe(false);
      jest.restoreAllMocks();
    });
  });
});

describe('OrdersService history', () => {
  it('lists newest first, filters by user and paginates', async () => {
    const { service, clock } = build();
    for (let i = 0; i < 3; i++) {
      clock.current = new Date(OPEN.getTime() + i * 1000);
      await service.split(req({ userId: 'u1', amount: 100 + i }));
    }
    await service.split(req({ userId: 'u2' }));

    const all = await service.list({ page: 1, limit: 20 });
    expect(all.total).toBe(4);

    const u1 = await service.list({ userId: 'u1', page: 1, limit: 2 });
    expect(u1.total).toBe(3);
    expect(u1.data.map((o) => o.requestedAmount)).toEqual(['102.00', '101.00']);

    const page2 = await service.list({ userId: 'u1', page: 2, limit: 2 });
    expect(page2.data.map((o) => o.requestedAmount)).toEqual(['100.00']);

    expect((await service.list({ userId: 'u1', page: 5, limit: 2 })).data).toEqual([]);
    expect((await service.list({ userId: 'nobody', page: 1, limit: 2 })).total).toBe(0);
  });

  it('keeps newest-first order for orders created in the same millisecond', async () => {
    const { service } = build();
    await service.split(req({ amount: 10 }));
    await service.split(req({ amount: 20 }));
    const page = await service.list({ page: 1, limit: 10 });
    expect(page.data.map((o) => o.requestedAmount)).toEqual(['20.00', '10.00']);
  });

  it('filters history by side', async () => {
    const { service } = build();
    await service.split(req({ side: OrderSide.BUY }));
    await service.split(req({ side: OrderSide.SELL }));
    const sells = await service.list({ side: OrderSide.SELL, page: 1, limit: 10 });
    expect(sells.total).toBe(1);
    expect(sells.data[0].side).toBe('SELL');
  });

  it('gets an order by id and 404s otherwise', async () => {
    const { service } = build();
    const { order } = await service.split(req());
    await expect(service.get(order.id)).resolves.toEqual(order);
    await expect(service.get('missing')).rejects.toBeInstanceOf(NotFoundException);
  });
});
