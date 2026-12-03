import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { AppError } from "../middleware/errors.js";
import { prisma } from "../db/client.js";
import type { AppConfig } from "../config/env.js";

const COOKIE_NAME = "snip_session";
const digest = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export async function createSession(
  userId: string,
  config: AppConfig,
): Promise<{ token: string; csrfToken: string }> {
  const token = randomBytes(32).toString("base64url");
  const csrfToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_DAYS * 86400_000);
  await prisma.session.create({
    data: {
      userId,
      tokenHash: digest(token),
      csrfTokenHash: digest(csrfToken),
      expiresAt,
    },
  });
  return { token, csrfToken };
}

export function setSessionCookie(
  res: Response,
  token: string,
  config: AppConfig,
): void {
  const maxAge = config.SESSION_TTL_DAYS * 86400;
  res.append(
    "Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`,
  );
}

export function clearSessionCookie(res: Response): void {
  res.append(
    "Set-Cookie",
    `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
  );
}

export async function requireSession(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = readCookie(req, COOKIE_NAME);
    if (!token)
      throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");
    const session = await prisma.session.findUnique({
      where: { tokenHash: digest(token) },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");
    }
    req.auth = {
      sessionId: session.id,
      userId: session.userId,
      csrfTokenHash: session.csrfTokenHash,
      user: session.user,
    };
    next();
  } catch (error) {
    next(error);
  }
}

export async function requireCsrf(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.auth)
      throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");
    const token = req.header("x-csrf-token");
    if (!token)
      throw new AppError(
        403,
        "CSRF_REJECTED",
        "A valid CSRF token is required.",
      );
    const supplied = Buffer.from(digest(token), "hex");
    const stored = Buffer.from(req.auth.csrfTokenHash, "hex");
    if (
      supplied.length !== stored.length ||
      !timingSafeEqual(supplied, stored)
    ) {
      throw new AppError(
        403,
        "CSRF_REJECTED",
        "A valid CSRF token is required.",
      );
    }
    next();
  } catch (error) {
    next(error);
  }
}

declare global {
  namespace Express {
    interface Request {
      auth?: {
        sessionId: string;
        userId: string;
        csrfTokenHash: string;
        user: import("../generated/prisma/client.js").User;
      };
    }
  }
}

export const sessionCookieName = COOKIE_NAME;
