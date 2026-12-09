import { OrderSide, SplitOrder } from '../domain/split-order';

export const ORDERS_REPOSITORY = Symbol('ORDERS_REPOSITORY');

export interface OrderQuery {
  userId?: string;
  side?: OrderSide;
  page: number;
  limit: number;
}

export interface Page<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
}

export interface StoredIdempotency {
  fingerprint: string;
  /** Unset while the first request with this key is still being processed. */
  orderId?: string;
}

/** Persistence port. Swap the in-memory adapter for PostgreSQL without touching the service. */
export interface OrdersRepository {
  save(order: SplitOrder): Promise<void>;
  findById(id: string): Promise<SplitOrder | undefined>;
  find(query: OrderQuery): Promise<Page<SplitOrder>>;
  /**
   * Atomically claims `key` for `userId`. Returns the existing record if the key was already
   * claimed, otherwise stores `{ fingerprint }` and returns undefined (a unique-index insert in SQL).
   */
  claimIdempotency(userId: string, key: string, fingerprint: string): Promise<StoredIdempotency | undefined>;
  completeIdempotency(userId: string, key: string, orderId: string): Promise<void>;
  /** Frees a claimed key when the request failed, so the client can retry. */
  releaseIdempotency(userId: string, key: string): Promise<void>;
}
