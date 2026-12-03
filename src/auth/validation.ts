import { z } from "zod";

export const signupSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(8).max(256),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(256),
  })
  .strict();

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
