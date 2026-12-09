import { Module } from '@nestjs/common';
import { Clock, SystemClock } from '../common/clock';
import { MarketCalendarService } from '../market/market-calendar.service';
import { ORDER_CONFIG, OrderConfig, loadOrderConfig } from '../config/order-config';
import { FixedPriceProvider } from '../pricing/fixed-price.provider';
import { PRICE_PROVIDER } from '../pricing/price-provider';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { InMemoryOrdersRepository } from './repository/in-memory-orders.repository';
import { ORDERS_REPOSITORY } from './repository/orders.repository';

@Module({
  controllers: [OrdersController],
  providers: [
    OrdersService,
    MarketCalendarService,
    { provide: Clock, useClass: SystemClock },
    { provide: ORDER_CONFIG, useFactory: () => loadOrderConfig() },
    {
      provide: PRICE_PROVIDER,
      inject: [ORDER_CONFIG],
      useFactory: (config: OrderConfig) => new FixedPriceProvider(config.defaultPrice),
    },
    { provide: ORDERS_REPOSITORY, useClass: InMemoryOrdersRepository },
  ],
})
export class OrdersModule {}
