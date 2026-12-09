import { Injectable } from '@nestjs/common';
import { SplitOrder } from '../domain/split-order';
import { OrderQuery, OrdersRepository, Page, StoredIdempotency } from './orders.repository';

@Injectable()
export class InMemoryOrdersRepository implements OrdersRepository {
  private readonly orders = new Map<string, SplitOrder>();
  private readonly idempotency = new Map<string, StoredIdempotency>();

  async save(order: SplitOrder): Promise<void> {
    this.orders.set(order.id, order);
  }

  async findById(id: string): Promise<SplitOrder | undefined> {
    return this.orders.get(id);
  }

  async find({ userId, side, page, limit }: OrderQuery): Promise<Page<SplitOrder>> {
    // Reversed insertion order + stable sort: orders created in the same millisecond stay newest first.
    const matching = [...this.orders.values()]
      .reverse()
      .filter((o) => userId === undefined || o.userId === userId)
      .filter((o) => side === undefined || o.side === side)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const start = (page - 1) * limit;
    return { data: matching.slice(start, start + limit), total: matching.length, page, limit };
  }

  // Check-and-set runs synchronously, so it is atomic on the single-threaded event loop.
  async claimIdempotency(userId: string, key: string, fingerprint: string): Promise<StoredIdempotency | undefined> {
    const id = `${userId}:${key}`;
    const existing = this.idempotency.get(id);
    if (existing) return existing;
    this.idempotency.set(id, { fingerprint });
    return undefined;
  }

  async completeIdempotency(userId: string, key: string, orderId: string): Promise<void> {
    const record = this.idempotency.get(`${userId}:${key}`);
    if (record) record.orderId = orderId;
  }

  async releaseIdempotency(userId: string, key: string): Promise<void> {
    this.idempotency.delete(`${userId}:${key}`);
  }
}
