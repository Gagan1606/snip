import { createHmac } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { redis } from "../db/redis.js";
import { AppError } from "../middleware/errors.js";

export function authRateLimit(maxRequests: number) {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const ip = req.ip || req.socket.remoteAddress || "unknown";
      const key = `snip:rate:auth:${ip}`;
      const count = (await redis.eval(
        "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], 60) end; return n",
        { keys: [key], arguments: [] },
      )) as number;
      const remaining = Math.max(0, maxRequests - count);
      _res.setHeader("RateLimit-Limit", String(maxRequests));
      _res.setHeader("RateLimit-Remaining", String(remaining));
      if (count > maxRequests) {
        _res.setHeader("Retry-After", "60");
        throw new AppError(
          429,
          "RATE_LIMITED",
          "Too many authentication attempts. Try again shortly.",
        );
      }
      next();
    } catch (error) {
      if (error instanceof AppError) next(error);
      else
        next(
          new AppError(
            503,
            "RATE_LIMIT_UNAVAILABLE",
            "Authentication is temporarily unavailable.",
          ),
        );
    }
  };
}

export function failedLoginKey(email: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required");
  const digest = createHmac("sha256", secret).update(email).digest("hex");
  return `snip:login:failed:${digest}`;
}
