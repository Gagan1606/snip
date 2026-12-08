import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../db/client.js";
import {
  hashRequest,
  replayIfPresent,
  reserveIdempotencyKey,
  saveIdempotentResponse,
  type StoredResponse,
} from "../idempotency/records.js";
import { AppError } from "../middleware/errors.js";
import { generateCode } from "./code.js";
import { encodeCursor, type LinkCursor } from "./cursor.js";
import { getExpirationDate } from "../validation/links.js";

export interface CreateLinkInput {
  url: string;
  alias?: string | undefined;
  expiresIn: "1h" | "1d" | "7d" | "30d" | "never";
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

function shortUrl(code: string, publicBaseUrl: string): string {
  const base = publicBaseUrl.endsWith("/")
    ? publicBaseUrl
    : `${publicBaseUrl}/`;
  return new URL(code, base).toString();
}

function linkResponse(
  link: {
    id: string;
    code: string;
    destinationUrl: string;
    createdAt: Date;
    expiresAt: Date | null;
    clickCount: bigint;
  },
  publicBaseUrl: string,
): Record<string, unknown> {
  return {
    id: link.id,
    code: link.code,
    shortUrl: shortUrl(link.code, publicBaseUrl),
    originalUrl: link.destinationUrl,
    createdAt: link.createdAt.toISOString(),
    expiresAt: link.expiresAt?.toISOString() ?? null,
    clickCount: Number(link.clickCount),
  };
}

export async function createLink(
  ownerId: string,
  input: CreateLinkInput,
  key: string,
  publicBaseUrl: string,
): Promise<StoredResponse> {
  const operation = "create-link" as const;
  const requestHash = hashRequest(input);
  const replay = await replayIfPresent(ownerId, operation, key, requestHash);
  if (replay) return replay;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = input.alias ?? generateCode();
    try {
      const body = await prisma.$transaction(async (tx) => {
        await reserveIdempotencyKey(
          tx,
          ownerId,
          operation,
          key,
          requestHash,
          201,
        );
        const link = await tx.link.create({
          data: {
            ownerId,
            code,
            destinationUrl: input.url,
            createdAt: new Date(),
            expiresAt: getExpirationDate(input.expiresIn),
          },
        });
        const response = linkResponse(link, publicBaseUrl);
        await saveIdempotentResponse(tx, ownerId, operation, key, response);
        return response;
      });
      return { status: 201, body };
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const concurrentReplay = await replayIfPresent(
        ownerId,
        operation,
        key,
        requestHash,
      );
      if (concurrentReplay) return concurrentReplay;
      if (input.alias) {
        throw new AppError(
          409,
          "ALIAS_ALREADY_EXISTS",
          "That alias is already in use.",
        );
      }
    }
  }
  throw new AppError(
    503,
    "CODE_GENERATION_FAILED",
    "A short code could not be generated. Try again.",
  );
}

export async function listLinks(
  ownerId: string,
  cursor: LinkCursor | null,
  publicBaseUrl: string,
): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
  const where: Prisma.LinkWhereInput = {
    ownerId,
    deletedAt: null,
    ...(cursor
      ? {
          OR: [
            { createdAt: { lt: new Date(cursor.createdAt) } },
            { createdAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
          ],
        }
      : {}),
  };
  const rows = await prisma.link.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 11,
  });
  const hasMore = rows.length > 10;
  const page = hasMore ? rows.slice(0, 10) : rows;
  const last = page.at(-1);
  return {
    items: page.map((link) => linkResponse(link, publicBaseUrl)),
    nextCursor:
      hasMore && last
        ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
        : null,
  };
}

export async function deleteLink(
  ownerId: string,
  id: string,
  key: string,
): Promise<StoredResponse> {
  const operation = "delete-link" as const;
  const requestHash = hashRequest({ id });
  const replay = await replayIfPresent(ownerId, operation, key, requestHash);
  if (replay) return replay;
  try {
    await prisma.$transaction(async (tx) => {
      await reserveIdempotencyKey(
        tx,
        ownerId,
        operation,
        key,
        requestHash,
        204,
      );
      const result = await tx.link.updateMany({
        where: { id, ownerId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (result.count === 0) {
        throw new AppError(404, "NOT_FOUND", "Link not found.");
      }
      await saveIdempotentResponse(tx, ownerId, operation, key, null);
    });
    return { status: 204, body: null };
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const concurrentReplay = await replayIfPresent(
      ownerId,
      operation,
      key,
      requestHash,
    );
    if (concurrentReplay) return concurrentReplay;
    throw error;
  }
}
