import { Router } from "express";
import type { AppConfig } from "../../config/env.js";
import { requireCsrf, requireSession } from "../../auth/session.js";
import { AppError } from "../../middleware/errors.js";
import { createLink, deleteLink, listLinks } from "../../links/service.js";
import { linkRateLimit } from "../../links/rate-limit.js";
import { decodeCursor } from "../../links/cursor.js";
import {
  isAllowedDestination,
  createLinkSchema,
  listLinksQuerySchema,
} from "../../validation/links.js";
import { validateIdempotencyKey } from "../../idempotency/records.js";

export function linksRoutes(config: AppConfig): Router {
  const router = Router();
  const publicHostname = new URL(config.PUBLIC_BASE_URL).hostname;

  router.post(
    "/links",
    requireSession,
    requireCsrf,
    linkRateLimit(20, 60 * 60, "create"),
    async (req, res) => {
      const input = createLinkSchema.parse(req.body);
      if (!isAllowedDestination(input.url, publicHostname)) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Links to this service's own domain are not allowed.",
        );
      }
      const key = validateIdempotencyKey(req.header("idempotency-key"));
      const result = await createLink(
        req.auth!.userId,
        input,
        key,
        config.PUBLIC_BASE_URL,
      );
      res.status(result.status).json(result.body);
    },
  );

  router.get(
    "/links",
    requireSession,
    linkRateLimit(60, 60, "read"),
    async (req, res) => {
      const query = listLinksQuerySchema.parse(req.query);
      const cursor = query.cursor ? decodeCursor(query.cursor) : null;
      res
        .status(200)
        .json(
          await listLinks(req.auth!.userId, cursor, config.PUBLIC_BASE_URL),
        );
    },
  );

  router.delete(
    "/links/:id",
    requireSession,
    requireCsrf,
    linkRateLimit(60, 60, "delete"),
    async (req, res) => {
      const id = req.params.id;
      if (
        typeof id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          id,
        )
      ) {
        throw new AppError(400, "VALIDATION_ERROR", "The link ID is invalid.");
      }
      const key = validateIdempotencyKey(req.header("idempotency-key"));
      const result = await deleteLink(req.auth!.userId, id, key);
      res.status(result.status).end();
    },
  );

  return router;
}
