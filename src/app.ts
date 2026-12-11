import express from "express";
import pino from "pino";
import { pinoHttp } from "pino-http";
import { loadConfig } from "./config/env.js";
import { authRoutes } from "./auth/routes.js";
import { linksRoutes } from "./api/v1/links.js";
import { healthRoutes } from "./health/routes.js";
import { redirectRoutes } from "./redirect/routes.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { requestId } from "./middleware/request-id.js";
import { securityHeaders } from "./middleware/security.js";
import type { AppConfig } from "./config/env.js";
import { webRoutes } from "./web/routes.js";

export function createApp(overrides: Partial<AppConfig> = {}) {
  const config: AppConfig = { ...loadConfig(), ...overrides };
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY_HOPS);
  const logger = pino({
    level: process.env.LOG_LEVEL ?? "info",
    redact: [
      "req.headers.cookie",
      "req.headers.authorization",
      "req.headers.x-csrf-token",
    ],
  });

  app.disable("x-powered-by");
  app.use(requestId);
  app.use((req, _res, next) => {
    const routes: Record<string, string> = {
      "POST /api/v1/auth/signup": "POST /api/v1/auth/signup",
      "POST /api/v1/auth/login": "POST /api/v1/auth/login",
      "POST /api/v1/auth/logout": "POST /api/v1/auth/logout",
      "GET /api/v1/me": "GET /api/v1/me",
      "POST /api/v1/links": "POST /api/v1/links",
      "GET /api/v1/links": "GET /api/v1/links",
      "DELETE /api/v1/links/": "DELETE /api/v1/links/{id}",
      "GET /health/live": "GET /health/live",
      "GET /health/ready": "GET /health/ready",
    };
    const path = req.url.split("?", 1)[0] ?? "";
    req.logRoute =
      routes[`${req.method} ${path}`] ??
      (req.method === "DELETE" && /^\/api\/v1\/links\/[^/]+$/.test(path)
        ? "DELETE /api/v1/links/{id}"
        : "unmatched");
    next();
  });
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as typeof req & { requestId: string }).requestId,
      serializers: {
        req: (req) => {
          const expressRequest = req as typeof req & { logRoute?: string };
          return {
            method: req.method,
            url: expressRequest.logRoute ?? "unmatched",
          };
        },
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(securityHeaders);
  app.use((req, res, next) => {
    const origin = req.get("origin");
    if (!origin) return next();
    if (origin !== config.FRONTEND_ORIGIN) {
      if (req.method === "OPTIONS") return res.status(403).end();
      return next();
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.vary("Origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type,Idempotency-Key,X-CSRF-Token,X-Request-Id",
      );
      return res.status(204).end();
    }
    return next();
  });
  app.use(express.json({ limit: "16kb", strict: true }));
  app.use("/api/v1", authRoutes(config));
  app.use("/api/v1", linksRoutes(config));
  app.use("/health", healthRoutes);
  app.use(webRoutes());
  app.use(redirectRoutes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
