import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { Clock } from '../src/common/clock';
import { AppModule } from '../src/app.module';

describe('Orders API (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Clock)
      .useValue({ now: () => new Date('2026-12-12T15:00:00Z') }) // Saturday: market closed
      .compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.init();
  });

  afterAll(() => app.close());

  const body = {
    userId: 'partner-user-1',
    side: 'BUY',
    amount: 100,
    portfolio: [
      { symbol: 'AAPL', weight: 60 },
      { symbol: 'TSLA', weight: 40 },
    ],
  };

  it('POST /orders/split splits the amount and schedules for next open', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/orders').send(body).expect(201);
    expect(res.body.items.map((i: any) => [i.symbol, i.amount, i.price, i.quantity])).toEqual([
      ['AAPL', '60.00', '100', '0.600'],
      ['TSLA', '40.00', '100', '0.400'],
    ]);
    expect(res.body.executeAt).toBe('2026-12-14T14:30:00.000Z');
    expect(res.body.executeImmediately).toBe(false);
    expect(res.headers.location).toBe(`/api/v1/orders/${res.body.id}`);
    expect(res.headers['x-response-time-ms']).toMatch(/^\d+\.\d{2}$/);
  });

  it('prefers a partner-supplied price over the fixed $100 and supports SELL', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .send({
        ...body,
        side: 'SELL',
        portfolio: [
          { symbol: 'AAPL', weight: 60, price: 150 },
          { symbol: 'TSLA', weight: 40 },
        ],
      })
      .expect(201);
    expect(res.body.side).toBe('SELL');
    expect(res.body.items[0]).toMatchObject({ price: '150', priceSource: 'PARTNER', quantity: '0.400' });
    expect(res.body.items[1]).toMatchObject({ price: '100', priceSource: 'DEFAULT' });
  });

  it('is idempotent with an Idempotency-Key (201 then 200, same id; 409 on payload change)', async () => {
    const send = (b: object) =>
      request(app.getHttpServer()).post('/api/v1/orders').set('Idempotency-Key', 'abc-123').send(b);
    const first = await send({ ...body, userId: 'idem' }).expect(201);
    const again = await send({ ...body, userId: 'idem' }).expect(200);
    expect(again.body.id).toBe(first.body.id);
    await send({ ...body, userId: 'idem', amount: 5 }).expect(409);
  });

  it.each([
    ['missing userId', { ...body, userId: undefined }],
    ['missing side', { ...body, side: undefined }],
    ['invalid side', { ...body, side: 'HOLD' }],
    ['zero partner price', { ...body, portfolio: [{ symbol: 'AAPL', weight: 100, price: 0 }] }],
    ['negative partner price', { ...body, portfolio: [{ symbol: 'AAPL', weight: 100, price: -1 }] }],
    ['string partner price', { ...body, portfolio: [{ symbol: 'AAPL', weight: 100, price: '10' }] }],
    ['non-numeric amount', { ...body, amount: '100' }],
    ['zero amount', { ...body, amount: 0 }],
    ['negative amount', { ...body, amount: -5 }],
    ['3 decimal places', { ...body, amount: 10.001 }],
    ['empty portfolio', { ...body, portfolio: [] }],
    ['bad ticker', { ...body, portfolio: [{ symbol: '12$', weight: 100 }] }],
    ['weight > 100', { ...body, portfolio: [{ symbol: 'AAPL', weight: 101 }] }],
    ['weights not summing to 100', { ...body, portfolio: [{ symbol: 'AAPL', weight: 50 }] }],
    [
      'duplicate symbols',
      {
        ...body,
        portfolio: [
          { symbol: 'AAPL', weight: 50 },
          { symbol: 'AAPL', weight: 50 },
        ],
      },
    ],
    ['unexpected field', { ...body, extra: true }],
  ])('POST /orders/split rejects %s with 400', async (_n, payload) => {
    await request(app.getHttpServer()).post('/api/v1/orders').send(payload).expect(400);
  });

  it('returns 422 when the amount is too small for the configured quantity precision', async () => {
    // $0.01 at $100/share = 0.0001 shares, below the default 3 decimal places
    await request(app.getHttpServer())
      .post('/api/v1/orders')
      .send({ ...body, amount: 0.01, portfolio: [{ symbol: 'AAPL', weight: 100 }] })
      .expect(422);
  });

  it('GET /orders lists history for a user, newest first, with paging', async () => {
    const user = 'history-user';
    for (const amount of [10, 20, 30]) {
      await request(app.getHttpServer())
        .post('/api/v1/orders')
        .send({ ...body, userId: user, amount })
        .expect(201);
    }
    const res = await request(app.getHttpServer()).get('/api/v1/orders').query({ userId: user, limit: 2 }).expect(200);
    expect(res.body.total).toBe(3);
    expect(res.body.data).toHaveLength(2);
    const sells = await request(app.getHttpServer())
      .get('/api/v1/orders')
      .query({ userId: user, side: 'SELL' })
      .expect(200);
    expect(sells.body.total).toBe(0);
    await request(app.getHttpServer()).get('/api/v1/orders').query({ side: 'HOLD' }).expect(400);
    await request(app.getHttpServer()).get('/api/v1/orders').query({ limit: 0 }).expect(400);
    await request(app.getHttpServer()).get('/api/v1/orders').query({ limit: 101 }).expect(400);
  });

  it('old verb-style route and unknown routes 404', async () => {
    await request(app.getHttpServer()).post('/api/v1/orders/split').send(body).expect(404);
    await request(app.getHttpServer()).get('/orders').expect(404);
  });

  it('GET /orders/:id returns the order, 404 if absent, 400 for a malformed id', async () => {
    const created = await request(app.getHttpServer()).post('/api/v1/orders').send(body).expect(201);
    await request(app.getHttpServer()).get(`/api/v1/orders/${created.body.id}`).expect(200);
    await request(app.getHttpServer()).get('/api/v1/orders/6f1c1f0e-8b5e-4e0a-9d3b-0d3b6a3f5c11').expect(404);
    await request(app.getHttpServer()).get('/api/v1/orders/not-a-uuid').expect(400);
  });

  it('does not keep data across an application restart', async () => {
    const boot = async () => {
      const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
      const a = configureApp(m.createNestApplication());
      await a.init();
      return a;
    };
    const first = await boot();
    await request(first.getHttpServer())
      .post('/api/v1/orders')
      .send({ ...body, userId: 'restart-user' })
      .expect(201);
    expect(
      (await request(first.getHttpServer()).get('/api/v1/orders').query({ userId: 'restart-user' })).body.total,
    ).toBe(1);
    await first.close();

    const second = await boot();
    expect(
      (await request(second.getHttpServer()).get('/api/v1/orders').query({ userId: 'restart-user' })).body.total,
    ).toBe(0);
    await second.close();
  });
});
