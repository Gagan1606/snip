import type { NextFunction, Request, Response } from "express";
import { createHash } from "node:crypto";
import { redis } from "../db/redis.js";

const LIMIT = 120;
const WINDOW_SECONDS = 60;

export async function redirectRateLimit(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const digest = createHash("sha256").update(ip).digest("hex").slice(0, 32);
  try {
    const key = `snip:rate:redirect:${digest}`;
    const count = (await redis.eval(
      "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return n",
      { keys: [key], arguments: [String(WINDOW_SECONDS)] },
    )) as number;
    res.setHeader("RateLimit-Limit", String(LIMIT));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, LIMIT - count)));
    if (count > LIMIT) {
      res.setHeader("Retry-After", String(WINDOW_SECONDS));
      res
        .status(429)
        .type("text/plain")
        .send("Too many redirects. Try again shortly.");
      return;
    }
  } catch {
    // Redirect limiting fails open during Redis outages.
  }
  next();
}
