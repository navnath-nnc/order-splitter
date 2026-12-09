# Model Portfolio Order Splitter

A REST API that splits a BUY/SELL amount across a model portfolio and returns the dollar amount and share quantity per stock, when the orders should be executed, and the order history.

Built with Node.js, TypeScript (strict) and NestJS. Data is held in memory only and is lost on restart.

[![CI](https://github.com/navnath-nnc/order-splitter/actions/workflows/ci.yml/badge.svg)](https://github.com/navnath-nnc/order-splitter/actions/workflows/ci.yml)

## Contents

- [Overview](#overview)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [API reference](#api-reference)
- [Request examples](#request-examples)
- [Design](#design)
- [Assumptions](#assumptions)
- [Performance instrumentation](#performance-instrumentation)
- [Testing and code quality](#testing-and-code-quality)
- [Project structure](#project-structure)
- [Libraries and frameworks](#libraries-and-frameworks)
- [Production next steps](#production-next-steps)

## Overview

A robo-advisor partner sends a user's model portfolio (stocks and weights) and a total amount. The service responds with:

| Output | Description |
|---|---|
| Amount per stock | The total split by weight, in exact cents (always sums to the requested amount) |
| Shares per stock | `amount / price`, rounded down to the configured number of decimal places |
| When to execute | Now if the US market is open, otherwise the next session open (Mon-Fri, holidays skipped) |
| History | Every order is recorded and can be listed, filtered and paged |

Example: investing $100 in AAPL 60% / TSLA 40% at the fixed $100 price gives $60.00 = 0.600 AAPL and $40.00 = 0.400 TSLA.

## Quick start

Prerequisites: Node.js 20 or later (22 recommended) and npm.

```bash
npm install
npm run start:dev
```

| URL | Purpose |
|---|---|
| `http://localhost:3000/api/v1` | API base |
| `http://localhost:3000/docs` | Swagger UI |
| `http://localhost:3000/docs-json` | OpenAPI JSON |

Run with Docker instead:

```bash
docker build -t order-splitter .
docker run -p 3000:3000 order-splitter
```

### npm scripts

| Command | Purpose |
|---|---|
| `npm run start:dev` | Run in watch mode |
| `npm run build` / `npm run start:prod` | Compile to `dist/` and run it |
| `npm test` | Unit tests |
| `npm run test:e2e` | HTTP end-to-end tests |
| `npm run test:cov` | Unit tests with coverage report |
| `npm run lint` | ESLint |
| `npm run format` / `npm run format:check` | Prettier |

## Configuration

Set through environment variables (see [`.env.example`](.env.example)). Invalid values stop the app at startup.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `QUANTITY_DECIMAL_PLACES` | `3` | Max decimal places on share quantities (integer `0`–`8`) |
| `DEFAULT_STOCK_PRICE` | `100` | Fixed price for any stock the partner does not price |

```bash
# Allow up to 7 decimal places on quantities: a config change, not a code change
QUANTITY_DECIMAL_PLACES=7 npm run start:dev
```

## API reference

Resource-oriented and versioned under `/api/v1`. Money and quantities are returned as **strings** to avoid floating-point loss.

| Method | Path | Purpose | Success |
|---|---|---|---|
| `POST` | `/api/v1/orders` | Split a BUY/SELL amount across a model portfolio | `201` + `Location` (`200` on idempotent replay) |
| `GET` | `/api/v1/orders` | Order history, newest first | `200` |
| `GET` | `/api/v1/orders/{id}` | One order | `200` |

### `POST /api/v1/orders`

**Headers:** `Content-Type: application/json`, optional `Idempotency-Key` (makes retries safe, scoped per `userId`).

| Field | Type | Rules |
|---|---|---|
| `userId` | string | Required, 1–128 chars |
| `side` | `"BUY"` \| `"SELL"` | Required |
| `amount` | number (USD) | Required, `0.01`–`100,000,000`, max 2 decimals |
| `portfolio` | array (1–100) | Required, no duplicate symbols |
| `portfolio[].symbol` | string | Ticker such as `AAPL` or `BRK.B`, case-insensitive |
| `portfolio[].weight` | number (%) | `0 < weight ≤ 100`, max 4 decimals, **all weights sum to exactly 100** |
| `portfolio[].price` | number, optional | `> 0`, max 6 decimals, **overrides the fixed price** |

Unknown fields are rejected with `400`.

Request and response (`201 Created` with a `Location` header), side by side. Scroll horizontally if your viewer is narrow.

<table>
<tr><th>Request</th><th>Response <code>201 Created</code></th></tr>
<tr>
<td valign="top">

```json
{
  "userId": "user-123",
  "side": "BUY",
  "amount": 100,
  "portfolio": [
    { "symbol": "AAPL", "weight": 60 },
    { "symbol": "TSLA", "weight": 40, "price": 250 }
  ]
}
```

</td>
<td valign="top">

```json
{
  "id": "4ea37a50-c346-4934-a601-ed40f01baae4",
  "userId": "user-123",
  "side": "BUY",
  "currency": "USD",
  "status": "PENDING_EXECUTION",
  "requestedAmount": "100.00",
  "unallocatedAmount": "0.00",
  "items": [
    {
      "symbol": "AAPL", "weight": "60", "amount": "60.00",
      "price": "100", "priceSource": "DEFAULT",
      "quantity": "0.600", "value": "60.00"
    },
    {
      "symbol": "TSLA", "weight": "40", "amount": "40.00",
      "price": "250", "priceSource": "PARTNER",
      "quantity": "0.160", "value": "40.00"
    }
  ],
  "createdAt": "2026-12-09T12:38:08.030Z",
  "executeAt": "2026-12-09T14:30:00.000Z",
  "executeImmediately": false
}
```

</td>
</tr>
</table>

| Response field | Meaning |
|---|---|
| `items[].amount` | USD allocated to the stock |
| `items[].quantity` | Shares to buy/sell, rounded down |
| `items[].value` | `quantity × price` (never exceeds `amount`) |
| `items[].priceSource` | `PARTNER` (supplied in the request) or `DEFAULT` (fixed price) |
| `unallocatedAmount` | Left over because quantities are rounded down |
| `executeAt` | When the orders should be executed (UTC) |
| `executeImmediately` | `true` when the market was open at submission |

### `GET /api/v1/orders`

Query parameters: `userId`, `side` (`BUY`/`SELL`), `page` (default `1`), `limit` (default `20`, max `100`).
Returns `{ "data": [...], "total": 3, "page": 1, "limit": 20 }`.

### `GET /api/v1/orders/{id}`

`id` must be a UUID (`400` if malformed, `404` if unknown).

### Errors

| Status | Cause |
|---|---|
| `400` | Invalid body or query, weights ≠ 100, duplicate symbols, malformed id |
| `404` | Unknown order id |
| `409` | `Idempotency-Key` reused with a different payload, or the first request is still in progress |
| `422` | Amount too small to produce a non-zero quantity at the configured precision |
| `502` | Price provider failed or returned an unusable quote |

## Request examples

The examples use `curl` in a POSIX shell. In PowerShell, use `curl.exe` and double-quote the JSON body, or use the Swagger UI at `/docs`.

```bash
# 1. BUY $100 across a 60/40 portfolio at the fixed $100 price -> 0.600 AAPL, 0.400 TSLA
curl -i -X POST http://localhost:3000/api/v1/orders -H 'Content-Type: application/json' -d '{
  "userId": "user-123", "side": "BUY", "amount": 100,
  "portfolio": [ {"symbol":"AAPL","weight":60}, {"symbol":"TSLA","weight":40} ] }'

# 2. SELL $1,000; the partner prices two of the three stocks (overriding the $100 default)
curl -X POST http://localhost:3000/api/v1/orders -H 'Content-Type: application/json' -d '{
  "userId": "user-123", "side": "SELL", "amount": 1000,
  "portfolio": [ {"symbol":"AAPL","weight":50,"price":190.5},
                 {"symbol":"TSLA","weight":30,"price":245.3},
                 {"symbol":"MSFT","weight":20} ] }'

# 3. Safe retry: prints 201 then 200, both with the same order id
for i in 1 2; do curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/v1/orders \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: abc-123' \
  -d '{"userId":"u9","side":"BUY","amount":50,"portfolio":[{"symbol":"AAPL","weight":100}]}'; done

# 4. History: filtered and paged, newest first
curl 'http://localhost:3000/api/v1/orders?userId=user-123&side=SELL&page=1&limit=10'

# 5. One order
curl http://localhost:3000/api/v1/orders/<id-from-step-1>

# 6. Validation error (weights sum to 50) -> 400
curl -X POST http://localhost:3000/api/v1/orders -H 'Content-Type: application/json' \
  -d '{"userId":"u","side":"BUY","amount":100,"portfolio":[{"symbol":"AAPL","weight":50}]}'
```

## Design

```mermaid
flowchart LR
    C[OrdersController<br/>HTTP + validation] --> S[OrdersService<br/>use case]
    S --> P[[PriceProvider]]
    S --> M[MarketCalendarService]
    S --> R[[OrdersRepository]]
    S --> K[[Clock]]
    P -.-> FP[FixedPriceProvider<br/>$100 default]
    R -.-> IM[InMemoryOrdersRepository]
    K -.-> SC[SystemClock]
```

Double-bordered boxes are interfaces (ports); dotted arrows point to the PoC adapters.

| Decision | Why |
|---|---|
| **Money is never a float** | `decimal.js` for all maths. The amount is split in integer cents with the **largest-remainder method**, so allocations always sum exactly to the request (no lost or extra cents). |
| **Quantities round down** | Value never exceeds the allocation, for both BUY and SELL. The leftover is reported as `unallocatedAmount`. |
| **Configurable precision** | `QUANTITY_DECIMAL_PLACES` is read and validated once at startup. Moving from 3 to 7 dp is a config change. |
| **Price priority** | Partner `price` → configured fixed price. The provider is only asked for unpriced symbols, and each item records its `priceSource`. |
| **Market hours** | Mon–Fri 09:30–16:00 `America/New_York` via Luxon (DST-safe), NYSE full-day holidays skipped. A warning is logged for years without holiday data. |
| **Ports and adapters** | Pricing, persistence and time are interfaces, so a real quote feed or database can replace the PoC adapters without touching the service. |
| **Injected clock** | Market-hours logic is deterministic in tests (boundaries, weekends, holidays, DST). |
| **Idempotency** | Keys are scoped per user, fingerprint the payload and are **claimed atomically before any async work**, so concurrent retries cannot create duplicate orders. A failed request releases its key. |
| **Strict validation** | `whitelist` + `forbidNonWhitelisted`, explicit HTTP error mapping. |

## Assumptions

The brief is intentionally ambiguous; these are the choices made:

1. **Weights are percentages** that must sum to exactly 100 (up to 4 dp). A wrong portfolio is rejected, not silently normalised.
2. **`side` (BUY/SELL) is required.** The maths is the same for both. Positions are not tracked, so checking that a user owns enough shares to sell is left to the execution layer.
3. **Fractional shares are allowed.** Precision is global config, always rounded down. An amount that yields zero shares (or less than 1 cent for a holding) is rejected with `422` instead of returning a 0-share order.
4. **Pricing:** fixed $100 (configurable), overridden per holding by a partner-supplied `price`. That price is used for the split; the actual fill price is decided at execution.
5. **Execution time:** immediately if the market is open, otherwise the next session open (09:30 New York time), skipping weekends and NYSE holidays. The holiday list covers 2026–2027; early 13:00 closes and pre/post-market trading are not modelled.
6. **Currency is USD**, up to 2 dp, minimum $0.01.
7. **An order is a batch** with status `PENDING_EXECUTION`. Execution, fills and cancellation are out of scope.
8. **Storage is in memory by requirement** (lost on restart). `userId` is trusted partner input: there is no authentication, so `GET /orders` without `userId` returns all users' orders.

## Performance instrumentation

Every request, including rejected ones, is timed with a monotonic clock (`process.hrtime`). The time is **logged to the console** and returned in the `X-Response-Time-Ms` header:

```text
[Nest] LOG [HTTP] POST /api/v1/orders 201 22.09ms
[Nest] LOG [HTTP] GET /api/v1/orders?userId=u1 200 1.32ms
```

The first request includes one-off warm-up cost. The split is O(n) in holdings, with no I/O when prices are supplied.

## Testing and code quality

| Suite | Covers |
|---|---|
| **Unit** (`npm test`) | Cent allocation, rounding, configurable precision, price priority, market open/close boundaries, weekends, holidays, DST, idempotency (replay, conflict, concurrency, release on failure), history paging, error mapping |
| **End-to-end** (`npm run test:e2e`) | Real HTTP pipeline: status codes, validation rules, `Location` and timing headers, idempotency, history, and **no data surviving an app restart** |

Code style is enforced with **ESLint** (`typescript-eslint`) and **Prettier**. TypeScript runs in `strict` mode.
A GitHub Actions workflow (`.github/workflows/ci.yml`) runs lint, format check, build, unit and e2e tests on Node 20 and 22, then builds the Docker image.

## Project structure

```text
src/
├── main.ts                      # Bootstrap + Swagger
├── app.setup.ts                 # Global prefix, validation pipe, timing middleware
├── common/                      # Clock, money (cent allocation), response-time middleware
├── config/                      # Env config loading and validation
├── market/                      # Market calendar (hours, holidays, DST)
├── pricing/                     # PriceProvider port + fixed-price adapter
└── orders/
    ├── domain/                  # SplitOrder model
    ├── dto/                     # Request validation and response (OpenAPI) shapes
    ├── repository/              # OrdersRepository port + in-memory adapter
    ├── orders.controller.ts
    └── orders.service.ts
test/                            # End-to-end tests
```

## Libraries and frameworks

| Library | Why |
|---|---|
| **NestJS 11** (`@nestjs/common`, `core`, `platform-express`) | Modules, dependency injection, controllers and pipes on top of Express |
| `@nestjs/swagger` | OpenAPI spec and Swagger UI generated from the DTOs |
| `class-validator` / `class-transformer` | Declarative request validation and type coercion |
| `decimal.js` | Arbitrary-precision decimals for money, weight and quantity maths |
| `luxon` | Time-zone and DST-correct market-hours logic |
| `reflect-metadata`, `rxjs` | Required peer dependencies of NestJS |
| **Dev:** `typescript`, `@nestjs/cli`, `jest`, `ts-jest`, `@nestjs/testing`, `supertest` | Build, unit and HTTP tests |
| **Dev:** `eslint`, `typescript-eslint`, `prettier` | Linting and formatting |

Deliberately not used: a database (data must not survive restarts), a message broker or a market-data vendor (out of PoC scope; both sit behind interfaces).

## Production next steps

- **Persistence:** PostgreSQL repository with `NUMERIC` columns and a unique index on `(user_id, idempotency_key)`.
- **Pricing:** real market-data adapter with timeouts, retries, a circuit breaker and caching; a maintained exchange-calendar feed instead of the hard-coded holiday list.
- **Security:** partner authentication and authorisation (scope history to the partner's own users), rate limiting.
- **Integration:** publish `OrderCreated` events (outbox pattern) for an execution service.
- **Observability:** structured logs, latency metrics (p50/p95/p99) and tracing.

See [ANSWERS.md](ANSWERS.md) for more detail.
