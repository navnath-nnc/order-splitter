import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { API_PREFIX } from '../app.setup';
import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { SplitOrder } from './domain/split-order';
import { ListOrdersQueryDto } from './dto/list-orders.dto';
import { SplitOrderPageResponse, SplitOrderResponse } from './dto/split-order-response.dto';
import { SplitOrderRequestDto } from './dto/split-order.dto';
import { OrdersService } from './orders.service';
import { Page } from './repository/orders.repository';

@ApiTags('orders')
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /**
   * Creates an order: splits the amount across the model portfolio.
   * 201 + Location when created, 200 when an idempotent replay of an earlier request.
   */
  @Post()
  @ApiOperation({ summary: 'Create a BUY/SELL order split across a model portfolio' })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'Makes retries safe (scoped per userId)' })
  @ApiCreatedResponse({ description: 'Order created', type: SplitOrderResponse })
  @ApiOkResponse({ description: 'Idempotent replay of an earlier request', type: SplitOrderResponse })
  @ApiBadRequestResponse({ description: 'Invalid body, weights not summing to 100 or duplicate symbols' })
  @ApiConflictResponse({ description: 'Idempotency-Key reused with a different payload, or still in flight' })
  @ApiUnprocessableEntityResponse({ description: 'Amount too small for the configured quantity precision' })
  @ApiBadGatewayResponse({ description: 'Price provider unavailable' })
  async create(
    @Body() body: SplitOrderRequestDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SplitOrder> {
    const { order, replayed } = await this.orders.split(body, idempotencyKey?.trim() || undefined);
    res.status(replayed ? 200 : 201);
    res.location(`/${API_PREFIX}/orders/${order.id}`);
    return order;
  }

  /** Order history, newest first. */
  @Get()
  @ApiOperation({ summary: 'List historic orders (filter by userId/side, paginated)' })
  @ApiOkResponse({ type: SplitOrderPageResponse })
  list(@Query() query: ListOrdersQueryDto): Promise<Page<SplitOrder>> {
    return this.orders.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one order' })
  @ApiOkResponse({ type: SplitOrderResponse })
  @ApiNotFoundResponse({ description: 'Unknown order id' })
  @HttpCode(200)
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<SplitOrder> {
    return this.orders.get(id);
  }
}
