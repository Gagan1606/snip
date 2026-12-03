PRD: Snip – Minimal URL Shortener
Version 1.0 · Built via agentic coding · Scope: small feature set, production-grade system qualities
1. Overview
Snip lets a user paste a long URL and get a short link. Visiting the short link redirects to the original URL, and the owner can see how many times it was clicked. The feature set is deliberately tiny. The point is that the system around it behaves like a real production service: persistent storage, caching, rate limiting, auth, validation, logging, health checks, and tests.
2. Goals and Non-Goals
Goals
• Shorten a URL, redirect fast, count clicks.
• Behave like a robust, secure, observable service despite the small feature set.
Non-Goals (explicitly out of scope)
• Teams, workspaces, roles beyond a normal user
• QR codes, link previews, custom domains
• Detailed analytics (geo, device, referrer)
• Password reset, email verification, social login
• Payments
3. Users
• Visitor: anyone who opens a short link. No account needed.
• Registered user: has an account, creates and manages their own short links.
4. Functional Requirements
4.1 Accounts
• FR-1 A visitor can sign up with email and password.
• FR-2 Email must be unique. Signing up with an existing email returns a clear error.
• FR-3 Password must be at least 8 characters.
• FR-4 A user can log in with email and password and stays logged in across page refreshes until they log out or the session expires.
• FR-5 A user can log out, which invalidates the session immediately.
• FR-6 Wrong credentials return a generic error that does not reveal whether the email exists.
4.2 Creating Short Links
• FR-7 A logged-in user can submit a long URL and receive a short link.
• FR-8 Only http and https URLs are accepted. Anything else is rejected with a clear message.
• FR-9 Maximum accepted URL length is 2048 characters.
• FR-10 Each short link gets a unique, randomly generated code of 7 characters (letters and digits). Collisions are handled automatically by generating a new code.
• FR-11 The user may optionally provide a custom alias (3–20 characters, letters, digits, and hyphens). If taken, return a clear "alias already in use" error.
• FR-12 The user may optionally set an expiry (1 hour, 1 day, 7 days, 30 days, or never). Default is never.
• FR-13 A reserved list of words (for example login, signup, api, admin, health) cannot be used as aliases.
• FR-14 Submitting the same long URL twice creates two separate short links (no deduplication).
4.3 Redirecting
• FR-15 Opening a short link redirects the visitor to the original URL.
• FR-16 If the code does not exist, show a simple "link not found" page with a 404 status.
• FR-17 If the link has expired, show a simple "link expired" page with a 410 status.
• FR-18 If the link was deleted by its owner, behave exactly like a non-existent link (404).
• FR-19 Every successful redirect increments that link's click count.
• FR-20 Click counting must never slow down or block the redirect, and a failure in counting must never break the redirect.
4.4 Managing Links
• FR-21 A logged-in user sees a list of only their own links, newest first.
• FR-22 Each row shows: short link, original URL (truncated visually), created date, expiry (or "never"), and click count.
• FR-23 The list is paginated, 10 links per page.
• FR-24 A user can copy a short link to the clipboard with one click.
• FR-25 A user can delete one of their own links, with a confirmation step.
• FR-26 A user can never view, modify, or delete another user's links. Attempts return 404.
4.5 User Interface
• FR-27 The UI has only these screens: Sign up, Log in, and a single Dashboard (create-link form on top, link list below).
• FR-28 Every action shows clear feedback: loading state, success message, or readable error.
• FR-29 Empty state: a new user with no links sees a short helpful message instead of a blank table.
• FR-30 UI works on both desktop and phone-width screens.
5. Non-Functional Requirements
5.1 Data Storage
• NFR-1 All users, links, and click counts live in a persistent relational database. Nothing important is stored only in memory or local files.
• NFR-2 Database schema changes are applied through versioned migrations, so a fresh environment can be built from scratch with one command.
• NFR-3 Uniqueness of email and of short code/alias is enforced by the database itself, not just application checks.
• NFR-4 Short code lookups are indexed and stay fast as the table grows.
• NFR-5 Deleting a link is a soft delete (marked deleted, retained), so it can be audited or restored manually.
• NFR-6 Passwords are stored only as salted, slow hashes. Plaintext passwords are never stored or logged.
• NFR-7 A documented backup and restore procedure exists for the database.
5.2 Caching
• NFR-8 Redirect lookups are served from a cache first and fall back to the database on a miss, then populate the cache.
• NFR-9 Cache entries expire automatically and respect link expiry (an expired link is never served from cache).
• NFR-10 Deleting a link immediately invalidates its cache entry.
• NFR-11 If the cache is unavailable, redirects still work by falling back to the database.
5.3 Rate Limiting
• NFR-12 Rate limits apply per client (IP for anonymous requests, per user for logged-in requests).
• NFR-13 Suggested limits (configurable): signup and login attempts 5 per minute per IP; link creation 20 per hour per user; redirects 120 per minute per IP; all other API calls 60 per minute per user.
• NFR-14 Exceeding a limit returns HTTP 429 with a Retry-After header and a human-readable message.
• NFR-15 Responses include headers that tell the client their remaining quota.
• NFR-16 Rate limit counters are shared and persistent across app restarts, not stored in a single process's memory.
• NFR-17 Repeated failed logins on one account trigger a temporary lockout (for example 15 minutes after 5 failures).
5.4 Security
• NFR-18 All traffic is expected to run over HTTPS in production.
• NFR-19 Session tokens are stored in secure, HTTP-only cookies and expire after a fixed period (for example 7 days).
• NFR-20 Protection against common attacks: SQL injection, cross-site scripting, and cross-site request forgery.
• NFR-21 All input is validated and sanitized on the server regardless of any client-side checks.
• NFR-22 Open-redirect abuse is limited: URLs pointing at the service's own domain are rejected to prevent redirect loops.
• NFR-23 Secrets (database credentials, session secret) come from environment configuration and are never committed to source control.
• NFR-24 CORS is restricted to the app's own frontend origin.
• NFR-25 Standard security headers are set on all responses.
5.5 Performance
• NFR-26 Redirect response time: p95 under 50 ms on a cache hit, under 200 ms on a cache miss, measured at the server.
• NFR-27 Other API calls: p95 under 300 ms.
• NFR-28 The system should sustain at least 100 redirects per second on a single modest instance without errors.
• NFR-29 Click counting is done asynchronously or batched so it does not add latency to the redirect path.
5.6 Reliability and Availability
• NFR-30 The service exposes a health endpoint that reports whether the app, database, and cache are reachable.
• NFR-31 The app shuts down gracefully, finishing in-flight requests before exiting.
• NFR-32 Database and cache connections use pooling and reconnect automatically after transient failures.
• NFR-33 Outgoing and internal operations have sensible timeouts so nothing hangs indefinitely.
• NFR-34 Any unexpected error returns a consistent, safe error response and never leaks stack traces or internals to the client.
5.7 Observability
• NFR-35 Structured logs (machine-readable) for every request: method, path, status, duration, and a unique request ID.
• NFR-36 The request ID is returned in a response header so a user report can be traced to logs.
• NFR-37 Errors are logged with full detail server-side, with passwords and tokens never included.
• NFR-38 Basic metrics are exposed: request counts, error counts, latency, cache hit rate, and rate-limit rejections.
5.8 API Quality
• NFR-39 The backend exposes a documented REST API, with an auto-generated or maintained API reference.
• NFR-40 All errors use one consistent JSON shape (error code, message, request ID).
• NFR-41 List endpoints are paginated with a stable ordering.
• NFR-42 The API is versioned (for example under /api/v1).
5.9 Configuration and Deployment
• NFR-43 All environment-specific settings (ports, DB/cache addresses, rate limits, session lifetime, base URL) are configurable without code changes.
• NFR-44 The app starts with a single command that brings up the whole system locally (app, database, cache).
• NFR-45 The app is containerized and runs identically in development and production.
• NFR-46 The app fails fast on startup with a clear message if required configuration is missing.
• NFR-47 A CI pipeline runs lint, tests, and a build on every push.
5.10 Testing and Quality
• NFR-48 Unit tests cover core logic: code generation, URL validation, expiry handling, and rate-limit logic.
• NFR-49 Integration tests cover each API endpoint against a real test database, including auth failures, ownership checks, and rate-limit responses.
• NFR-50 At least one end-to-end test covers: sign up, create a link, open it, see the click count increase, delete it, open it again and get a 404.
• NFR-51 A basic load test script exists to verify the redirect performance target.
• NFR-52 Code is linted and formatted automatically with one consistent style.
5.11 Maintainability
• NFR-53 A README explains what the system does, how to run it, how to test it, and the meaning of every configuration setting.
• NFR-54 Key decisions (why this database, why this cache, how the limits were chosen) are recorded in a short decision log.
6. Acceptance Criteria (Definition of Done)
The project is complete when all of these are true:
1.  A new person can clone the project, run one command, and have the full system running locally.
2.  The end-to-end scenario in NFR-50 passes.
3.  Hitting any rate-limited endpoint past its limit returns 429 with Retry-After.
4.  Stopping the cache does not break redirects.
5.  Restarting the app loses no data and does not reset rate-limit counters.
6.  The load test meets the NFR-28 and NFR-26 targets.
7.  The health endpoint accurately reflects a database or cache outage.
8.  No plaintext passwords or secrets appear in the code or logs.
9.  CI is green.
7. Edge Cases to Handle
• Two users trying to claim the same alias at the same moment: exactly one succeeds.
• A link expires between the cache check and the redirect: the visitor gets the expired page, not a redirect.
• A URL with unusual characters or non-English text is stored and redirected correctly.
• Very long or malformed URLs are rejected without crashing.
• A user deletes a link while someone is opening it: either outcome is acceptable, but no crash.
• Click counts stay correct under many simultaneous visits (no lost updates).
• Session expires while the user is on the dashboard: they are sent to log in with a clear message.
8. Success Metrics
• 100% of acceptance criteria met.
• Zero unhandled errors during the end-to-end and load tests.
• Test suite passes on a clean machine from a fresh clone.