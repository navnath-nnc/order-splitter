import { ApiProperty } from '@nestjs/swagger';
import { OrderSide, PriceSource, SplitOrder, SplitOrderItem, SplitOrderStatus } from '../domain/split-order';
import { Page } from '../repository/orders.repository';

// OpenAPI-only response shapes: the domain types are interfaces, which Swagger cannot introspect.

export class SplitOrderItemResponse implements SplitOrderItem {
  @ApiProperty({ example: 'AAPL' })
  symbol: string;

  @ApiProperty({ example: '60', description: 'Portfolio weight in percent' })
  weight: string;

  @ApiProperty({ example: '60.00', description: 'USD allocated to this stock (2 dp)' })
  amount: string;

  @ApiProperty({ example: '100', description: 'Price per share used for the split' })
  price: string;

  @ApiProperty({ enum: ['PARTNER', 'DEFAULT'], example: 'DEFAULT' })
  priceSource: PriceSource;

  @ApiProperty({ example: '0.600', description: 'Shares to buy/sell, rounded down to the configured decimal places' })
  quantity: string;

  @ApiProperty({ example: '60.00', description: 'quantity x price, rounded down to 2 dp' })
  value: string;
}

export class SplitOrderResponse implements SplitOrder {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'user-123' })
  userId: string;

  @ApiProperty({ enum: OrderSide, example: OrderSide.BUY })
  side: OrderSide;

  @ApiProperty({ enum: ['USD'], example: 'USD' })
  currency: 'USD';

  @ApiProperty({ enum: SplitOrderStatus, example: SplitOrderStatus.PENDING_EXECUTION })
  status: SplitOrderStatus;

  @ApiProperty({ example: '100.00' })
  requestedAmount: string;

  @ApiProperty({ example: '0.00', description: 'Left over because quantities are rounded down' })
  unallocatedAmount: string;

  @ApiProperty({ type: () => [SplitOrderItemResponse] })
  items: SplitOrderItemResponse[];

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ format: 'date-time', description: 'When the orders should be executed (UTC)' })
  executeAt: string;

  @ApiProperty({ description: 'True when the market was open at submission time' })
  executeImmediately: boolean;
}

export class SplitOrderPageResponse implements Page<SplitOrder> {
  @ApiProperty({ type: () => [SplitOrderResponse] })
  data: SplitOrderResponse[];

  @ApiProperty({ example: 42 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;
}
