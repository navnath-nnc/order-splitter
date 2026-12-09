import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import Decimal from 'decimal.js';
import { Clock } from '../common/clock';
import { allocateCents, centsToDecimal, toCents } from '../common/money';
import { ORDER_CONFIG, OrderConfig } from '../config/order-config';
import { MarketCalendarService } from '../market/market-calendar.service';
import { PRICE_PROVIDER, PriceProvider, PriceUnavailableError, UnknownSymbolError } from '../pricing/price-provider';
import { PriceSource, SplitOrder, SplitOrderItem, SplitOrderStatus } from './domain/split-order';
import { SplitOrderRequestDto } from './dto/split-order.dto';
import { ListOrdersQueryDto } from './dto/list-orders.dto';
import { ORDERS_REPOSITORY, OrdersRepository, Page } from './repository/orders.repository';

interface Holding {
  symbol: string;
  weight: Decimal;
  price?: Decimal;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @Inject(ORDERS_REPOSITORY) private readonly repository: OrdersRepository,
    @Inject(PRICE_PROVIDER) private readonly prices: PriceProvider,
    private readonly calendar: MarketCalendarService,
    private readonly clock: Clock,
    @Inject(ORDER_CONFIG) private readonly config: OrderConfig,
  ) {}

  /**
   * Splits `request.amount` across the model portfolio and records the result.
   * When an idempotency key is supplied, a retry with the same payload returns the
   * original order; the same key with a different payload, or while the first request
   * is still in flight, is rejected with 409.
   */
  async split(
    request: SplitOrderRequestDto,
    idempotencyKey?: string,
  ): Promise<{ order: SplitOrder; replayed: boolean }> {
    const holdings = this.normalisePortfolio(request);
    if (!idempotencyKey) return { order: await this.createOrder(request, holdings), replayed: false };

    const fingerprint = JSON.stringify({
      side: request.side,
      amount: request.amount,
      holdings: holdings.map((h) => ({ symbol: h.symbol, weight: h.weight.toString(), price: h.price?.toString() })),
    });
    // Claim the key before any async work so concurrent retries cannot both create an order.
    const existing = await this.repository.claimIdempotency(request.userId, idempotencyKey, fingerprint);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new ConflictException('Idempotency-Key was already used with a different request payload');
      }
      if (!existing.orderId) {
        throw new ConflictException('A request with this Idempotency-Key is still being processed; retry shortly');
      }
      const order = await this.repository.findById(existing.orderId);
      if (order) return { order, replayed: true };
    }

    try {
      const order = await this.createOrder(request, holdings);
      await this.repository.completeIdempotency(request.userId, idempotencyKey, order.id);
      return { order, replayed: false };
    } catch (err) {
      await this.repository.releaseIdempotency(request.userId, idempotencyKey);
      throw err;
    }
  }

  async list(query: ListOrdersQueryDto): Promise<Page<SplitOrder>> {
    return this.repository.find({ userId: query.userId, side: query.side, page: query.page, limit: query.limit });
  }

  async get(id: string): Promise<SplitOrder> {
    const order = await this.repository.findById(id);
    if (!order) throw new NotFoundException(`Order ${id} not found`);
    return order;
  }

  private async createOrder(request: SplitOrderRequestDto, holdings: Holding[]): Promise<SplitOrder> {
    const quotes = await this.resolvePrices(holdings);

    const totalCents = toCents(new Decimal(request.amount));
    const cents = allocateCents(
      totalCents,
      holdings.map((h) => h.weight),
    );

    const items = holdings.map((h, i): SplitOrderItem => {
      const amount = centsToDecimal(cents[i]);
      const { price, source } = quotes.get(h.symbol)!;
      const quantity = amount.div(price).toDecimalPlaces(this.config.quantityDecimalPlaces, Decimal.ROUND_DOWN);
      if (cents[i] === 0 || quantity.isZero()) {
        throw new UnprocessableEntityException(
          `Amount is too small to ${request.side.toLowerCase()} any ${h.symbol} at ${price.toString()} with ` +
            `${this.config.quantityDecimalPlaces} decimal place(s); increase the amount`,
        );
      }
      return {
        symbol: h.symbol,
        weight: h.weight.toString(),
        amount: amount.toFixed(2),
        price: price.toString(),
        priceSource: source,
        quantity: quantity.toFixed(this.config.quantityDecimalPlaces),
        value: quantity.mul(price).toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed(2),
      };
    });

    const spent = items.reduce((acc, i) => acc.plus(i.value), new Decimal(0));
    const now = this.clock.now();
    const executeAt = this.calendar.nextExecutionTime(now);

    const order: SplitOrder = {
      id: randomUUID(),
      userId: request.userId,
      side: request.side,
      currency: 'USD',
      status: SplitOrderStatus.PENDING_EXECUTION,
      requestedAmount: new Decimal(request.amount).toFixed(2),
      unallocatedAmount: new Decimal(request.amount).minus(spent).toFixed(2),
      items,
      createdAt: now.toISOString(),
      executeAt: executeAt.toISOString(),
      executeImmediately: executeAt.getTime() === now.getTime(),
    };

    await this.repository.save(order);
    return order;
  }

  /** Upper-cases symbols and validates the weights form a complete, duplicate-free portfolio. */
  private normalisePortfolio(request: SplitOrderRequestDto): Holding[] {
    const holdings = request.portfolio.map((h) => ({
      symbol: h.symbol.toUpperCase(),
      weight: new Decimal(String(h.weight)),
      price: h.price === undefined ? undefined : new Decimal(String(h.price)),
    }));

    const seen = new Set<string>();
    for (const { symbol } of holdings) {
      if (seen.has(symbol)) throw new BadRequestException(`Duplicate symbol in portfolio: ${symbol}`);
      seen.add(symbol);
    }

    const total = holdings.reduce((acc, h) => acc.plus(h.weight), new Decimal(0));
    if (!total.eq(100)) {
      throw new BadRequestException(`Portfolio weights must sum to 100 (received ${total.toString()})`);
    }
    return holdings;
  }

  /**
   * Partner-supplied prices win; the price provider (fixed $100 by default) is only
   * asked about symbols the partner did not price.
   */
  private async resolvePrices(holdings: Holding[]): Promise<Map<string, { price: Decimal; source: PriceSource }>> {
    const resolved = new Map<string, { price: Decimal; source: PriceSource }>();
    for (const h of holdings) {
      if (h.price) resolved.set(h.symbol, { price: h.price, source: 'PARTNER' });
    }

    const missing = holdings.filter((h) => !h.price).map((h) => h.symbol);
    if (missing.length === 0) return resolved;

    try {
      const quotes = await this.prices.getPrices(missing);
      for (const symbol of missing) {
        const price = quotes.get(symbol);
        if (!price || !price.isFinite() || price.lte(0)) {
          throw new PriceUnavailableError(`No valid price for ${symbol}`);
        }
        resolved.set(symbol, { price, source: 'DEFAULT' });
      }
      return resolved;
    } catch (err) {
      if (err instanceof UnknownSymbolError) throw new UnprocessableEntityException(err.message);
      this.logger.error('Price lookup failed', err instanceof Error ? err.stack : String(err));
      throw new BadGatewayException('Unable to retrieve market prices; please retry');
    }
  }
}
