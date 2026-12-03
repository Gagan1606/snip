import { randomBytes } from "node:crypto";
import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { prisma } from "../db/client.js";
import { redis } from "../db/redis.js";
import { AppError } from "../middleware/errors.js";
import { hashPassword, verifyPassword } from "./password.js";
import { authRateLimit, failedLoginKey } from "./rate-limit.js";
import {
  clearSessionCookie,
  createSession,
  requireCsrf,
  requireSession,
  setSessionCookie,
} from "./session.js";
import { loginSchema, normalizeEmail, signupSchema } from "./validation.js";

const dummyPasswordHash = hashPassword(randomBytes(32).toString("hex"));
export function authRoutes(config: AppConfig): Router {
  const router = Router();
  const limited = authRateLimit(config.AUTH_RATE_LIMIT_MAX);

  router.post("/auth/signup", limited, async (req, res) => {
    const input = signupSchema.parse(req.body);
    const emailNormalized = normalizeEmail(input.email);
    const passwordHash = await hashPassword(input.password);
    try {
      const user = await prisma.user.create({
        data: { emailNormalized, passwordHash },
      });
      res.status(201).json({ id: user.id, email: user.emailNormalized });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2002"
      ) {
        throw new AppError(
          409,
          "EMAIL_ALREADY_EXISTS",
          "An account with this email already exists.",
        );
      }
      throw error;
    }
  });

  router.post("/auth/login", limited, async (req, res) => {
    const input = loginSchema.parse(req.body);
    const emailNormalized = normalizeEmail(input.email);
    const user = await prisma.user.findUnique({ where: { emailNormalized } });
    const key = failedLoginKey(emailNormalized);
    const storedCount = Number((await redis.get(key)) ?? 0);
    const hashToCheck = user?.passwordHash ?? (await dummyPasswordHash);
    const passwordMatches = await verifyPassword(input.password, hashToCheck);
    if (
      !user ||
      (user.lockedUntil && user.lockedUntil > new Date()) ||
      !passwordMatches
    ) {
      const failedCount = (await redis.eval(
        "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], 900) end; return n",
        { keys: [key], arguments: [] },
      )) as number;
      if (user && failedCount >= 5) {
        await prisma.user.update({
          where: { id: user.id },
          data: { lockedUntil: new Date(Date.now() + 15 * 60_000) },
        });
      }
      throw new AppError(
        401,
        "INVALID_CREDENTIALS",
        "Email or password is incorrect.",
      );
    }
    if (storedCount > 0) await redis.del(key);
    if (user.lockedUntil)
      await prisma.user.update({
        where: { id: user.id },
        data: { lockedUntil: null },
      });
    const session = await createSession(user.id, config);
    setSessionCookie(res, session.token, config);
    res.status(200).json({
      id: user.id,
      email: user.emailNormalized,
      csrfToken: session.csrfToken,
    });
  });

  router.post("/auth/logout", requireSession, requireCsrf, async (req, res) => {
    await prisma.session.updateMany({
      where: {
        id: req.auth!.sessionId,
        userId: req.auth!.userId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    clearSessionCookie(res);
    res.status(204).end();
  });

  router.get("/me", requireSession, (req, res) => {
    const user = req.auth!.user;
    res.status(200).json({
      id: user.id,
      email: user.emailNormalized,
      createdAt: user.createdAt.toISOString(),
    });
  });

  return router;
}
