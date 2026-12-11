# M4 Implementation Plan — User interface and complete user journey

## Scope

Implement the visitor signup/login screens and the authenticated dashboard in the M4-owned frontend paths: `src/web/` (or `web/` only if the existing app structure requires it), `public/`, frontend-specific styles/assets, and `tests/e2e/ui*`. Consume the frozen M1/M2 API and auth contracts. Do not change API routes, shared types, configuration, dependencies, migrations, or backend code.

## Pre-implementation findings

- The Express app currently mounts only API and health routes; it does not serve a frontend.
- Auth is same-origin cookie based. Login returns a CSRF token, and link creation/deletion require `X-CSRF-Token`; link creation also requires an `Idempotency-Key`.
- Link listing returns the caller's links in pages of ten. Delete is soft-delete and ownership-scoped by the API. UI must use server-returned short URLs and safely render destination URLs as text.
- The project has no existing frontend or browser E2E framework, and `package.json` is frozen for this parallel wave. Tooling/dependency needs must be reported before implementation if the allowed frontend-owned paths cannot support the required browser checks.
- The spec has no elevated user roles or separate tenant model. Wrong-role cases therefore do not apply; ownership isolation is the relevant boundary and remains enforced by the API.

## Implementation sequence (after approval)

1. Add failing UI journey coverage first, using the available browser tooling if present and the real local Express/Postgres/Redis services. Cover signup → login → create → copy → list → confirmed delete, empty/loading/success/error feedback, invalid form values, session expiry, safe URL rendering, and a phone-width viewport. Assert persisted link state through the journey, not only visible status text.
2. Build accessible signup and login screens with client-side feedback while treating server validation as authoritative.
3. Build the dashboard with URL/optional alias/expiry form, empty and paginated list states, clipboard feedback, and a confirmation step before deletion. Send CSRF and idempotency headers as required by the frozen API. On 401/session expiry, clear client session state and route to login with a readable notice.
4. Serve the frontend from the existing Express application using M4-owned frontend files only. Keep API response data text-escaped and avoid unsafe HTML insertion or navigation based on untrusted markup.
5. Run the focused UI E2E checks, then the full test suite, lint, typecheck, and production build. Use this worktree's configured database and Redis only; do not reset or drop databases.

## Acceptance criteria

- Exactly three user-facing screens: signup, login, and dashboard.
- Signup/login lead to a persistent cookie-backed session across refresh; logout/session expiry return the user to login with clear feedback.
- Dashboard creates a link, displays the returned short URL and link details, supports copy, lists ten per page, and confirms before delete.
- Empty, loading, success, validation-error, API-error, and session-expiry states are understandable and accessible.
- Layout works at desktop and phone widths; destination URLs are rendered safely and visually truncated without changing their stored value.
- UI E2E uses live API services backed by real PostgreSQL/Redis and verifies create/delete database side effects.
- All touched implementation and E2E files are within M4 Owns.

## Risks / decisions to resolve during implementation

- No browser automation dependency or browser test script is present, while dependency and package files are frozen. First check whether a suitable browser runner is already available in the worktree/environment; if not, stop and report the required shared-file/dependency change instead of editing it.
- The current app has no static-serving integration. The serving entry point must be implemented within `src/web/` and mounted only if an M4-owned integration point exists; `src/app.ts` is outside M4 Owns. If mounting requires editing it, stop and report the contract/ownership conflict.
- “Wrong role” is inapplicable because the product defines only normal users; cross-user link isolation is covered through the UI/API journey and remains an API responsibility.

## Files expected

- New frontend implementation under `src/web/` and/or `public/`.
- New UI E2E test file(s) under `tests/e2e/ui*`.
- This plan file, explicitly requested as M4 Step 1.

No other paths are authorized by this plan.
