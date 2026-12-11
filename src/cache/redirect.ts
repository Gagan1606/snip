import { redis } from "../db/redis.js";
import { cacheTtlSeconds } from "../redirect/policy.js";

export interface CachedRedirect {
  id: string;
  code: string;
  destinationUrl: string;
  expiresAt: string | null;
  deletedAt: string | null;
}

const PREFIX = "snip:redirect:";

export function redirectCacheKey(code: string): string {
  return `${PREFIX}${code}`;
}

export async function getCachedRedirect(
  code: string,
): Promise<CachedRedirect | null> {
  try {
    const value = await redis.get(redirectCacheKey(code));
    if (!value) return null;
    const parsed = JSON.parse(value) as CachedRedirect;
    if (
      parsed.code !== code ||
      typeof parsed.destinationUrl !== "string" ||
      (parsed.expiresAt !== null &&
        !Number.isFinite(Date.parse(parsed.expiresAt)))
    ) {
      await redis.del(redirectCacheKey(code));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function cacheRedirect(
  link: CachedRedirect,
  now: Date = new Date(),
): Promise<void> {
  const ttl = cacheTtlSeconds(
    link.expiresAt ? new Date(link.expiresAt) : null,
    now,
  );
  if (ttl <= 0) return;
  try {
    await redis.set(redirectCacheKey(link.code), JSON.stringify(link), {
      EX: ttl,
    });
  } catch {
    // Cache writes are best effort; redirects use PostgreSQL as the source of truth.
  }
}

export async function invalidateRedirect(code: string): Promise<void> {
  try {
    await redis.del(redirectCacheKey(code));
  } catch {
    // The bounded cache TTL limits the stale window if Redis is unavailable.
  }
}
