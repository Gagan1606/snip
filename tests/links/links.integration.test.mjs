import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { prisma } from "../../src/db/client.ts";
import { connectRedis, redis } from "../../src/db/redis.ts";
import { createApp } from "../../src/app.ts";

let server;
let baseUrl;
const password = "correct horse battery staple";

function uniqueEmail() {
  return `m2-${crypto.randomUUID()}@example.test`;
}

async function signup(email) {
  const response = await fetch(`${baseUrl}/api/v1/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 201);
}

async function login(email) {
  const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  return {
    cookie: response.headers.get("set-cookie").split(";", 1)[0],
    csrfToken: body.csrfToken,
  };
}

async function createAccount() {
  const email = uniqueEmail();
  await signup(email);
  return { email, auth: await login(email) };
}

function headers(auth, extra = {}) {
  return {
    ...(auth ? { cookie: auth.cookie, "x-csrf-token": auth.csrfToken } : {}),
    ...extra,
  };
}

async function createLink(auth, body, key = crypto.randomUUID(), extra = {}) {
  return fetch(`${baseUrl}/api/v1/links`, {
    method: "POST",
    headers: headers(auth, {
      "content-type": "application/json",
      "idempotency-key": key,
      ...extra,
    }),
    body: JSON.stringify(body),
  });
}

async function userId(email) {
  return (
    await prisma.user.findUniqueOrThrow({
      where: { emailNormalized: email },
    })
  ).id;
}

before(async () => {
  process.env.AUTH_RATE_LIMIT_MAX = "1000";
  await prisma.$connect();
  await connectRedis();
  server = createApp().listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (redis.isOpen) await redis.quit();
  await prisma.$disconnect();
});

describe("POST /api/v1/links", () => {
  it("creates a link for the authenticated user and stores its URL and expiry", async () => {
    const { email, auth } = await createAccount();
    const response = await createLink(auth, { 
      url: "https://example.test/path?x=1",
      alias: `a-${crypto.randomUUID().slice(0, 8)}`,
      expiresIn: "7d",
    });
    const owner = await userId(email);
    const row =
      response.status === 201
        ? await prisma.link.findFirst({
            where: {
              ownerId: owner,
              destinationUrl: "https://example.test/path?x=1",
            },
          })
        : null;

    assert.equal(response.status, 201);
    assert.ok(row);
    assert.equal(row.expiresAt.getTime() > Date.now(), true);
  });

  it("creates a generated short code not already assigned to a link", async () => {
    const { email, auth } = await createAccount();
    const existingCodes = new Set(
      (await prisma.link.findMany({ select: { code: true } })).map(
        (link) => link.code,
      ),
    );
    const response = await createLink(auth, {
      url: `https://generated.test/${crypto.randomUUID()}`,
    });
    const body = await response.json();
    const stored = await prisma.link.findUnique({
      where: { code: body.code },
    });

    assert.equal(response.status, 201);
    assert.match(body.code, /^[A-Za-z0-9]{7}$/);
    assert.equal(existingCodes.has(body.code), false);
    assert.ok(stored);
    assert.equal(stored.ownerId, await userId(email));
    assert.equal(stored.destinationUrl, body.originalUrl);
  });

  it("rejects invalid URLs and aliases without inserting a row", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    const beforeCount = await prisma.link.count({ where: { ownerId: owner } });
    const response = await createLink(auth, { url: "javascript:alert(1)" });
    assert.equal(response.status, 400);
    assert.equal(
      await prisma.link.count({ where: { ownerId: owner } }),
      beforeCount,
    );
  });

  it("rejects reserved aliases and URLs longer than 2048 characters", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    const beforeCount = await prisma.link.count({ where: { ownerId: owner } });
    const reserved = await createLink(auth, {
      url: "https://example.test",
      alias: "LOGIN",
    });
    const tooLong = await createLink(auth, {
      url: `https://${"a".repeat(2040)}.test`,
    });
    assert.equal(reserved.status, 400);
    assert.equal(tooLong.status, 400);
    assert.equal(
      await prisma.link.count({ where: { ownerId: owner } }),
      beforeCount,
    );
  });

  it("allows identical URLs as separate links when each request has its own key", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    const first = await createLink(auth, {
      url: "https://example.test/repeat",
    });
    const second = await createLink(auth, {
      url: "https://example.test/repeat",
    });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.notEqual((await first.json()).id, (await second.json()).id);
    assert.equal(
      await prisma.link.count({
        where: {
          ownerId: owner,
          destinationUrl: "https://example.test/repeat",
        },
      }),
      2,
    );
  });

  it("supports each expiry option and defaults to never", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    const cases = [
      [undefined, null],
      ["never", null],
      ["1h", 60 * 60_000],
      ["1d", 24 * 60 * 60_000],
      ["7d", 7 * 24 * 60 * 60_000],
      ["30d", 30 * 24 * 60 * 60_000],
    ];
    for (const [expiresIn, duration] of cases) {
      const before = Date.now();
      const response = await createLink(auth, {
        url: `https://expiry.test/${expiresIn ?? "default"}`,
        ...(expiresIn ? { expiresIn } : {}),
      });
      const after = Date.now();
      const row = await prisma.link.findFirstOrThrow({
        where: {
          ownerId: owner,
          destinationUrl: `https://expiry.test/${expiresIn ?? "default"}`,
        },
      });
      assert.equal(response.status, 201);
      if (duration === null) assert.equal(row.expiresAt, null);
      else {
        assert.ok(row.expiresAt.getTime() >= before + duration);
        assert.ok(row.expiresAt.getTime() <= after + duration);
      }
    }
  });

  it("lets exactly one concurrent request claim a custom alias", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    const alias = `claim-${crypto.randomUUID().slice(0, 8)}`;
    const responses = await Promise.all([
      createLink(auth, { url: "https://first.test", alias }),
      createLink(auth, { url: "https://second.test", alias }),
    ]);
    assert.deepEqual(
      responses.map((response) => response.status).sort(),
      [201, 409],
    );
    assert.equal(await prisma.link.count({ where: { code: alias } }), 1);
    assert.equal(
      await prisma.link.count({ where: { ownerId: owner, code: alias } }),
      1,
    );
  });

  it("rejects a missing idempotency key without creating a link", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    const response = await fetch(`${baseUrl}/api/v1/links`, {
      method: "POST",
      headers: headers(auth, { "content-type": "application/json" }),
      body: JSON.stringify({ url: "https://example.test/no-key" }),
    });
    assert.equal(response.status, 400);
    assert.equal(await prisma.link.count({ where: { ownerId: owner } }), 0);
  });

  it("rejects unauthenticated creation without inserting a row", async () => {
    const response = await createLink(null, { url: "https://example.test" });
    assert.equal(response.status, 401);
    assert.equal(
      await prisma.link.count({
        where: { destinationUrl: "https://example.test" },
      }),
      0,
    );
  });

  it("does not grant authority from a caller-supplied role", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    const response = await createLink(
      auth,
      { url: "https://example.test/role", role: "admin" },
      crypto.randomUUID(),
      { "x-user-role": "admin" },
    );
    assert.equal(response.status, 400);
    assert.equal(await prisma.link.count({ where: { ownerId: owner } }), 0);
  });

  it("rejects attempts to assign a link to another user's account", async () => {
    const first = await createAccount();
    const other = await createAccount();
    const owner = await userId(first.email);
    const otherOwner = await userId(other.email);
    const response = await createLink(first.auth, {
      url: "https://example.test/owner-spoof",
      ownerId: otherOwner,
    });
    assert.equal(response.status, 400);
    assert.equal(await prisma.link.count({ where: { ownerId: owner } }), 0);
    assert.equal(
      await prisma.link.count({ where: { ownerId: otherOwner } }),
      0,
    );
  });

  it("scopes the idempotency key to the authenticated owner", async () => {
    const first = await createAccount();
    const second = await createAccount();
    const firstOwner = await userId(first.email);
    const secondOwner = await userId(second.email);
    const key = crypto.randomUUID();
    const a = await createLink(
      first.auth,
      { url: "https://example.test/same" },
      key,
    );
    const b = await createLink(
      second.auth,
      { url: "https://example.test/same" },
      key,
    );
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.equal(
      await prisma.link.count({
        where: {
          ownerId: { in: [firstOwner, secondOwner] },
          destinationUrl: "https://example.test/same",
        },
      }),
      2,
    );
  });

  it("replays a matching idempotency key and rejects a body mismatch", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    const key = crypto.randomUUID();
    const first = await createLink(
      auth,
      { url: "https://example.test/first" },
      key,
    );
    const replay = await createLink(
      auth,
      { url: "https://example.test/first" },
      key,
    );
    const mismatch = await createLink(
      auth,
      { url: "https://example.test/other" },
      key,
    );
    assert.equal(first.status, 201);
    assert.equal(replay.status, 201);
    assert.deepEqual(await replay.json(), await first.json());
    assert.equal(mismatch.status, 409);
    assert.equal(await prisma.link.count({ where: { ownerId: owner } }), 1);
  });

  it("rate limits link creation without persisting an over-limit request", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    await redis.set(`snip:rate:links:create:${owner}`, "20", { EX: 3600 });
    const response = await createLink(auth, {
      url: "https://example.test/limited",
    });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "3600");
    assert.equal(await prisma.link.count({ where: { ownerId: owner } }), 0);
  });
});

describe("GET /api/v1/links", () => {
  it("returns only the caller's links, newest first, in pages of ten", async () => {
    const first = await createAccount();
    const second = await createAccount();
    const owner = await userId(first.email);
    for (let index = 0; index < 12; index += 1) {
      const response = await createLink(first.auth, {
        url: `https://example.test/${index}`,
      });
      assert.equal(response.status, 201);
    }
    await createLink(second.auth, { url: "https://other.test/private" });
    const response = await fetch(`${baseUrl}/api/v1/links`, {
      headers: headers(first.auth),
    });
    const body = await response.json();
    const persisted = await prisma.link.count({ where: { ownerId: owner } });

    assert.equal(response.status, 200);
    assert.equal(body.items.length, 10);
    assert.ok(body.nextCursor);
    assert.ok(
      body.items.every((item) => !JSON.stringify(item).includes("other.test")),
    );
    assert.equal(persisted, 12);
  });

  it("rejects a malformed cursor without changing database state", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    const response = await fetch(`${baseUrl}/api/v1/links?cursor=not-valid`, {
      headers: headers(auth),
    });
    assert.equal(response.status, 400);
    assert.equal(await prisma.link.count({ where: { ownerId: owner } }), 0);
  });

  it("rejects unauthenticated listing", async () => {
    const response = await fetch(`${baseUrl}/api/v1/links`);
    assert.equal(response.status, 401);
  });

  it("does not widen the result when a caller claims another role", async () => {
    const first = await createAccount();
    const second = await createAccount();
    await createLink(first.auth, { url: "https://first.test/private" });
    await createLink(second.auth, { url: "https://second.test/private" });
    const response = await fetch(`${baseUrl}/api/v1/links`, {
      headers: headers(first.auth, { "x-user-role": "admin" }),
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.items.length, 1);
    assert.ok(JSON.stringify(body).includes("first.test"));
    assert.ok(!JSON.stringify(body).includes("second.test"));
  });

  it("keeps users isolated from one another's link records", async () => {
    const first = await createAccount();
    const second = await createAccount();
    await createLink(first.auth, { url: "https://first.test/private" });
    await createLink(second.auth, { url: "https://second.test/private" });
    const response = await fetch(`${baseUrl}/api/v1/links`, {
      headers: headers(first.auth),
    });
    const body = await response.json();
    assert.equal(body.items.length, 1);
    assert.ok(!JSON.stringify(body).includes("second.test"));
  });

  it("keeps cursor pagination stable when new links are inserted", async () => {
    const { auth } = await createAccount();
    for (let index = 0; index < 11; index += 1) {
      await createLink(auth, { url: `https://stable.test/${index}` });
    }
    const first = await (
      await fetch(`${baseUrl}/api/v1/links`, { headers: headers(auth) })
    ).json();
    await createLink(auth, { url: "https://stable.test/new" });
    const second = await (
      await fetch(
        `${baseUrl}/api/v1/links?cursor=${encodeURIComponent(first.nextCursor)}`,
        { headers: headers(auth) },
      )
    ).json();
    const ids = new Set(
      [...first.items, ...second.items].map((item) => item.id),
    );
    assert.equal(ids.size, 11);
    assert.equal(second.items.length, 1);
  });

  it("does not skip or duplicate links created concurrently across cursor pages", async () => {
    const { auth } = await createAccount();
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        createLink(auth, { url: `https://parallel.test/${index}` }),
      ),
    );
    assert.ok(results.every((response) => response.status === 201));
    const first = await (
      await fetch(`${baseUrl}/api/v1/links`, { headers: headers(auth) })
    ).json();
    const second = await (
      await fetch(
        `${baseUrl}/api/v1/links?cursor=${encodeURIComponent(first.nextCursor)}`,
        { headers: headers(auth) },
      )
    ).json();
    const ids = [...first.items, ...second.items].map((item) => item.id);
    assert.equal(first.items.length, 10);
    assert.equal(second.items.length, 2);
    assert.equal(new Set(ids).size, 12);
  });

  it("sends and receives the cursor through query params and rejects unknown params", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    for (let index = 0; index < 11; index += 1) {
      await createLink(auth, { url: `https://cursor.test/${index}` });
    }

    const firstResponse = await fetch(`${baseUrl}/api/v1/links`, {
      headers: headers(auth),
    });
    const firstPage = await firstResponse.json();
    assert.equal(firstResponse.status, 200);
    assert.equal(firstPage.items.length, 10);
    assert.equal(typeof firstPage.nextCursor, "string");

    const nextPageUrl = new URL(`${baseUrl}/api/v1/links`);
    nextPageUrl.searchParams.set("cursor", firstPage.nextCursor);
    const nextResponse = await fetch(nextPageUrl, {
      headers: headers(auth),
    });
    const nextPage = await nextResponse.json();
    const ids = [...firstPage.items, ...nextPage.items].map((item) => item.id);
    assert.equal(nextResponse.status, 200);
    assert.equal(nextPage.items.length, 1);
    assert.equal(nextPage.nextCursor, null);
    assert.equal(new Set(ids).size, 11);

    nextPageUrl.searchParams.set("limit", "1");
    const invalidParams = await fetch(nextPageUrl, {
      headers: headers(auth),
    });
    assert.equal(invalidParams.status, 400);
    assert.equal(await prisma.link.count({ where: { ownerId: owner } }), 11);
  });

  it("rate limits list requests without changing stored links", async () => {
    const { email, auth } = await createAccount();
    const owner = await userId(email);
    await createLink(auth, { url: "https://example.test/list-limit" });
    await redis.set(`snip:rate:links:read:${owner}`, "60", { EX: 60 });
    const response = await fetch(`${baseUrl}/api/v1/links`, {
      headers: headers(auth),
    });
    assert.equal(response.status, 429);
    assert.equal(await prisma.link.count({ where: { ownerId: owner } }), 1);
  });
});

describe("DELETE /api/v1/links/:id", () => {
  it("soft deletes an owned link and replays idempotently", async () => {
    const { email, auth } = await createAccount();
    const created = await createLink(auth, {
      url: "https://example.test/delete",
    });
    const body = await created.json();
    const owner = await userId(email);
    const key = crypto.randomUUID();
    const remove = () =>
      fetch(`${baseUrl}/api/v1/links/${body.id}`, {
        method: "DELETE",
        headers: headers(auth, { "idempotency-key": key }),
      });
    const response = await remove();
    const replay = await remove();
    const row = await prisma.link.findUnique({ where: { id: body.id } });
    assert.equal(response.status, 204);
    assert.equal(replay.status, 204);
    assert.ok(row.deletedAt instanceof Date);
    assert.equal(row.ownerId, owner);
  });

  it("rejects malformed IDs without deleting any links", async () => {
    const { email, auth } = await createAccount();
    await createLink(auth, { url: "https://example.test/keep" });
    const owner = await userId(email);
    const response = await fetch(`${baseUrl}/api/v1/links/not-a-uuid`, {
      method: "DELETE",
      headers: headers(auth, { "idempotency-key": crypto.randomUUID() }),
    });
    assert.equal(response.status, 400);
    assert.equal(
      await prisma.link.count({ where: { ownerId: owner, deletedAt: null } }),
      1,
    );
  });

  it("rejects unauthenticated deletion without changing the row", async () => {
    const { auth } = await createAccount();
    const created = await createLink(auth, {
      url: "https://example.test/protected",
    });
    const body = await created.json();
    const response = await fetch(`${baseUrl}/api/v1/links/${body.id}`, {
      method: "DELETE",
      headers: { "idempotency-key": crypto.randomUUID() },
    });
    assert.equal(response.status, 401);
    assert.equal(
      (await prisma.link.findUnique({ where: { id: body.id } })).deletedAt,
      null,
    );
  });

  it("does not let a caller role claim change deletion authority", async () => {
    const { auth: ownerAuth } = await createAccount();
    const { auth: otherAuth } = await createAccount();
    const created = await createLink(ownerAuth, {
      url: "https://example.test/role-delete",
    });
    const body = await created.json();
    const response = await fetch(`${baseUrl}/api/v1/links/${body.id}`, {
      method: "DELETE",
      headers: headers(otherAuth, {
        "idempotency-key": crypto.randomUUID(),
        "x-user-role": "admin",
      }),
    });
    assert.equal(response.status, 404);
    assert.equal(
      (await prisma.link.findUnique({ where: { id: body.id } })).deletedAt,
      null,
    );
  });

  it("returns 404 and preserves the link when another user tries to delete it", async () => {
    const { auth: ownerAuth } = await createAccount();
    const { auth: otherAuth } = await createAccount();
    const created = await createLink(ownerAuth, {
      url: "https://example.test/cross-user",
    });
    const body = await created.json();
    const response = await fetch(`${baseUrl}/api/v1/links/${body.id}`, {
      method: "DELETE",
      headers: headers(otherAuth, { "idempotency-key": crypto.randomUUID() }),
    });
    const row = await prisma.link.findUnique({ where: { id: body.id } });
    assert.equal(response.status, 404);
    assert.equal(row.deletedAt, null);
  });

  it("rejects an idempotency key reused for a different operation target", async () => {
    const { auth } = await createAccount();
    const first = await createLink(auth, { url: "https://example.test/one" });
    const second = await createLink(auth, { url: "https://example.test/two" });
    const firstBody = await first.json();
    const secondBody = await second.json();
    const key = crypto.randomUUID();
    const request = (id) =>
      fetch(`${baseUrl}/api/v1/links/${id}`, {
        method: "DELETE",
        headers: headers(auth, { "idempotency-key": key }),
      });
    assert.equal((await request(firstBody.id)).status, 204);
    assert.equal((await request(secondBody.id)).status, 409);
    assert.equal(
      (await prisma.link.findUnique({ where: { id: secondBody.id } }))
        .deletedAt,
      null,
    );
  });

  it("rate limits deletes without soft-deleting the target", async () => {
    const { email, auth } = await createAccount();
    const created = await createLink(auth, {
      url: "https://example.test/delete-limit",
    });
    const body = await created.json();
    const owner = await userId(email);
    await redis.set(`snip:rate:links:delete:${owner}`, "60", { EX: 60 });
    const response = await fetch(`${baseUrl}/api/v1/links/${body.id}`, {
      method: "DELETE",
      headers: headers(auth, { "idempotency-key": crypto.randomUUID() }),
    });
    assert.equal(response.status, 429);
    assert.equal(
      (await prisma.link.findUnique({ where: { id: body.id } })).deletedAt,
      null,
    );
  });
});
