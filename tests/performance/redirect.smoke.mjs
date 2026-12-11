import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const target = process.env.REDIRECT_SMOKE_URL;
if (!target) {
  throw new Error(
    "REDIRECT_SMOKE_URL must point to a seeded active short link",
  );
}

const requestCount = 1_000;
const batchSize = 100;
const durations = [];
const startedAt = performance.now();

for (let start = 0; start < requestCount; start += batchSize) {
  const batch = Array.from(
    { length: Math.min(batchSize, requestCount - start) },
    async () => {
      const requestStartedAt = performance.now();
      const response = await fetch(target, { redirect: "manual" });
      durations.push(performance.now() - requestStartedAt);
      assert.equal(response.status, 302);
    },
  );
  await Promise.all(batch);
}

const elapsedMs = performance.now() - startedAt;
const requestsPerSecond = (requestCount / elapsedMs) * 1_000;
durations.sort((left, right) => left - right);
const p95Ms = durations[Math.ceil(durations.length * 0.95) - 1];
process.stdout.write(
  `${JSON.stringify({ requests: requestCount, elapsedMs, requestsPerSecond, p95Ms })}\n`,
);
assert.ok(
  requestsPerSecond >= 100,
  "redirect throughput fell below 100 requests/second",
);
assert.ok(p95Ms < 50, "cache-hit client latency exceeded the 50ms target");
