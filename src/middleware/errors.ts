import type {
  ErrorRequestHandler,
  Request,
  Response,
  NextFunction,
} from "express";
import { ZodError } from "zod";

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (_req: Request, res: Response): void => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "Not found.",
      request_id: res.getHeader("X-Request-Id"),
    },
  });
};

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  if (res.headersSent) return;
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "An unexpected error occurred.";
  if (error instanceof AppError) ({ status, code, message } = error);
  else if (
    error instanceof ZodError ||
    (error instanceof SyntaxError && "body" in error)
  ) {
    status = 400;
    code = "VALIDATION_ERROR";
    message = "The request input is invalid.";
  }
  if (status >= 500) {
    process.stderr.write(
      `${JSON.stringify({ level: "error", request_id: req.requestId, error_type: error instanceof Error ? error.name : "unknown" })}\n`,
    );
  }
  res
    .status(status)
    .json({ error: { code, message, request_id: req.requestId } });
};
