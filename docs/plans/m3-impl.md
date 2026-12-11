# M3 Implementation Plan — Redirect, Cache, and Click Counts

## Scope and boundaries

Implement only the M3-owned backend modules and tests listed in `docs/PLAN.md`:

- `src/redirect/**`: public code lookup, redirect response behavior, and redirect-specific telemetry.
- `src/cache/**`: Redis redirect cache, TTL bounded by expiry, and DB fallback.
- `src/clicks/**`: best-effort Redis Stream enqueue and batched worker with retry, acknowledgement, and deduplication.
- `src/rate-limit/redirect*`: redirect-specific fail-open rate limiting.
- `tests/redirect/**`, `tests/clicks/**`, and `tests/performance/redirect*`.
- `prisma/migrations/0003_click_dedup*` only if required for durable event deduplication, after confirming the reserved migration slot.

Do not change frozen M1/M2 files, shared configuration, package files, link APIs, shared types, or M4 frontend paths. The current checkout reports branch `ms/m3` rather than the kickoff name `m03-redirect`; implementation remains within this checkout and the stated Owns paths.

## Existing behavior and contracts

The app currently mounts auth, links, and health routes, but no public redirect route or click worker. M2 provides `Link` with unique `code`, destination URL, expiry, soft-delete timestamp, and `BigInt` click count. `GET /{code}` is the public contract: active links issue a redirect preserving the accepted destination URL; missing/deleted links return 404; expired links return 410. Redis outage must fall back to PostgreSQL and must not prevent successful redirects; PostgreSQL outage returns 503 when no still-valid cache entry can serve the request. Click enqueue is asynchronous and best effort.

The design specifies Redis Streams, 24-hour pending retention, batch atomic increments, stable event IDs, and deduplication so a worker crash after DB commit but before stream acknowledgement cannot overcount. M3 owns the event internals and redirect-specific telemetry, but not shared config or runtime wiring. Any required change outside Owns is a stop condition.

## Implementation sequence (after approval)

1. Inspect test utilities and current Redis/PostgreSQL access patterns without changing frozen files. Confirm the reserved `0003_click_dedup` migration slot before adding a migration.
2. Add unit tests for redirect eligibility/expiry decisions, cache TTL and expiry guards, click batch aggregation/dedup handling, and redirect rate-limit fail-open behavior. Add real PostgreSQL/Redis integration tests for cache hit/miss/outage, redirect responses, click enqueue/worker batching/retry/ack, concurrent increments, and deduplication. No database mocks.
3. Implement the redirect lookup/cache boundary, public route, stream enqueue and worker, click deduplication persistence if needed, and redirect-only rate limiter inside Owns.
4. Add performance smoke coverage for the 100 redirects/second target and report measured results without claiming target attainment unless observed.
5. Run focused tests, then lint and typecheck. Once M3 is complete, run the full suite across milestones against this worktree's own PostgreSQL/Redis environment, without resetting or dropping data.

## Endpoint coverage

`GET /{code}` is anonymous and has no role distinction or authenticated tenant boundary in the frozen contract. Cover successful active redirect (including query and Unicode URL preservation), malformed code/input, unauthenticated/public access semantics, missing/deleted 404, expired 410, expiry between cache read and response, cache and Redis failure behavior, and PostgreSQL outage behavior. Cross-tenant checks are not applicable to the public redirect endpoint: link ownership does not restrict public access; verify that cached/database lookup returns only the record identified by the requested code and never exposes another record's data. Assert click stream and database effects, including no enqueue on failed redirect and best-effort behavior when Redis is unavailable.

## Risks and verification

- Worker deduplication likely needs durable PostgreSQL state; migration `0003_click_dedup` is explicitly within M3 Owns only if needed and the reserved slot is confirmed.
- There is no shared server/worker lifecycle hook in M3 Owns. If the click worker requires edits to `src/server.ts` or config, stop and report the required sequential contract adjustment rather than editing outside Owns.
- Cache invalidation after M2 soft deletion may require an integration hook outside M3 Owns. Validate existing behavior and, if no owned integration point exists, stop and report the contract gap.
- Redis and PostgreSQL integration tests must use the worktree's own services and database. No destructive database operation is planned.
- Public redirects are inherently anonymous and have no role or tenant authorization matrix; tests will exercise applicable public semantics and state-isolation behavior instead.

## Files expected to change

Only M3 Owns paths above, with a possible `prisma/migrations/0003_click_dedup*` migration. This plan itself is the explicitly requested review artifact at `docs/plans/m3-impl.md`.
