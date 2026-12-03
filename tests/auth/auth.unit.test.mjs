import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashPassword, verifyPassword } from "../../src/auth/password.ts";
import { normalizeEmail } from "../../src/auth/validation.ts";

describe("authentication logic", () => {
  it("normalizes email consistently for uniqueness checks", () => {
    assert.equal(normalizeEmail("  USER@Example.COM  "), "user@example.com");
  });

  it("hashes passwords and verifies only the original password", async () => {
    const password = "correct horse battery staple";
    const hash = await hashPassword(password);

    assert.notEqual(hash, password);
    assert.equal(await verifyPassword(password, hash), true);
    assert.equal(await verifyPassword("wrong password", hash), false);
  });
});
