export type RedirectOutcome = "redirect" | "expired" | "not_found";

export interface RedirectState {
  deletedAt: Date | null;
  expiresAt: Date | null;
}

export function getRedirectOutcome(
  link: RedirectState | null,
  now: Date = new Date(),
): RedirectOutcome {
  if (!link || link.deletedAt) return "not_found";
  if (link.expiresAt && link.expiresAt.getTime() <= now.getTime()) {
    return "expired";
  }
  return "redirect";
}

export function cacheTtlSeconds(
  expiresAt: Date | null,
  now: Date = new Date(),
  maxTtlSeconds = 300,
): number {
  if (!Number.isFinite(maxTtlSeconds) || maxTtlSeconds <= 0) return 0;
  if (!expiresAt) return Math.floor(maxTtlSeconds);
  return Math.max(
    0,
    Math.min(
      Math.floor(maxTtlSeconds),
      Math.floor((expiresAt.getTime() - now.getTime()) / 1000),
    ),
  );
}
