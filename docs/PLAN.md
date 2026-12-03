# Snip Delivery Plan

This plan is based on [`SPEC.md`](./SPEC.md) and [`DESIGN.md`](./DESIGN.md). Milestones are vertical and deployable; foundational contracts and shared files are owned sequentially before dependent parallel work. GitHub Actions is the CI provider, Render is the hosting platform, and OpenTelemetry/Grafana are the observability stack. Credentials and production provider details are supplied before implementation; never commit them.

## Milestones

### M1 — Walking skeleton: deployed app, database, health, and auth

- **Goal:** A new checkout builds, applies Prisma migrations to PostgreSQL, exposes health and secure signup/login/logout, and deploys a demonstrable authenticated app to a staging environment backed by managed PostgreSQL.
- **Features:** Express/TypeScript repository and scripts; Docker Compose local PostgreSQL/Redis with documented local-only development credentials; Prisma schema and versioned migrations for users and sessions; liveness/readiness endpoints; password hashing, server-side sessions, secure cookies, CSRF and auth rate limits; baseline structured request logs, request IDs, security headers; CI build/lint/typecheck/tests and Render staging deployment using managed PostgreSQL; basic OpenTelemetry export; README and environment template.
- **Tests:** Clean-start Prisma migration and app startup against real PostgreSQL; signup/login/logout success and invalid input; duplicate email and generic wrong-credential response; unauthenticated access to protected test route; cookie flags, CSRF rejection, lockout/rate limit, session revocation; DB unavailable readiness and safe errors; secret/log redaction. Verify deploy and health endpoint.
- **Done means:** CI is green; typecheck/lint/security dependency check pass; migration works from an empty DB; staging deployment is live and demonstrable; operational run and rollback notes are documented.
- **Depends on:** None.
- **Wave:** 1.
- **Parallel-safe with:** none.
- **Owns:** repository root setup (`package.json`, lockfile, `tsconfig`, lint/test config, Dockerfile, `docker-compose.yml`, `.env.example`, CI workflow); `src/app`, `src/config`, `src/db`, `src/auth`, `src/health`, `src/middleware/{errors,request-id,security}`; `prisma/schema.prisma`, `prisma/migrations/0001_*`; `tests/auth`, `tests/health`; `README.md`; Render service/bootstrap configuration.
- **Contracts consumed / produced:** Consumes SPEC.md and DESIGN.md. Produces runtime/config conventions, Prisma schema and migration conventions, error envelope, request-ID behavior, session cookie/CSRF policy, health contract, auth endpoints and `users`/`sessions` schema. These become frozen before M2.

### M2 — Link management API and ownership model

- **Goal:** Authenticated users can create, list, and soft-delete only their own short links through a documented API.
- **Features:** Link schema and indexes; generated 7-character codes and custom aliases; reserved-word checks; URL and expiry validation; idempotency for create/delete; stable 10-item cursor pagination; ownership-scoped queries; API OpenAPI contract and documentation; API-level rate limits.
- **Tests:** URL scheme/length, alias syntax/reserved/duplicate collision including concurrent alias claim, expiry options, same-URL separate records; unauthenticated calls; cross-user list/delete returns no data/404; cursor stability and page size; idempotent retries and key/body mismatch; PostgreSQL constraint/integration coverage.
- **Done means:** API integration tests pass against real PostgreSQL/Redis; OpenAPI matches behavior; lint/types/security checks pass; staging supports create/list/delete and docs are updated.
- **Depends on:** M1.
- **Wave:** 2.
- **Parallel-safe with:** none; link schema, API contract, and shared domain types are foundational.
- **Owns:** `src/links`, `src/api/v1/links*`, `src/validation/links*`, `src/idempotency`; `prisma/migrations/0002_links*`; `tests/links`; `openapi/links*`.
- **Contracts consumed / produced:** Consumes M1 auth/session, error and config contracts. Produces `links` schema, ownership/query rules, create/list/delete API schemas, cursor format, and link validation types; these are frozen before M3/M4.

### M3 — Redirect, cache, and asynchronous click counts

- **Goal:** Public short codes redirect quickly with correct missing/expired/deleted behavior, cache fallback, and asynchronous click aggregation.
- **Features:** Indexed redirect lookup; Redis cache TTL bounded by expiry; immediate cache invalidation on deletion with bounded concurrent stale window; Redis Stream click enqueue and batched PostgreSQL increments; 24-hour pending event retention; graceful best-effort click loss during Redis outage; fail-open redirect rate limiting; redirect-specific metrics.
- **Tests:** active redirect and query/unicode URL preservation; 404 missing/deleted and 410 expired; expiry between cache lookup and response; cache hit/miss and cache outage fallback; deletion/cache invalidation; click worker batching, retries, deduplication and concurrency without lost updates; Redis failure does not break redirects; PostgreSQL outage response; performance/load smoke proving 100 redirects/sec target and p95 budgets.
- **Done means:** integration and load checks pass; cache/rate-limiter/click failure behavior is demonstrated in staging; SLO metrics and alerts are visible; app remains deployable independently.
- **Depends on:** M2 (link schema and redirect code contract).
- **Wave:** 3.
- **Parallel-safe with:** M4. M3 owns redirect/backend worker modules and migration only if a click dedup table is required; M4 owns frontend modules only. Shared contracts are frozen.
- **Owns:** `src/redirect`, `src/cache`, `src/clicks`, `src/rate-limit/redirect*`; `prisma/migrations/0003_click_dedup*` only if needed and reserved before the wave; `tests/redirect`, `tests/clicks`, `tests/performance/redirect*`.
- **Contracts consumed / produced:** Consumes frozen M2 `links` model and `GET /{code}` semantics. Produces internal click-event format, Redis key/stream conventions, redirect metrics; no public API changes without a sequential contract change.

### M4 — User interface and complete user journey

- **Goal:** Visitors and users can complete signup, login, create, copy, view, and delete links in a responsive three-screen UI.
- **Features:** Signup and login screens; dashboard create form/list; clipboard action; empty/loading/success/error states; responsive layout; confirmation before deletion; session expiry handling; client integration with M1/M2 API.
- **Tests:** Browser E2E signup→login→create→copy→list→delete; feedback and empty state; session expiry redirects to login; validation messages; mobile-width layout; ensure UI never renders another user's data and safely encodes destination URLs.
- **Done means:** E2E is green against staging-like services; UI is demonstrable on desktop and phone widths; accessibility/security checks and production build pass; docs/screens are current.
- **Depends on:** M2 (auth and link APIs).
- **Wave:** 3.
- **Parallel-safe with:** M3. UI cannot alter backend, API schemas, shared types, config, or migrations during this wave.
- **Owns:** `src/web` (or `web/` if separately rooted after M1), `public`, `tests/e2e/ui*`, frontend-specific styles/assets only.
- **Contracts consumed / produced:** Consumes frozen M1 auth/session/CSRF and M2 OpenAPI links/auth contracts. Produces no backend interface; frontend components remain local to the UI module.

### M5 — Production hardening, backup/restore, and full acceptance

- **Goal:** The deployed service meets the reliability, security, backup, and acceptance requirements under expected dependency failures and load.
- **Features:** Final shared rate-limit settings and quotas; lockout verification; dependency timeouts/pool sizing/graceful shutdown; database backup and restore runbook/drill; Redis persistence/retention verification; security headers/CORS review; failure injection; performance tuning and load test; production deployment promotion and rollback instructions.
- **Tests:** Full API matrix (valid, invalid, unauthenticated, cross-user); 429 and headers for every limit; Redis down behavior by endpoint; DB/cache outage/readiness; graceful shutdown; backup restore into clean environment; sustained 100 redirects/sec and p95 goals; end-to-end acceptance including click display after worker drain; dependency/secrets scan.
- **Done means:** Acceptance criteria pass; restore drill is successful; production or production-like environment is deployed and demonstrable; CI includes all required checks; operations/decision docs are updated.
- **Depends on:** M3 and M4 integration.
- **Wave:** 4.
- **Parallel-safe with:** none; this milestone changes shared runtime settings and validates the assembled system.
- **Owns:** `src/config`, `src/middleware`, `src/rate-limit` (final policy), `ops/backup*`, `ops/runbooks*`, `tests/acceptance`, `tests/performance`, `README.md`, `docs/DECISIONS.md` if adopted. Config changes only after integrated modules are merged.
- **Contracts consumed / produced:** Consumes all frozen APIs/schema/events; produces production SLOs, backup/restore procedure, final rate-limit and timeout configuration, and release/rollback contract.

## 1. Execution waves

Waves run in order. Milestones in the same wave may run in parallel only under the stated file and contract freezes.

| Wave | Milestones | Execution |
|---|---|---|
| 1 | M1 | Sequential walking skeleton; no project implementation exists yet. |
| 2 | M2 | Sequential link schema/API contract. |
| 3 | M3, M4 | Parallel redirect backend and UI after API/schema contracts are merged. Then integrate before M5. |
| 4 | M5 | Sequential production hardening and acceptance. |

```mermaid
graph TD
  M1[M1 Walking skeleton] --> M2[M2 Link API/schema]
  M2 --> M3[M3 Redirect/cache/clicks]
  M2 --> M4[M4 UI journey]
  M3 --> I3[Wave 3 integration]
  M4 --> I3
  I3 --> M5[M5 Hardening and acceptance]
```

**Ownership-conflict check:** Wave 1, 2, and 4 each have one milestone. In Wave 3, M3 owns `src/redirect`, `src/cache`, `src/clicks`, redirect-specific rate limiting, and redirect/click tests; M4 owns `src/web`, `public`, frontend styles/assets, and UI E2E tests. They may not edit shared config, package files, migrations, API/OpenAPI files, common types, or auth middleware. If M3 requires a new migration, its filename/range is agreed and frozen before kickoff; otherwise it stops for a sequential contract milestone.

## 2. Contracts first

Contracts are merged in the sequential milestone before dependent work starts:

| Contract | Defined in | Frozen before |
|---|---|---|
| Node/Express runtime, scripts, env/config names, error envelope, request ID, CSRF/session behavior, health paths | M1 | M2 and all later work |
| `users`/`sessions` schema, Prisma migration convention, database access boundary | M1 | M2 and all later work |
| `links` schema, indexes, soft-delete semantics, ownership query rule, code/alias and expiry rules | M2 | M3/M4 wave |
| `/api/v1` OpenAPI auth/link endpoints, validation/error responses, cursor structure, idempotency semantics | M1/M2 | M3/M4 wave |
| Public redirect behavior `GET /{code}` and cache fields including expiry/deletion handling | M2 (contract), M3 (implementation) | M3/M4 wave |
| Click event shape, event ID/dedup behavior, stream retention, worker ack semantics | M3 before kickoff; if M4 needs no click event this remains M3-owned | M5 |

M3 and M4 must consume these merged artifacts. Any necessary contract change pauses the wave and returns to a sequential change, followed by a new freeze/rebase point.

## 3. Integration points

- **After Wave 1:** sequential release check of fresh clone, CI, migration, auth, health, and Render staging. M2 starts only after contracts are merged.
- **After Wave 2:** sequential API/schema integration; run auth+link integration and ownership tests; publish final OpenAPI and migration snapshot. Freeze shared files before Wave 3.
- **After Wave 3:** sequential integration branch/review order M3 then M4; run full unit/integration suite, UI E2E against real Postgres/Redis, resolve merge/contract issues, and deploy combined staging build. M5 starts only after this passes.
- **After Wave 4:** release candidate verification, backup restore drill, load/failure tests, production promotion and rollback demonstration.

## 4. Coverage map

Every FR and NFR in SPEC.md is assigned below. “Unassigned” is none.

| Requirements | Milestone(s) |
|---|---|
| FR-1–FR-6 accounts | M1 |
| FR-7–FR-14 link creation, aliases, expiry, uniqueness | M2; M4 UI journey |
| FR-15–FR-20 redirects and non-blocking click counting | M3 |
| FR-21–FR-26 listing, pagination, copy, delete, ownership | M2 API; M4 UI |
| FR-27–FR-30 screens, feedback, empty state, responsive UI | M4 |
| NFR-1–NFR-7 persistence, migrations, indexes, soft delete, password hashes, backups | M1 (store/migrations/auth); M2 (link schema/indexes); M5 (backup/restore) |
| NFR-8–NFR-11 cache behavior and outage fallback | M3 |
| NFR-12–NFR-17 shared rate limits and lockout | M1 auth limits; M2 link write limits; M3 redirect limits; M5 full verification |
| NFR-18–NFR-25 HTTPS, sessions, injection/XSS/CSRF, validation, open redirect, secrets, CORS, headers | M1 baseline; M2/M3 endpoint-specific controls; M4 output encoding; M5 security review |
| NFR-26–NFR-29 latency, throughput, async counts | M3 baseline and M5 final load verification |
| NFR-30–NFR-34 health, shutdown, pools, timeouts, safe errors | M1 basic health/errors; M3 dependency fallback; M5 final resilience |
| NFR-35–NFR-38 structured logs, request IDs, redaction, metrics | M1 baseline; M3 redirect/cache/click metrics; M5 alerts/final review |
| NFR-39–NFR-42 REST docs, errors, pagination, versioning | M1 error/version foundation; M2 OpenAPI/pagination; M5 contract audit |
| NFR-43–NFR-47 config, local startup, container, fail-fast, CI | M1 baseline; M5 production settings and deployment checks |
| NFR-48–NFR-52 unit/integration/E2E/load/lint/format | M1 auth+health; M2 link tests; M3 redirect/load; M4 E2E; M5 complete acceptance |
| NFR-53–NFR-54 README and decision log | M1 README; every milestone updates docs; M5 decision log and operational completeness |

**Unassigned requirements:** None.

## 5. Cross-cutting concerns

- **Security:** M1 establishes secure defaults, session/CSRF controls, password hashing, and secret handling. Each API milestone adds endpoint validation and authorization tests. M4 applies output encoding. M5 runs the full threat/failure review and dependency/secrets scans.
- **Observability:** M1 adds request IDs, structured logs, base metrics, OpenTelemetry export, and health checks. M3 adds redirect/cache/click telemetry. M5 verifies dashboards, alerts, and SLOs.
- **CI/CD:** M1 establishes CI, container build, and staging deployment. Each milestone adds its tests to required CI; M5 confirms production promotion and rollback.
- **Documentation:** README/environment setup starts in M1; OpenAPI is M2; runbooks and backup/restore docs are M5. Each milestone updates its owned docs.
- **Performance:** M1 sets request and pool timeouts. M3 adds redirect load script and early measurements. M5 tunes and verifies the stated p95 and throughput goals.

## 6. Order rationale

M1 must come first because it establishes the repo, CI, migrations, runtime, auth, health, and deployed baseline. M2 then defines the link data model and API that both redirect code and UI rely on. M3 and M4 can safely run together because their modules are disjoint and M2's API/schema is already merged; if either needs shared changes, the parallel wave pauses. M5 integrates the assembled service and changes shared production settings only after conflicts and contract drift are resolved. Moving schema or API work after M3/M4 would cause rework and unsafe migrations; starting UI before M2 freezes its contract would invite drift.

## 7. Risks and unknowns

- **Hardest / highest learning:** M3 cache invalidation/expiry races, click-stream delivery semantics, and redirect p95 under load; M1 proves deploy/runtime/provider assumptions early.
- Redis Stream retention is 24 hours by design; failover or long DB outage can lose a small number of clicks. Confirm operational alerts and stream persistence before M3.
- Render managed PostgreSQL/Redis topology, Grafana-compatible OTLP endpoint, and credentials remain to be supplied before deployment. Use local Compose defaults for development and CI until then; do not fabricate production secrets. The backup default is provider-managed encrypted daily backups retained for seven days.
- The performance target depends on instance size, region, Redis/DB locality, and representative load shape. Measure in staging before claiming target attainment.
- Parallel risks are UI/API contract drift, undocumented shared config edits, and migration collision. Contract freeze and disjoint Owns constrain these; any shared change stops the wave for sequential resolution.

## 8. Out of scope

Teams/workspaces/tenant administration, roles beyond normal user, QR codes, previews, custom domains, detailed analytics, email verification, password reset, social login, payments, and abuse tooling beyond configured rate limits/lockout are deferred as specified by the PRD.

## 9. Open questions

- Before M1 staging deployment, provide Render managed PostgreSQL/Redis credentials, Render account/service access, and OpenTelemetry/Grafana exporter credentials. Supply the exact domain and DNS details before deployment configuration; keep local development domain-agnostic.
- **ASSUMPTION:** Use provider-managed encrypted daily database backups with seven-day retention; revise if recovery requirements call for a longer window or separate backup target.
- GitHub Actions is the CI provider; use Render's GitHub integration or deploy hooks for deployment.
- Express serves the UI and API from one origin, using static assets unless implementation gives a concrete reason for server rendering.

## 10. Contract freeze

Before every parallel wave, the listed contracts and files are frozen. Parallel milestones may not edit them. A required change stops the wave and is made through a sequential contract milestone.

| Wave | Exact frozen files/contracts | Parallel work allowed |
|---|---|---|
| 1 | None; M1 establishes foundation. | None. |
| 2 | `package.json`, lockfile, `tsconfig.json`, lint/test config, `.env.example`, `src/config/**`, `src/db/**`, `src/auth/**`, `src/middleware/errors*`, `src/middleware/request-id*`, `prisma/schema.prisma`, `prisma/migrations/0001_*`, health/auth OpenAPI contract | M2 may add link-owned files and Prisma migration 0002 only. |
| 3 | All M1 files plus `src/links/**`, `src/api/v1/links*`, `src/validation/links*`, `src/idempotency/**`, `prisma/migrations/0002_*`, `openapi/**`, shared types, API errors, env/config, package/lockfile | M3 and M4 own disjoint backend redirect vs frontend modules. No shared edits. |
| 4 | All merged application contracts, migration history, `package.json`/lockfile, OpenAPI, shared types, config schema | M5 owns hardening/ops/test additions; any schema/API behavior change must be split into a sequential follow-up contract change. |

If exact paths differ after M1 establishes the repo, update this section in a sequential plan revision before launching parallel work.

## 11. Merge order

- Wave 1: M1 only.
- Wave 2: M2 only.
- Wave 3: merge M3 first, then M4. M3 establishes redirect behavior, cache and click metrics; M4 then merges UI-only work against the stable integrated backend. Both branches are based on `main` per parallel-work rules; integrate sequentially after both reviews, resolving no shared files by design.
- Wave 4: M5 only after Wave 3 integration passes.

## 12. Wave kickoff checklist

Every parallel milestone gets its own worktree and branch `m<NN>-<short-name>` from latest `main`; no agent creates or changes another agent's worktree. For parallel waves, use separate worktrees based on the same current `main`; PRs target `main`. Confirm branch base before opening any PR.

| Wave / milestone | Worktree and branch | Env values available to agent | Exact kickoff scope |
|---|---|---|---|
| W1 / M1 | `.worktrees/m01-skeleton`, `m01-skeleton` | Local placeholder `PORT`, PostgreSQL `DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`; no production secrets in branch. Render managed PostgreSQL/Redis and OTLP credentials injected through protected environment when supplied. | Establish repo, CI, Compose, Prisma schema/migrations, auth, health, baseline logs/traces, and deployed staging skeleton. Own only M1 paths. |
| W2 / M2 | `.worktrees/m02-links`, `m02-links` | Per-worktree local PostgreSQL/Redis URLs and port; session secret; no production credentials. | Implement link persistence/API/validation/tests/OpenAPI using M1 contracts. Own only M2 paths and reserved Prisma migration 0002. |
| W3 / M3 | `.worktrees/m03-redirect`, `m03-redirect` | Per-worktree local PostgreSQL `DATABASE_URL`, `REDIS_URL`, `PORT`; click stream local; no provider secrets. | Implement redirect/cache/click worker/load checks. Do not edit frozen shared contracts/config or M4 paths. |
| W3 / M4 | `.worktrees/m04-ui`, `m04-ui` | Per-worktree `PORT`, local API base URL, test account fixture only; no production secrets. | Implement UI screens and browser E2E against frozen API. Do not edit API, shared types, config, migrations, package files, or M3 paths. |
| W4 / M5 | `.worktrees/m05-hardening`, `m05-hardening` | Protected staging credentials as needed; isolated test DB/Redis; no `.env` reads or credential commits. | Run acceptance hardening, backup/restore drill, failure/load checks, runbooks, and production readiness. Own only M5 paths. |

**Per-wave preflight:** verify the milestone's Owns list against the freeze table; confirm independent env/database/port; inspect `git status`; make no destructive database or Git operations; confirm migrations are uniquely reserved; check credentials exist in the protected environment without printing values; and stop for a sequential contract change if any shared interface must move.
