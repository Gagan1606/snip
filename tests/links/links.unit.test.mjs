import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createLinkSchema,
  getExpirationDate,
  isAllowedDestination,
  isReservedAlias,
} from "../../src/validation/links.ts";
import { generateCode } from "../../src/links/code.ts";
import { decodeCursor, encodeCursor } from "../../src/links/cursor.ts";

describe("link input validation", () => {
  it("accepts http and https URLs up to the configured length", () => {
    assert.equal(
      createLinkSchema.safeParse({ url: "https://example.test/a?b=c" }).success,
      true,
    );
    assert.equal(
      createLinkSchema.safeParse({ url: `https://${"a".repeat(2040)}.test` })
        .success,
      false,
    );
  });

  it("rejects unsafe schemes, invalid aliases, reserved aliases, and unknown fields", () => {
    for (const url of [
      "javascript:alert(1)",
      "ftp://example.test",
      "not a url",
    ]) {
      assert.equal(createLinkSchema.safeParse({ url }).success, false);
    }
    for (const alias of [
      "ab",
      "has space",
      "underscore_name",
      "this-alias-is-way-too-long",
    ]) {
      assert.equal(
        createLinkSchema.safeParse({ url: "https://example.test", alias })
          .success,
        false,
      );
    }
    assert.equal(isReservedAlias("LOGIN"), true);
    assert.equal(
      createLinkSchema.safeParse({
        url: "https://example.test",
        ownerId: "another-user",
      }).success,
      false,
    );
  });

  it("recognizes service-owned destinations as disallowed", () => {
    assert.equal(
      isAllowedDestination("https://external.test/a", "snip.test"),
      true,
    );
    assert.equal(
      isAllowedDestination("https://snip.test/login", "snip.test"),
      false,
    );
  });
});

describe("link codes and expiry", () => {
  it("generates unique-looking seven-character alphanumeric codes", () => {
    const codes = Array.from({ length: 100 }, () => generateCode());
    assert.ok(codes.every((code) => /^[A-Za-z0-9]{7}$/.test(code)));
    assert.equal(new Set(codes).size, codes.length);
  });

  it("maps supported expiry choices to the right UTC interval", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    assert.equal(getExpirationDate("never", now), null);
    assert.equal(
      getExpirationDate("1h", now).toISOString(),
      "2026-01-01T01:00:00.000Z",
    );
    assert.equal(
      getExpirationDate("1d", now).toISOString(),
      "2026-01-02T00:00:00.000Z",
    );
    assert.equal(
      getExpirationDate("7d", now).toISOString(),
      "2026-01-08T00:00:00.000Z",
    );
    assert.equal(
      getExpirationDate("30d", now).toISOString(),
      "2026-01-31T00:00:00.000Z",
    );
  });
});

describe("link list cursors", () => {
  it("round trips the ordered timestamp/id position", () => {
    const position = {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: "00000000-0000-4000-8000-000000000001",
    };
    assert.deepEqual(decodeCursor(encodeCursor(position)), position);
  });

  it("rejects malformed or tampered cursors", () => {
    for (const cursor of [
      "!",
      "eyJpZCI6ImJhZCJ9",
      "eyJjcmVhdGVkQXQiOiJub3QtYS1kYXRlIiwiaWQiOiJ4In0=",
    ]) {
      assert.throws(() => decodeCursor(cursor));
    }
  });
});
