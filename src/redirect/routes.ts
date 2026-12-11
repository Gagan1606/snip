import { Router } from "express";
import { prisma } from "../db/client.js";
import { cacheRedirect, getCachedRedirect } from "../cache/redirect.js";
import { enqueueClick } from "../clicks/stream.js";
import { redirectRateLimit } from "../rate-limit/redirect.js";
import { getRedirectOutcome } from "./policy.js";

export const redirectRoutes = Router();

redirectRoutes.get("/:code", redirectRateLimit, async (req, res) => {
  const code = Array.isArray(req.params.code)
    ? req.params.code[0]
    : req.params.code;
  if (!code) {
    res.status(404).type("text/html").send("Link not found");
    return;
  }
  let link = await getCachedRedirect(code);
  if (!link) {
    try {
      const row = await prisma.link.findUnique({ where: { code } });
      if (!row) {
        res.status(404).type("text/html").send("Link not found");
        return;
      }
      link = {
        id: row.id,
        code: row.code,
        destinationUrl: row.destinationUrl,
        expiresAt: row.expiresAt?.toISOString() ?? null,
        deletedAt: row.deletedAt?.toISOString() ?? null,
      };
      await cacheRedirect(link);
    } catch {
      res
        .status(503)
        .type("text/plain")
        .send("Redirect service temporarily unavailable");
      return;
    }
  }

  const outcome = getRedirectOutcome(
    {
      deletedAt: link.deletedAt ? new Date(link.deletedAt) : null,
      expiresAt: link.expiresAt ? new Date(link.expiresAt) : null,
    },
    new Date(),
  );
  if (outcome === "not_found") {
    res.status(404).type("text/html").send("Link not found");
    return;
  }
  if (outcome === "expired") {
    res.status(410).type("text/html").send("Link expired");
    return;
  }

  void enqueueClick(link.id);
  res.redirect(302, link.destinationUrl);
});
