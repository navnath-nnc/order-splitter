export enum SplitOrderStatus {
  /** Computed and recorded; awaiting the scheduled execution time. */
  PENDING_EXECUTION = 'PENDING_EXECUTION',
}

export enum OrderSide {
  BUY = 'BUY',
  SELL = 'SELL',
}

export type PriceSource = 'PARTNER' | 'DEFAULT';

export interface SplitOrderItem {
  symbol: string;
  /** Portfolio weight in percent, e.g. "60". */
  weight: string;
  /** Dollar amount allocated to this symbol (2dp). */
  amount: string;
  /** Price per share used for the split. */
  price: string;
  /** PARTNER when the partner supplied the price, DEFAULT when the configured fixed price was used. */
  priceSource: PriceSource;
  /** Shares to buy/sell, rounded down to the configured number of decimal places so value never exceeds `amount`. */
  quantity: string;
  /** quantity * price, rounded down to 2dp. */
  value: string;
}

export interface SplitOrder {
  id: string;
  userId: string;
  side: OrderSide;
  currency: 'USD';
  status: SplitOrderStatus;
  requestedAmount: string;
  /** Amount left over because quantities are rounded down. */
  unallocatedAmount: string;
  items: SplitOrderItem[];
  createdAt: string;
  /** ISO timestamp (UTC) when the orders should be executed. */
  executeAt: string;
  /** True when executeAt equals the submission time (market was open). */
  executeImmediately: boolean;
}
