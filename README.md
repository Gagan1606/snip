# Snip

Snip is a URL shortener built with Express, TypeScript, PostgreSQL, Prisma, and Redis.

## Local development

Install Node.js 22.12 or newer and Docker Compose. Start the app and its local-only PostgreSQL and Redis services with:

```sh
docker compose up --build
```

The local services use development-only credentials from `docker-compose.yml`. Do not reuse them outside a local machine. The app applies Prisma migrations before starting. Open `http://localhost:3000/health/live` to check liveness and `/health/ready` to check PostgreSQL and Redis.

To run the app outside Compose, copy `.env.example` to `.env`, replace `SESSION_SECRET` with a random value of at least 32 characters, start PostgreSQL and Redis, then run:

```sh
npm ci
npm run db:generate
npm run db:migrate -- --name initial
npm run dev
```

Never commit `.env` or production credentials.

## Tests and checks

Tests use Node's test runner with `tsx` for TypeScript imports; integration tests require real PostgreSQL and Redis and the same environment variables as the app.

```sh
npm run test:unit
npm run test:integration
npm test
npm run lint
npm run typecheck
npm run build
```

Run `docker compose up -d postgres redis` before integration tests. Set `TEST_DATABASE_URL` to a dedicated test database or PostgreSQL schema and `TEST_REDIS_URL` to a separate Redis database. The test setup rejects targets that are not clearly marked as test-only. CI starts isolated PostgreSQL and Redis services and applies the Prisma migrations to its dedicated test database.

## Configuration

| Variable | Purpose |
|---|---|
| `NODE_ENV` | `development`, `test`, or `production`; production enables production-safe runtime behavior. |
| `PORT` | HTTP listener port. |
| `TRUST_PROXY_HOPS` | Trusted reverse proxy hops for client IP detection; use `1` behind Render's ingress and `0` for direct local development. |
| `DATABASE_URL` | PostgreSQL connection string used by Prisma. |
| `REDIS_URL` | Redis connection string for shared authentication rate limits and lockout counters. |
| `SESSION_SECRET` | At least 32 characters; keys the account lockout identifier. Session cookies are independently random and stored as hashes. |
| `FRONTEND_ORIGIN` | Allowed frontend origin for same-origin deployment configuration. |
| `PUBLIC_BASE_URL` | Public service URL, configured for deployment. |
| `SESSION_TTL_DAYS` | Session lifetime in days; defaults to seven. |
| `AUTH_RATE_LIMIT_MAX` | Per-IP authentication request limit per minute; defaults to five. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional OTLP HTTP endpoint for OpenTelemetry traces. |
| `OTEL_EXPORTER_OTLP_HEADERS` | Optional comma-separated OTLP headers, including provider authorization when required. |

## Deployment

`render.yaml` defines a Render web service with managed PostgreSQL and Redis. Set `FRONTEND_ORIGIN` and `PUBLIC_BASE_URL` in the Render dashboard for the assigned domain. The release pre-deploy command applies Prisma migrations before the service rollout.
