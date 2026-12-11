import { randomUUID } from "node:crypto";
import { redis } from "../db/redis.js";

export const CLICK_STREAM = "snip:clicks:stream";
export const CLICK_CONSUMER_GROUP = "snip:clicks:workers";
export const CLICK_RETENTION_MS = 24 * 60 * 60 * 1000;

export async function enqueueClick(linkId: string): Promise<boolean> {
  try {
    await redis.xAdd(CLICK_STREAM, "*", {
      eventId: randomUUID(),
      linkId,
      queuedAt: String(Date.now()),
    });
    const cutoff = `${Date.now() - CLICK_RETENTION_MS}-0`;
    try {
      await redis.sendCommand(["XTRIM", CLICK_STREAM, "MINID", cutoff]);
    } catch {
      // An enqueue succeeds even if opportunistic stream trimming fails.
    }
    return true;
  } catch {
    return false;
  }
}
