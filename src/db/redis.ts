import "dotenv/config";
import { createClient } from "redis";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is required");

export const redis = createClient({
  url: redisUrl,
  socket: {
    connectTimeout: 5000,
    reconnectStrategy: (retries) => Math.min(retries * 250, 3000),
  },
});
redis.on("error", (error) => {
  process.stderr.write(
    `${JSON.stringify({ level: "error", event: "redis_error", error: error.message })}\n`,
  );
});

export async function connectRedis(): Promise<void> {
  if (!redis.isOpen) await redis.connect();
}
