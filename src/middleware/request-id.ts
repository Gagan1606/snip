import { randomUUID } from "node:crypto";
import { trace } from "@opentelemetry/api";
import type { Request, Response, NextFunction } from "express";

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      logRoute?: string;
    }
  }
}

export function requestId(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const candidate = req.header("x-request-id");
  req.requestId =
    candidate && /^[a-zA-Z0-9._:-]{1,100}$/.test(candidate)
      ? candidate
      : randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  const span = trace.getTracer("snip").startSpan("http.request", {
    attributes: {
      "http.request.method": req.method,
      "snip.request_id": req.requestId,
    },
  });
  res.once("finish", () => {
    span.setAttribute("http.response.status_code", res.statusCode);
    const route = req.route?.path;
    if (route) span.setAttribute("http.route", `${req.baseUrl}${route}`);
    span.end();
  });
  next();
}
