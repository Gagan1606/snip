import type { NextFunction, Request, Response } from "express";
import { redis } from "../db/redis.js";
import { AppError } from "../middleware/errors.js";

export function linkRateLimit(
  maxRequests: number,
  windowSeconds: number,
  action: string,
) {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.auth?.userId;
      if (!userId)
        throw new AppError(
          401,
          "UNAUTHENTICATED",
          "Authentication is required.",
        );
      const key = `snip:rate:links:${action}:${userId}`;
      const count = (await redis.eval(
        "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return n",
        { keys: [key], arguments: [String(windowSeconds)] },
      )) as number;
      res.setHeader("RateLimit-Limit", String(maxRequests));
      res.setHeader(
        "RateLimit-Remaining",
        String(Math.max(0, maxRequests - count)),
      );
      if (count > maxRequests) {
        res.setHeader("Retry-After", String(windowSeconds));
        throw new AppError(
          429,
          "RATE_LIMITED",
          "Too many link requests. Try again shortly.",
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
            "Link management is temporarily unavailable.",
          ),
        );
    }
  };
}
