# ANSWERS

## 1. What was your approach (thought process)?

I started from the domain rather than the framework. The core of the task is a small piece of financial arithmetic
(split an amount across weights, convert to shares) wrapped in a few HTTP endpoints, so I separated the two and made
the arithmetic the most carefully tested part.

1. **Pin down the money maths first.** Floats are unacceptable for money (`0.1 + 0.2`). I used `decimal.js` and split the
   dollar amount in integer cents with the largest-remainder method, so the per-stock amounts always add up to exactly the
   requested total. Quantities are then `amount / price` rounded _down_ to a configurable number of decimals, so we never
   buy or sell more than the allocated value; the rounding leftover is reported as `unallocatedAmount`.
2. **Make time and prices injectable.** "When should the order execute" depends on the clock, and the price depends on
   an external source. A `Clock`, a `PriceProvider` and an `OrdersRepository` are interfaces, so tests are deterministic and
   production adapters (real market data, PostgreSQL) can replace the PoC ones without touching business logic.
3. **Layered structure.** Controller (HTTP + validation) -> `OrdersService` (use case) -> ports. Config is read once at startup
   and validated, so a bad `QUANTITY_DECIMAL_PLACES` fails fast rather than corrupting orders.
4. **REST design.** `orders` is the resource: `POST /api/v1/orders` (201 + `Location`), `GET /orders`, `GET /orders/{id}`,
   versioned, proper status codes (400/404/409/422/502), idempotency keys for safe retries.
5. **Observability and performance.** A middleware times every request with a monotonic clock, logs it in ms and sets
   `X-Response-Time-Ms`.
6. **Test the edges, not just the happy path.** Unit tests for allocation, market hours (open/close boundaries, weekends,
   holidays, DST), rounding, price priority, idempotency and every error path; e2e tests through the real validation pipeline.

## 2. What assumptions did you make?

- Weights are percentages that must sum to exactly 100; a wrong portfolio is rejected, not silently normalised.
- `side` (BUY/SELL) is required; SELL uses the same maths. We do not track positions, so we do not check that a user owns enough shares to sell.
- Fractional shares are allowed; precision is global config (default 3 dp, up to 8), always rounded down.
- Price = partner-supplied `price` if present, otherwise the fixed $100 (configurable). That price is what the split uses; the real fill price is an execution concern.
- Execution time: immediately if the US market is open (Mon-Fri 09:30-16:00 America/New_York, excluding NYSE holidays), otherwise the next session open. Early closes and pre/post-market are ignored; the holiday list covers 2026-2027.
- Amount is USD with at most 2 decimals; an amount that rounds to zero shares (or < 1 cent for a holding) is rejected with 422.
- "A split" is an order batch whose status is `PENDING_EXECUTION`; executing, filling, cancelling are out of scope.
- `userId` is trusted input from the partner (no authentication in the PoC); history is filterable by it.
- Storage is in memory by requirement, so history is lost on restart.

## 3. What challenges did you face?

- **Cents that don't add up.** 33.33% x 3 of $100 gives $99.99 with naive rounding. Solved with largest-remainder allocation and a test that sums the parts.
- **Floating-point weights.** `33.3 + 33.3 + 33.4` is not exactly `100` as a JS number. Weights are converted to `Decimal` from their string form before summing.
- **Ambiguity in "price at time of purchase".** The brief fixes the price at $100 but also lets partners pass market prices. I resolved it with an explicit priority rule and a `priceSource` field in each item so the response is self-explanatory.
- **Market-hours correctness.** Naive UTC offsets break across daylight saving changes (e.g. 09:30 ET is 14:30Z in winter but 13:30Z in summer). Luxon with the IANA zone, plus tests across the DST boundaries and holiday skipping.
- **Tooling surprises.** The newest NestJS major release ships ESM-only packages that Jest (CommonJS) could not load, so I pinned NestJS 11. An end-to-end test also caught a dependency-injection bug (a constructor default parameter Nest could not resolve) that unit tests had not.
- **Idempotency semantics.** Deciding that the same key with a different payload must be a 409 (not a silent replay), and scoping keys per user.
  A first version checked the key and saved it only after pricing, so two concurrent retries could both create an order once pricing became a real network call.
  The key is now claimed atomically before any async work; a concurrent duplicate gets a 409 and a failed request releases its key so the client can retry.
- **Holiday data that runs out.** The hard-coded NYSE list covers 2026-2027. Rather than silently treating later holidays as trading days, the calendar logs a warning for any year it has no data for.

## 4. Changes and controls for a production environment

**Security**

- Authentication and authorisation: OAuth2 client-credentials or signed API keys per partner (mTLS for service-to-service); derive `userId` ownership from the partner identity so a partner can only read its own orders (prevents IDOR). Today `GET /orders` without a `userId` returns every user's orders, which is acceptable only for an unauthenticated PoC.
- TLS everywhere, WAF/API gateway (AWS API Gateway) with rate limiting and request size limits, `helmet` headers, strict CORS.
- Secrets in AWS Secrets Manager/SSM, not env files; least-privilege IAM; dependency scanning (npm audit, Dependabot, Snyk), SAST, container image scanning.
- Never log full payloads or PII; structured, redacted logs; audit trail of every order creation (who, what, when) for regulatory needs.

**Correctness and data**

- PostgreSQL with `NUMERIC` columns for money/quantity, a unique constraint on `(partner_id, idempotency_key)` (race-safe idempotency, optionally Redis for fast lookup), migrations, backups and PITR. The in-memory store also grows without bound, which a database (plus retention for idempotency keys) removes.
- Orders are immutable records plus a status history; outbox pattern to publish `OrderCreated` events to Kafka/SQS for the execution service (at-least-once with idempotent consumers).
- Real market-data adapter with timeouts, retries with backoff, circuit breaker, caching, staleness checks and price sanity bands; a maintained exchange-calendar service (holidays, early closes) instead of the hard-coded list.
- Business controls: max order size per partner/user, symbol allow-list/tradability checks, sell-side position validation, reconciliation jobs.

**Reliability and operations**

- Containerised (Dockerfile included) on ECS/EKS with multiple replicas behind a load balancer, health/readiness endpoints, graceful shutdown (already enabled), autoscaling.
- Observability: structured logs, metrics (p50/p95/p99 latency, error rates, partner-level usage) via Prometheus/CloudWatch, distributed tracing (OpenTelemetry), alerting and SLOs. Today's response-time log line becomes a metric.
- CI/CD: lint (ESLint + Prettier are already set up), unit + e2e tests with coverage gates, build, image scan, staged deploys with rollback; Infrastructure as Code (Terraform/CDK).
- Load and soak testing; contract tests for the OpenAPI spec; API versioning policy (already under `/api/v1`).

## 5. How I used LLMs

I used Claude as a pair-programmer throughout. I treated it like a fast junior engineer: good at producing
a first draft quickly, but everything it wrote still had to pass my review and a real test run.

**Design.** I started by giving it the assignment and talking through the approach before any code was written.
That discussion settled the main design decisions:

- Money is handled as integer cents with the largest-remainder method, so the per-stock amounts always add up to the requested total.
- Quantities are rounded down, so we never buy or sell more than the allocation.
- Pricing, persistence and time sit behind interfaces, so a database or a real market-data feed can be added later without touching the business logic.

**Implementation.** I used it to generate the NestJS scaffolding, the DTOs and validation rules, the market-calendar
service, the order service, the Dockerfile and the documentation. I fed it the requirements as they arrived
(BUY/SELL, configurable quantity precision, partner price override, RESTful routes, response-time logging)
and it adjusted the code each time. This saved me a lot of typing, especially on boilerplate.

**Testing.** It drafted the unit and end-to-end suites. I specifically asked for the edge cases that matter in this domain:
the market open and close boundaries, weekends, holidays, daylight-saving transitions, rounding behaviour,
and idempotent replays versus conflicting payloads.

**Debugging.** The tests did their job. They caught a few real problems, which we fixed together:

- the newest NestJS release is ESM-only and did not work with Jest, so I pinned NestJS 11;
- a dependency-injection failure in the market-calendar service, which the unit tests did not catch but the end-to-end tests did;
- a TypeScript configuration issue and a build `rootDir` error.

**What I owned.** The model did the typing; I owned the decisions and the verification. I checked the allocation maths,
the choice of rounding direction, the price-priority rule (partner price first, then the fixed $100), the HTTP status codes and the assumptions. I also ran the build, the full test suite and the API locally.
