import { randomInt } from "node:crypto";

const alphabet =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export function generateCode(): string {
  return Array.from(
    { length: 7 },
    () => alphabet[randomInt(alphabet.length)],
  ).join("");
}
