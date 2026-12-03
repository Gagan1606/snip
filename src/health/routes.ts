import { Router } from "express";
import { prisma } from "../db/client.js";
import { redis } from "../db/redis.js";

export const healthRoutes = Router();

healthRoutes.get("/live", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

healthRoutes.get("/ready", async (_req, res) => {
  const [postgres, cache] = await Promise.all([
    Promise.race([
      prisma.$queryRaw`SELECT 1`
        .then(() => "ok" as const)
        .catch(() => "unavailable" as const),
      new Promise<"unavailable">((resolve) =>
        setTimeout(() => resolve("unavailable"), 2000),
      ),
    ]),
    Promise.race([
      redis
        .ping()
        .then(() => "ok" as const)
        .catch(() => "unavailable" as const),
      new Promise<"unavailable">((resolve) =>
        setTimeout(() => resolve("unavailable"), 2000),
      ),
    ]),
  ]);
  const ready = postgres === "ok" && cache === "ok";
  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "unavailable",
    dependencies: { postgres, redis: cache },
  });
});
