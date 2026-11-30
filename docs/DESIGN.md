# Snip Design

Status: proposed; decisions marked **Needs choice** are open for the project owner.

This design is based on [`SPECS.md`](./SPECS.md), which is the requirements file present in the repository. The requested `SPEC.md` was not present. The repository currently has no application source, dependency manifest, deployment files, or environment template, so technology choices below are proposals rather than descriptions of an existing implementation.

## 1. Architecture

Use a small TypeScript web application with a server-rendered or static frontend and a REST API in the same deployable service. The service owns validation, authentication, link management, redirects, and background workers. PostgreSQL is the source of truth. Redis is used for redirect caching, shared rate limits, and a lightweight durable click-event stream. Run one or more identical app instances behind a TLS-terminating reverse proxy/load balancer.

```text
Browser / visitor
        |
   HTTPS proxy
        |
  Snip application ---- PostgreSQL
        |                    (users, links, sessions)
        +---------------- Redis
                             (cache, limits, click stream)
```

This keeps the app as one operational unit while using the relational database and shared cache required by the spec. A separate service per feature, event bus, or microservice topology would add deployment and failure modes without a feature need or scale evidence. Keep redirect reads and user API operations in the same app, but isolate their database pools and rate limits so redirect traffic cannot consume all capacity for dashboard work.

### Decision log

| Decision | Choice and reason | Two alternatives rejected | Status |
|---|---|---|---|
| Application shape | One deployable TypeScript service. Small scope, one-command local startup, and shared domain logic favor a modular monolith. | Separate frontend/API services add CORS and deployment coordination; serverless functions complicate persistent workers and local parity. | **Needs choice:** no language/framework is established in the repository. |
| Primary store | PostgreSQL for durable relational data, constraints, transactions, migrations, and atomic counters. | SQLite is less suitable for concurrent production writes/multiple instances; a document database weakens relational ownership and uniqueness enforcement. | Proposed; no existing DB choice was found. |
| Cache and shared coordination | Redis for shared rate limits, redirect cache, and click stream. Cache failure degrades gracefully. | In-process memory is not shared or persistent; using PostgreSQL for every cache/rate-limit read increases load and contention. | Proposed; deployment availability/cost needs confirmation. |
| Click processing | Publish click events to a Redis Stream and batch atomic increments into PostgreSQL from a worker. Redirect does not wait for the database update. | Synchronous DB increments can add redirect latency; an external queue adds an unnecessary third infrastructure service. | **Needs choice:** strict no-loss counting conflicts with counting never delaying a redirect during Redis failure. Current proposal is best-effort under Redis outage. |
| Session model | Opaque random server-side sessions stored in PostgreSQL; browser holds only an HttpOnly cookie. | Self-contained JWTs complicate immediate logout/revocation; browser local storage exposes bearer tokens to script injection. | Proposed. |
| Link removal | Soft delete with `deleted_at`; query paths exclude deleted links, and cache is invalidated immediately. | Hard delete loses audit/restore capability; retaining deleted links in normal results violates not-found behavior. | Required by spec. |

## 2. Data model and indexes

Use UUIDv7 (or another non-sequential public identifier) for externally addressable user and link IDs. Do not expose database sequence values. All timestamps are UTC. Store URLs as validated text up to 2048 characters; preserve the accepted URL representation for redirects.

### `users`

- `id UUID PRIMARY KEY`
- `email_normalized TEXT NOT NULL UNIQUE`
- `password_hash TEXT NOT NULL` (Argon2id preferred; parameters benchmarked for deployment)
- `created_at`, `updated_at`
- Optional `locked_until TIMESTAMPTZ` for repeated failed-login lockout.
- Unique index on `email_normalized` is required for atomic signup uniqueness. Normalize email consistently before insert; return a generic login failure regardless of whether the account exists.

### `links`

- `id UUID PRIMARY KEY`
- `owner_id UUID NOT NULL REFERENCES users(id)`
- `code VARCHAR(20) NOT NULL UNIQUE` (7-character generated code or 3–20-character alias)
- `destination_url VARCHAR(2048) NOT NULL`
- `created_at TIMESTAMPTZ NOT NULL`
- `expires_at TIMESTAMPTZ NULL` (`NULL` means never)
- `deleted_at TIMESTAMPTZ NULL`
- `click_count BIGINT NOT NULL DEFAULT 0`
- Unique index on `code` enforces code and alias uniqueness, including concurrent claims. Generate a random code and retry on unique-constraint conflict; do not pre-check as the correctness mechanism.
- Composite index `(owner_id, created_at DESC, id DESC)` supports a user's newest-first cursor-paginated list.
- Partial index on `expires_at` for active, expiring links can support later cleanup/maintenance; it is not required for code lookup correctness.
- `code` lookup is the redirect hot path and must always be indexed. The unique index provides this.
- Soft-deleted links remain unique, preventing immediate reuse of a code that could have been cached or shared. **Needs choice:** whether aliases/codes can ever be reused after deletion.

### `sessions`

- `id UUID PRIMARY KEY`, `user_id UUID NOT NULL REFERENCES users(id)`, `token_hash BYTEA NOT NULL UNIQUE`, `created_at`, `expires_at`, `revoked_at NULL`.
- Index `(user_id, expires_at)` supports logout-all/cleanup; unique `token_hash` supports session lookup. Generate a high-entropy cookie token and store only its cryptographic hash.

### Rate-limit and click data

Redis keys use fixed prefixes and TTLs; no per-process counters. Rate limit keys include client IP for anonymous/auth attempts or user ID for authenticated actions. Failed-login counters are keyed by a keyed hash of normalized email to reduce disclosure through Redis inspection.

Click events use a Redis Stream partitioned or keyed by link ID, with consumer-group acknowledgements only after the database increment commits. The worker groups events by link and applies `click_count = click_count + N` in a transaction. Duplicate delivery is possible, so use stable event IDs and a small processed-event/deduplication record if at-least-once delivery is selected. **Needs choice:** that deduplication record adds storage/write cost; without it, worker crash between DB commit and stream ack can overcount. A compact `click_batches` table keyed by batch/event ID is the proposed correctness mechanism if counts must be exact.

## 3. API design

- Prefix all application endpoints with `/api/v1`. Redirect paths (`/{code}`) and health endpoints are outside this prefix. A breaking API change gets `/api/v2`; additive fields and endpoints remain compatible within a version.
- Maintain an OpenAPI description as the source for the API reference and request/response validation.
- Validate all input at the server boundary. Accept only `http`/`https`, maximum 2048 characters, reject service-owned hostnames to avoid redirect loops, and reject reserved aliases case-insensitively. Escape output in the UI; do not mutate valid destination URLs beyond consistent parser/canonicalization rules.
- Paginate links with an opaque cursor over `(created_at DESC, id DESC)`, page size 10. Return `items` and `next_cursor`; reject malformed cursors. Cursor pagination remains stable under new insertions and avoids large offsets.
- Every response includes `X-Request-Id`; accept a validated caller ID or generate one, with a length/character bound. Include `Retry-After` and rate-limit remaining headers when relevant.
- Idempotency: require `Idempotency-Key` for link creation and deletion retries (scope key by user and operation, store request hash and response for a bounded period). Reusing a key with different input returns a conflict. Signup relies on unique email and reports duplicate email; login/logout are naturally safe to retry. Do not deduplicate link creation without a key because the spec explicitly says identical URLs create separate links.

### Endpoint outline

| Endpoint | Access | Behavior |
|---|---|---|
| `POST /api/v1/auth/signup` | Anonymous | Create account; duplicate normalized email returns `409` with a clear signup-specific message. |
| `POST /api/v1/auth/login` | Anonymous | Verify credentials; generic `401` on any credential failure; set secure session cookie. |
| `POST /api/v1/auth/logout` | Session + CSRF | Revoke session immediately and clear cookie. |
| `GET /api/v1/me` | Session | Return current account's public profile. |
| `POST /api/v1/links` | Session + CSRF | Create a random code or requested alias, with optional expiry. |
| `GET /api/v1/links?cursor=` | Session | Return only caller-owned links, 10 per page, newest first. |
| `DELETE /api/v1/links/{id}` | Session + CSRF | Soft-delete an owned link; return `404` for absent, deleted, or not-owned IDs. |
| `GET /{code}` | Anonymous | Redirect active links; 404 missing/deleted, 410 expired. |
| `GET /health/live` | Internal/public per deployment | Process liveness only. |
| `GET /health/ready` | Internal | App plus PostgreSQL and Redis status; return non-2xx if required dependencies are unavailable. |

### Error format

Use one JSON envelope for API errors:

```json
{"error":{"code":"VALIDATION_ERROR","message":"The URL must use http or https.","request_id":"..."}}
```

Validation errors may include a stable `details` array of field/code pairs, never echoed secrets or raw unsafe input. Use appropriate HTTP statuses (`400` malformed request, `401` unauthenticated, `404` missing/not-owned resource, `409` uniqueness/idempotency conflict, `410` expired redirect, `429` throttled, `500` unexpected error, `503` temporary unavailable). Redirect not-found/expired pages can be simple HTML with the same status codes.

## 4. Authentication and authorization

- Signup and login accept email/password over HTTPS. Store only a salted slow password hash. Use generic login errors and a temporary lockout after the configured failure threshold.
- Set an opaque, cryptographically random session cookie with `Secure`, `HttpOnly`, `SameSite=Lax` (or stricter where compatible), path `/`, and a fixed expiry (proposed seven days). Rotate session on login; revoke the server record on logout. Do not place tokens in URLs or browser storage.
- Require CSRF protection for cookie-authenticated state changes using a synchronizer token or strict origin check plus CSRF token. Restrict CORS to the configured frontend origin; same-origin deployment is preferred.
- The spec has a single normal-user role and no team/tenant feature. Model each user as the ownership boundary; do not add role/tenant tables prematurely. Every link read, update, or delete query must include `owner_id = authenticated_user.id` in the database query itself. Return 404 on cross-user link access to avoid existence disclosure.
- If future workspace/tenant support is chosen, add explicit `tenant_id` ownership and enforce it in repository/query methods (and consider PostgreSQL row-level security as defense in depth). It is currently out of scope.

## 5. Security threat model (OWASP API Top 10 mapped to Snip)

| OWASP API risk | Relevant endpoint/surface | Main mitigation |
|---|---|---|
| API1 Broken Object Level Authorization | `GET /links`, `DELETE /links/{id}` | Scope every query by authenticated owner; 404 for cross-owner IDs; integration coverage for ownership boundaries. |
| API2 Broken Authentication | signup/login/logout, session cookie | Slow password hashing, generic failures, shared IP limits and account lockout, secure cookie flags, rotation/revocation, HTTPS. |
| API3 Broken Object Property Level Authorization | signup/profile/link create/list | Explicit request and response schemas; allowlist writable fields; never return password hashes, session hashes, internal IDs, or unneeded fields. |
| API4 Unrestricted Resource Consumption | signup/login, link creation, listing, redirects | Shared Redis rate limits, request/body size limits, 2048-char URL limit, DB pool limits, bounded pagination, timeouts. |
| API5 Broken Function Level Authorization | all management routes | Central session middleware and explicit endpoint policy; no admin role/function exists in v1. |
| API6 Unrestricted Access to Sensitive Business Flows | signup, login, alias creation, redirects | Per-IP/per-user limits, failed-login lockout, reserved aliases; monitor abuse. Add CAPTCHA only if observed abuse justifies its cost. |
| API7 Server Side Request Forgery | link creation | Service never fetches destination URLs. Reject service-owned domains and non-HTTP(S) schemes; avoid DNS/network checks that introduce SSRF surface. |
| API8 Security Misconfiguration | all responses/deployment | HTTPS, security headers, strict CORS, fail-fast config validation, no debug errors, restricted health endpoint, non-root container. |
| API9 Improper Inventory Management | versioned API and docs | OpenAPI inventory, explicit `/api/v1`, remove/deprecate obsolete routes deliberately, avoid undocumented debug endpoints. |
| API10 Unsafe Consumption of APIs | PostgreSQL/Redis/proxy and any future providers | Use parameterized queries, TLS where supported, bounded connect/read timeouts, validate dependency responses, keep dependencies patched. No outbound URL retrieval exists in v1. |

Additional threats: XSS is mitigated with contextual output encoding and a restrictive Content Security Policy; CSRF with cookie-bound CSRF controls; SQL injection with parameterized queries; open redirects/loops with destination validation. Hash IPs or minimize retention if access logs include IP addresses, and document the retention period.

## 6. Caching, jobs, and failure handling

- Cache active redirect records by code in Redis with TTL no later than the link expiry. On every cache hit, compare `expires_at` against current UTC time; expired entries return 410 even if the cache has not yet expired. Cache negative results only briefly, if at all.
- Link creation populates or invalidates relevant keys as needed. Soft deletion commits in PostgreSQL then deletes the cache entry. To reduce stale redirects during a cache invalidation race, include a short cache TTL and optionally publish invalidations; correctness checks use a deletion marker/version if strict immediate invalidation is required. **Needs choice:** a bounded stale window is simpler; strict immediate deletion across concurrent requests needs stronger coordination.
- Redis unavailable: skip cache, read PostgreSQL directly; skip best-effort click event enqueue while still redirecting; rate limiting must fail closed for auth/write endpoints and fail open for redirects only if Redis is unavailable (the latter risks abuse). **Needs choice:** fail-closed redirect throttling protects capacity but can make all redirects unavailable during Redis outage; fail-open preserves availability.
- PostgreSQL unavailable: management APIs return safe `503`; redirects return cache results only while valid, otherwise `503` rather than pretending a missing link. Do not serve stale link data past expiry. Health readiness becomes unhealthy.
- Click worker uses bounded batches, exponential backoff with jitter for transient DB errors, maximum retry/alerting for poison events, and graceful shutdown. Stream retention/consumer lag are monitored. Redirect response never waits for click persistence.
- Use short connection, query, and request deadlines. Retry only idempotent operations or operations protected by an idempotency key. Avoid retrying validation/auth failures. Bound retries to prevent retry storms.
- Graceful shutdown stops accepting traffic, drains in-flight requests, then stops the worker and closes Redis/PostgreSQL pools.

## 7. Observability

- Emit one structured JSON request log with timestamp, level, request ID, method, route template (avoid raw URLs containing codes if policy requires), status, duration, outcome, and authenticated user ID where appropriate. Include tenant ID only if tenancy is later introduced. Never log passwords, cookies, session tokens, API keys, or destination query strings. Redact error metadata.
- Metrics: request count and status by route template, latency histograms, redirect cache hit/miss, redirect result (redirect/not found/expired), rate-limit rejections, DB/Redis pool saturation and errors, click-stream lag/retries, worker batch size, and readiness status. Avoid user IDs, codes, or raw URLs as metric labels.
- Add trace context propagation and spans for request, DB query, Redis call, and click-worker batch. Sample routine successful redirects; retain errors and slow requests at higher rates.
- `/health/live` checks only that the process can serve; `/health/ready` checks configured dependencies with strict short timeouts. Readiness returns dependency names/status, not connection strings or secrets. Protect health endpoints at the network layer or expose only the minimum public readiness detail.
- Alert on elevated 5xx/latency, database pool exhaustion, Redis unavailability, sustained cache miss increase, click stream lag, and repeated login abuse.

## 8. Deployment, configuration, and migrations

- Containerize the app; run as non-root and expose only the app port. Local development uses one documented command to start app, PostgreSQL, and Redis (Docker Compose is suggested by repository guidance). Production uses managed PostgreSQL/Redis where available, TLS ingress, and at least one app instance.
- Read configuration from environment variables, validate required values at startup, and fail with variable names but never values. Keep a sanitized `.env.example`; never read or commit `.env` or credentials.
- Proposed settings: `PORT`, `DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET` or key material, `PUBLIC_BASE_URL`, `FRONTEND_ORIGIN`, `NODE_ENV`, pool sizes/timeouts, session lifetime, rate-limit thresholds, log level, and telemetry exporter endpoint/credentials. Secret values come from the deployment secret manager, not the image or repository.
- Apply versioned SQL migrations through a single controlled release step before app rollout. Migrations must be backward-compatible (expand then contract); do not have every app instance race to migrate. Verify migration status and take backups before risky changes. Document automated backup retention and a tested restore procedure.
- CI on every push runs lint, typecheck, tests against real PostgreSQL/Redis, and production build. Deployment credentials are scoped to the required environment and not available to untrusted fork builds.
- Pin container and dependency versions; generate an SBOM or dependency audit in CI if supported by the chosen platform.

## 9. Required resources and availability check

The repository inspection found only `docs/AGENTS.md` and `docs/SPECS.md` as project documents. There is no package manifest, app code, Docker Compose file, `.env.example`, CI config, migration setup, or deployment config. The `.agents`, `.aws`, and `.codex` directories exist but are empty. No connected external plugins or cloud credentials can be confirmed from filesystem contents. Do not treat this as proof that the organization has no such resources; these are simply not supplied in this workspace.

| Resource / credential | Needed for | Present or verified here? |
|---|---|---|
| Node.js/TypeScript runtime and chosen framework | Build and run app | **Not provided/choice needed.** |
| PostgreSQL service and `DATABASE_URL` | Persistent users, links, sessions, migrations | **Not provided.** Local Compose and production DB must be selected/provisioned. |
| Redis service and `REDIS_URL` | Shared cache, rate limits, click stream | **Not provided.** Persistence/retention configuration is also needed for click events. |
| `SESSION_SECRET` / signing or encryption key material | Session security (if using keyed hashing/CSRF) | **Not provided.** Generate per environment and store in secret manager. |
| Public base URL and frontend origin | Short link generation and CORS/CSRF allowlist | **Not provided; domain/origin decision needed.** |
| HTTPS certificate and DNS control | Production TLS and public redirect domain | **Not provided/unknown.** Usually supplied by ingress/platform. | - will provide js before we start to write code 
| Container runtime/registry and deployment environment | Production releases | **Not provided/unknown.** Select hosting/platform. |
| CI provider and scoped deployment secrets | Build/test/deploy pipeline | **Not provided/unknown.** No workflow found. |
| Metrics/log/trace backend and exporter credentials | Production observability | **Not provided/unknown.** Can run locally to stdout; production backend needs selection. | - r  talking abt observability? we are gonna use a tool like open telemetry and grafana, i will provide credentials before coding
| Backup storage and restore access | NFR backup/restore procedure | **Not provided/unknown.** Choose retention, encryption, and restore owner. |
| Email provider | None in v1; email verification/password reset are explicitly out of scope | Not required for current scope. |
| External plugins | None required by this architecture | None detected or necessary. |

No secret values should be pasted into this document. Provision values through the chosen platform's secret manager and expose only variable names in operational docs.

## 10. Decisions for owner

1. Confirm the application language/framework and whether the UI should be server-rendered in the same service. - yes and yes
2. Confirm PostgreSQL and Redis as the production data/cache choices and identify their hosting providers. - yes and ill provide provider credentials just before writing the code
3. Choose the click-count guarantee during Redis failure: best-effort counts with uninterrupted redirects, or stronger durability that may require a third durable queue/database write on the redirect path. - go w wtv feels sensible to u
4. Choose redirect rate-limit behavior when Redis is down: fail open for availability or fail closed for abuse protection. - fail open
5. Choose whether deletion immediately frees an alias/code, and whether a very short cache staleness window is acceptable during concurrent deletion.
6. Provide/identify the domain, frontend origin, hosting/deployment platform, CI provider, telemetry backend, and backup target. - ill give these credentials just before we start writing code, render is the deployment platform, telemetry is done by otel and grafana, well decide the rest later 
