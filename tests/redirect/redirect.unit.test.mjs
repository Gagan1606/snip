import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cacheTtlSeconds,
  getRedirectOutcome,
} from "../../src/redirect/policy.ts";

describe("redirect policy", () => {
  it("distinguishes missing, deleted, expired, and active links", () => {
    const now = new Date("2026-12-09T12:00:00.000Z");
    assert.equal(getRedirectOutcome(null, now), "not_found");
    assert.equal(
      getRedirectOutcome({ deletedAt: now, expiresAt: null }, now),
      "not_found",
    );
    assert.equal(
      getRedirectOutcome(
        { deletedAt: null, expiresAt: new Date(now - 1) },
        now,
      ),
      "expired",
    );
    assert.equal(
      getRedirectOutcome(
        { deletedAt: null, expiresAt: new Date(now.getTime() + 1) },
        now,
      ),
      "redirect",
    );
    assert.equal(
      getRedirectOutcome({ deletedAt: null, expiresAt: null }, now),
      "redirect",
    );
  });

  it("bounds cache TTL by configured maximum and link expiry", () => {
    const now = new Date("2026-12-09T12:00:00.000Z");
    assert.equal(cacheTtlSeconds(null, now, 300), 300);
    assert.equal(
      cacheTtlSeconds(new Date(now.getTime() + 30_000), now, 300),
      30,
    );
    assert.equal(cacheTtlSeconds(now, now, 300), 0);
    assert.equal(cacheTtlSeconds(new Date(now.getTime() - 1), now, 300), 0);
  });
});
