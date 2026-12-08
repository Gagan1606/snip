import { z } from "zod";

const reservedAliases = new Set([
  "admin",
  "api",
  "auth",
  "health",
  "login",
  "logout",
  "signup",
  "links",
  "me",
]);

export const isReservedAlias = (alias: string): boolean =>
  reservedAliases.has(alias.toLowerCase());

export const createLinkSchema = z
  .object({
    url: z.string().min(1).max(2048),
    alias: z
      .string()
      .min(3)
      .max(20)
      .regex(/^[A-Za-z0-9-]+$/)
      .optional(),
    expiresIn: z.enum(["1h", "1d", "7d", "30d", "never"]).default("never"),
  })
  .strict()
  .superRefine((input, context) => {
    let parsed: URL;
    try {
      parsed = new URL(input.url);
    } catch {
      context.addIssue({
        code: "custom",
        path: ["url"],
        message: "invalid URL",
      });
      return;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      context.addIssue({
        code: "custom",
        path: ["url"],
        message: "URL must use http or https",
      });
    }
    if (input.alias && isReservedAlias(input.alias)) {
      context.addIssue({
        code: "custom",
        path: ["alias"],
        message: "alias is reserved",
      });
    }
  });

export const listLinksQuerySchema = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
  })
  .strict();

export function isAllowedDestination(
  url: string,
  serviceHostname: string,
): boolean {
  try {
    return (
      new URL(url).hostname.toLowerCase() !== serviceHostname.toLowerCase()
    );
  } catch {
    return false;
  }
}

export function getExpirationDate(
  expiresIn: "1h" | "1d" | "7d" | "30d" | "never",
  now = new Date(),
): Date | null {
  const duration: Record<typeof expiresIn, number> = {
    "1h": 60 * 60_000,
    "1d": 24 * 60 * 60_000,
    "7d": 7 * 24 * 60 * 60_000,
    "30d": 30 * 24 * 60 * 60_000,
    never: 0,
  };
  return expiresIn === "never"
    ? null
    : new Date(now.getTime() + duration[expiresIn]);
}
