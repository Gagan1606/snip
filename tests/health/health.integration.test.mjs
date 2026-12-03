import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { prisma } from "../../src/db/client.ts";
import { connectRedis, redis } from "../../src/db/redis.ts";
import { createApp } from "../../src/app.ts";

let server;
let baseUrl;

before(async () => {
  await prisma.$connect();
  await connectRedis();
  const app = createApp();
  server = app.listen(0);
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

describe("GET /health/live", () => {
  it("reports process liveness and returns a request ID", async () => {
    const response = await fetch(`${baseUrl}/health/live`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get("x-request-id"));
  });

  it("is available without authentication by design", async () => {
    const response = await fetch(`${baseUrl}/health/live`);
    assert.equal(response.status, 200);
  });

  it("does not expose internal data when irrelevant query input is supplied", async () => {
    const response = await fetch(
      `${baseUrl}/health/live?role=admin&tenantId=other`,
    );
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.equal(body.includes("tenantId"), false);
    assert.equal(body.includes("role"), false);
  });
});

describe("GET /health/ready", () => {
  it("reports database and Redis readiness without connection details", async () => {
    const response = await fetch(`${baseUrl}/health/ready`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.status, "ready");
    assert.equal(body.dependencies.postgres, "ok");
    assert.equal(body.dependencies.redis, "ok");
    assert.equal(JSON.stringify(body).includes("postgresql://"), false);
    assert.equal(JSON.stringify(body).includes("redis://"), false);
  });

  it("is reachable without a user session by design", async () => {
    const response = await fetch(`${baseUrl}/health/ready`);
    assert.notEqual(response.status, 401);
  });

  it("does not reveal tenant or role data", async () => {
    const response = await fetch(
      `${baseUrl}/health/ready?role=admin&tenantId=other`,
    );
    const body = await response.text();
    assert.equal(body.includes("tenantId"), false);
    assert.equal(body.includes("role"), false);
  });
});
