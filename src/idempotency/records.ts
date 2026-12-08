import { createHash } from "node:crypto";
import {
  Prisma,
  type Prisma as PrismaTypes,
} from "../generated/prisma/client.js";
import { prisma } from "../db/client.js";
import { AppError } from "../middleware/errors.js";

export type IdempotentOperation = "create-link" | "delete-link";

export interface StoredResponse {
  status: number;
  body: Record<string, unknown> | null;
}

export function hashRequest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function validateIdempotencyKey(value: string | undefined): string {
  if (!value || value.length > 128 || !/^[\x21-\x7e]+$/.test(value)) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "A valid Idempotency-Key header is required.",
    );
  }
  return value;
}

export async function replayIfPresent(
  ownerId: string,
  operation: IdempotentOperation,
  key: string,
  requestHash: string,
): Promise<StoredResponse | null> {
  const record = await prisma.idempotencyRecord.findUnique({
    where: { ownerId_operation_key: { ownerId, operation, key } },
  });
  if (!record || record.expiresAt <= new Date()) return null;
  if (record.requestHash !== requestHash) {
    throw new AppError(
      409,
      "IDEMPOTENCY_CONFLICT",
      "This Idempotency-Key was already used with different input.",
    );
  }
  return {
    status: record.responseStatus,
    body: record.responseBody as Record<string, unknown> | null,
  };
}

export async function reserveIdempotencyKey(
  tx: PrismaTypes.TransactionClient,
  ownerId: string,
  operation: IdempotentOperation,
  key: string,
  requestHash: string,
  responseStatus: number,
): Promise<void> {
  const now = new Date();
  await tx.idempotencyRecord.deleteMany({
    where: { ownerId, operation, key, expiresAt: { lte: now } },
  });
  await tx.idempotencyRecord.create({
    data: {
      ownerId,
      operation,
      key,
      requestHash,
      responseStatus,
      responseBody: Prisma.DbNull,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60_000),
    },
  });
}

export async function saveIdempotentResponse(
  tx: PrismaTypes.TransactionClient,
  ownerId: string,
  operation: IdempotentOperation,
  key: string,
  body: Record<string, unknown> | null,
): Promise<void> {
  await tx.idempotencyRecord.update({
    where: { ownerId_operation_key: { ownerId, operation, key } },
    data: {
      responseBody:
        body === null ? Prisma.DbNull : (body as PrismaTypes.InputJsonValue),
    },
  });
}
