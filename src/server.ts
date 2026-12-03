import "./telemetry.js";
import { createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { prisma } from "./db/client.js";
import { connectRedis, redis } from "./db/redis.js";
import { startTelemetry, stopTelemetry } from "./telemetry.js";

const config = loadConfig();
await startTelemetry();
await prisma.$connect();
await connectRedis();

const app = createApp();
const server = app.listen(config.PORT, () => {
  process.stdout.write(
    `${JSON.stringify({ level: "info", event: "server_started", port: config.PORT })}\n`,
  );
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  process.stdout.write(
    `${JSON.stringify({ level: "info", event: "server_shutdown", signal })}\n`,
  );
  const timeout = setTimeout(() => process.exit(1), 10_000).unref();
  server.close(async () => {
    clearTimeout(timeout);
    await Promise.allSettled([
      prisma.$disconnect(),
      redis.quit(),
      stopTelemetry(),
    ]);
    process.exit(0);
  });
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
