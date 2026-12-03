import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { prisma } from "../../src/db/client.ts";
import { connectRedis, redis } from "../../src/db/redis.ts";
import { createApp } from "../../src/app.ts";
import { loadConfig } from "../../src/config/env.ts";

let server;
let baseUrl;

function uniqueEmail() {
  return `m1-${crypto.randomUUID()}@example.test`;
}

function cookieFrom(response) {
  const cookie = response.headers.get("set-cookie");
  assert.ok(cookie, "expected a session cookie");
  return cookie.split(";", 1)[0];
}

async function json(response) {
  return response.json();
}

async function signup(email, password = "correct horse battery staple") {
  return fetch(`${baseUrl}/api/v1/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
}

async function login(email, password = "correct horse battery staple") {
  return fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
}

async function account(email) {
  return prisma.user.findUnique({
    where: { emailNormalized: email.toLowerCase() },
  });
}

before(async () => {
  process.env.AUTH_RATE_LIMIT_MAX = "1000";
  await prisma.$connect();
  await connectRedis();
  const app = createApp();
  server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (redis.isOpen) await redis.quit();
  await prisma.$disconnect();
});

describe("POST /api/v1/auth/signup", () => {
  it("creates a user without storing the plaintext password", async () => {
    const email = uniqueEmail();
    const response = await signup(email);
    const user = await account(email);

    assert.equal(response.status, 201);
    assert.ok(user);
    assert.notEqual(user.passwordHash, "correct horse battery staple");
    assert.equal(user.emailNormalized, email);
  });

  it("rejects invalid input without creating a user", async () => {
    const email = uniqueEmail();
    const response = await signup(email, "short");

    assert.equal(response.status, 400);
    assert.equal(await account(email), null);
  });

  it("allows anonymous access by design and reports duplicate email without another row", async () => {
    const email = uniqueEmail();
    assert.equal((await signup(email)).status, 201);
    const countBefore = await prisma.user.count({
      where: { emailNormalized: email },
    });
    const duplicate = await signup(email);
    const countAfter = await prisma.user.count({
      where: { emailNormalized: email },
    });

    assert.equal(duplicate.status, 409);
    assert.equal(countBefore, 1);
    assert.equal(countAfter, 1);
  });

  it("does not accept a client-supplied role or tenant as account authority", async () => {
    const email = uniqueEmail();
    const response = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email,
        password: "correct horse battery staple",
        role: "admin",
        tenantId: crypto.randomUUID(),
      }),
    });
    const user = await account(email);

    assert.equal(response.status, 400);
    assert.equal(user, null);
  });
});

describe("POST /api/v1/auth/login", () => {
  it("creates a server-side session and sets secure cookie attributes", async () => {
    const email = uniqueEmail();
    await signup(email);
    const response = await login(email);
    const cookie = cookieFrom(response);
    const user = await account(email);

    assert.equal(response.status, 200);
    assert.match(response.headers.get("set-cookie"), /httponly/i);
    assert.match(response.headers.get("set-cookie"), /secure/i);
    assert.match(response.headers.get("set-cookie"), /samesite=lax/i);
    assert.ok(
      await prisma.session.count({
        where: { userId: user.id, revokedAt: null },
      }),
    );
    assert.ok(cookie.length > 0);
    const body = await json(response);
    assert.ok(body.csrfToken);
    assert.equal(JSON.stringify(body).includes(user.passwordHash), false);
  });

  it("rejects invalid credentials generically and creates no session", async () => {
    const email = uniqueEmail();
    await signup(email);
    const response = await login(email, "incorrect password");
    const unknownAccountResponse = await login(
      uniqueEmail(),
      "incorrect password",
    );
    const body = await json(response);
    const unknownAccountBody = await json(unknownAccountResponse);

    assert.equal(response.status, 401);
    assert.equal(
      await prisma.session.count({
        where: { user: { emailNormalized: email } },
      }),
      0,
    );
    assert.equal(body.error.code, unknownAccountBody.error.code);
    assert.equal(body.error.message, unknownAccountBody.error.message);
  });

  it("rejects malformed input without creating a session", async () => {
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });

    assert.equal(response.status, 400);
    assert.equal(response.headers.has("set-cookie"), false);
  });

  it("is anonymously accessible by design and does not create a session for an unknown account", async () => {
    const response = await login(uniqueEmail());

    assert.equal(response.status, 401);
    assert.equal(response.headers.has("set-cookie"), false);
  });

  it("does not create an elevated role or tenant when supplied by the caller", async () => {
    const email = uniqueEmail();
    await signup(email);
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email,
        password: "correct horse battery staple",
        role: "admin",
      }),
    });
    assert.equal(response.status, 400);
    assert.equal(response.headers.has("set-cookie"), false);
    assert.equal(
      await prisma.session.count({
        where: { user: { emailNormalized: email } },
      }),
      0,
    );
  });

  it("locks an account after repeated failed attempts and keeps returning the generic failure", async () => {
    const email = uniqueEmail();
    await signup(email);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      assert.equal((await login(email, "incorrect password")).status, 401);
    }
    const user = await account(email);
    const response = await login(email);

    assert.ok(user.lockedUntil instanceof Date);
    assert.ok(user.lockedUntil > new Date());
    assert.equal(response.status, 401);
    assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0);
  });
});

describe("authentication rate limits", () => {
  it("returns 429 with retry headers and does not create a second account", async () => {
    const existingKeys = await redis.keys("snip:rate:auth:*");
    if (existingKeys.length) await redis.del(existingKeys);
    const limitedServer = createApp({
      ...loadConfig(),
      AUTH_RATE_LIMIT_MAX: 1,
    }).listen(0);
    await new Promise((resolve, reject) => {
      limitedServer.once("listening", resolve);
      limitedServer.once("error", reject);
    });
    const address = limitedServer.address();
    const limitedBaseUrl = `http://127.0.0.1:${address.port}`;
    const firstEmail = uniqueEmail();
    const secondEmail = uniqueEmail();
    try {
      const first = await fetch(`${limitedBaseUrl}/api/v1/auth/signup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: firstEmail,
          password: "correct horse battery staple",
        }),
      });
      const second = await fetch(`${limitedBaseUrl}/api/v1/auth/signup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: secondEmail,
          password: "correct horse battery staple",
        }),
      });

      assert.equal(first.status, 201);
      assert.equal(second.status, 429);
      assert.equal(second.headers.get("retry-after"), "60");
      assert.equal(second.headers.get("ratelimit-limit"), "1");
      assert.equal((await account(firstEmail)) !== null, true);
      assert.equal(await account(secondEmail), null);
    } finally {
      await new Promise((resolve) => limitedServer.close(resolve));
    }
  });
});

describe("POST /api/v1/auth/logout", () => {
  it("requires a session and CSRF token", async () => {
    const response = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: "POST",
    });
    assert.equal(response.status, 401);
  });

  it("rejects missing CSRF proof without revoking the session", async () => {
    const email = uniqueEmail();
    await signup(email);
    const signedIn = await login(email);
    const cookie = cookieFrom(signedIn);
    const sessionCount = await prisma.session.count({
      where: { user: { emailNormalized: email }, revokedAt: null },
    });
    const response = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: { cookie },
    });

    assert.equal(response.status, 403);
    assert.equal(
      await prisma.session.count({
        where: { user: { emailNormalized: email }, revokedAt: null },
      }),
      sessionCount,
    );
  });

  it("revokes the current session and clears its cookie", async () => {
    const email = uniqueEmail();
    await signup(email);
    const signedIn = await login(email);
    const cookie = cookieFrom(signedIn);
    const csrfToken = (await json(signedIn)).csrfToken;
    const response = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: { cookie, "x-csrf-token": csrfToken },
    });
    const activeSessions = await prisma.session.count({
      where: { user: { emailNormalized: email }, revokedAt: null },
    });

    assert.equal(response.status, 204);
    assert.equal(activeSessions, 0);
    assert.match(response.headers.get("set-cookie"), /max-age=0/i);
  });

  it("cannot revoke another user session through the caller cookie", async () => {
    const firstEmail = uniqueEmail();
    const secondEmail = uniqueEmail();
    await signup(firstEmail);
    await signup(secondEmail);
    const firstLogin = await login(firstEmail);
    const secondLogin = await login(secondEmail);
    const response = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: {
        cookie: cookieFrom(firstLogin),
        "x-csrf-token": (await json(firstLogin)).csrfToken,
      },
    });

    assert.equal(response.status, 204);
    assert.equal(
      await prisma.session.count({
        where: { user: { emailNormalized: secondEmail }, revokedAt: null },
      }),
      1,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/me`, {
          headers: { cookie: cookieFrom(secondLogin) },
        })
      ).status,
      200,
    );
  });
});

describe("GET /api/v1/me", () => {
  it("returns only the authenticated user public profile", async () => {
    const email = uniqueEmail();
    await signup(email);
    const signedIn = await login(email);
    const response = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { cookie: cookieFrom(signedIn) },
    });
    const profile = await json(response);
    const user = await account(email);

    assert.equal(response.status, 200);
    assert.equal(profile.email, email);
    assert.equal("passwordHash" in profile, false);
    assert.equal("id" in profile, true);
    assert.equal(profile.id, user.id);
  });

  it("rejects unauthenticated requests", async () => {
    const response = await fetch(`${baseUrl}/api/v1/me`);
    assert.equal(response.status, 401);
  });

  it("isolates profiles across users and exposes no role or tenant selector", async () => {
    const firstEmail = uniqueEmail();
    const secondEmail = uniqueEmail();
    await signup(firstEmail);
    await signup(secondEmail);
    const firstLogin = await login(firstEmail);
    const secondLogin = await login(secondEmail);
    const firstProfile = await json(
      await fetch(`${baseUrl}/api/v1/me`, {
        headers: { cookie: cookieFrom(firstLogin) },
      }),
    );
    const secondProfile = await json(
      await fetch(`${baseUrl}/api/v1/me`, {
        headers: { cookie: cookieFrom(secondLogin) },
      }),
    );

    assert.equal(firstProfile.email, firstEmail);
    assert.equal(secondProfile.email, secondEmail);
    assert.notEqual(firstProfile.id, secondProfile.id);
    assert.equal("role" in firstProfile, false);
    assert.equal("tenantId" in firstProfile, false);
  });
});
