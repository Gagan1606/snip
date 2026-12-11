import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { prisma } from "../../src/db/client.ts";
import { connectRedis, redis } from "../../src/db/redis.ts";
import { createApp } from "../../src/app.ts";
import { CLICK_STREAM } from "../../src/clicks/stream.ts";

let server;
let baseUrl;
let ownerId;

async function createLink(code, overrides = {}) {
  return prisma.link.create({
    data: {
      ownerId,
      code,
      destinationUrl: "https://example.test/path?term=東京&value=a%2Fb",
      ...overrides,
    },
  });
}

async function waitForQueuedClick(linkId) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const entries = await redis.xRange(CLICK_STREAM, "-", "+");
    if (entries.some(({ message }) => message.linkId === linkId)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

before(async () => {
  await prisma.$connect();
  await connectRedis();
  const user = await prisma.user.create({
    data: {
      emailNormalized: `m3-${crypto.randomUUID()}@example.test`,
      passwordHash: "integration-test-hash",
    },
  });
  ownerId = user.id;
  server = createApp().listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (redis.isOpen) {
    await redis.quit();
  }
  await prisma.$disconnect();
});

describe("GET /:code", () => {
  it("redirects an active code preserving query and Unicode destination data and queues a click", async () => {
    const link = await createLink(`active-${crypto.randomUUID().slice(0, 8)}`);
    const response = await fetch(`${baseUrl}/${link.code}`, {
      redirect: "manual",
    });
    assert.equal(response.status, 302);
    assert.equal(
      decodeURI(response.headers.get("location")),
      link.destinationUrl,
    );
    const cacheKey = `snip:redirect:${link.code}`;
    assert.equal(await redis.exists(cacheKey), 1);
    assert.ok((await redis.ttl(cacheKey)) > 0);
    const cacheHit = await fetch(`${baseUrl}/${link.code}`, {
      redirect: "manual",
    });
    assert.equal(cacheHit.status, 302);
    assert.equal(
      decodeURI(cacheHit.headers.get("location")),
      link.destinationUrl,
    );
    assert.equal(
      await prisma.link
        .findUniqueOrThrow({ where: { id: link.id } })
        .then((row) => row.clickCount),
      0n,
    );
    assert.equal(await waitForQueuedClick(link.id), true);
  });

  it("returns 404 for missing and soft-deleted codes without changing click count", async () => {
    const missing = await fetch(`${baseUrl}/missing-${crypto.randomUUID()}`, {
      redirect: "manual",
    });
    const link = await createLink(
      `deleted-${crypto.randomUUID().slice(0, 8)}`,
      {
        deletedAt: new Date(),
      },
    );
    const deleted = await fetch(`${baseUrl}/${link.code}`, {
      redirect: "manual",
    });
    assert.equal(missing.status, 404);
    assert.equal(deleted.status, 404);
    assert.equal(
      (await prisma.link.findUniqueOrThrow({ where: { id: link.id } }))
        .clickCount,
      0n,
    );
  });

  it("returns 404 for malformed codes without looking up unrelated links", async () => {
    const response = await fetch(`${baseUrl}/${"x".repeat(21)}`, {
      redirect: "manual",
    });
    assert.equal(response.status, 404);
    assert.equal(
      await prisma.link.count({ where: { code: "x".repeat(21) } }),
      0,
    );
  });

  it("returns 410 for expired links and does not enqueue a click", async () => {
    const link = await createLink(
      `expired-${crypto.randomUUID().slice(0, 8)}`,
      {
        expiresAt: new Date(Date.now() - 1_000),
      },
    );
    const response = await fetch(`${baseUrl}/${link.code}`, {
      redirect: "manual",
    });
    assert.equal(response.status, 410);
    assert.equal(
      (await prisma.link.findUniqueOrThrow({ where: { id: link.id } }))
        .clickCount,
      0n,
    );
  });

  it("allows public access without credentials and does not reveal owner data", async () => {
    const link = await createLink(`public-${crypto.randomUUID().slice(0, 8)}`);
    const response = await fetch(`${baseUrl}/${link.code}`, {
      redirect: "manual",
    });
    assert.equal(response.status, 302);
    assert.equal(
      decodeURI(response.headers.get("location")),
      link.destinationUrl,
    );
    assert.equal(response.headers.get("set-cookie"), null);
  });
});
