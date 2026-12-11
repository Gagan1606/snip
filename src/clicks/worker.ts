import { redis } from "../db/redis.js";
import { prisma } from "../db/client.js";
import { aggregateClickEvents, type ClickEvent } from "./batch.js";
import { CLICK_CONSUMER_GROUP, CLICK_STREAM } from "./stream.js";

const BATCH_SIZE = 100;
const BLOCK_MS = 1_000;

export async function processClickEvents(
  events: ClickEvent[],
): Promise<number> {
  const batches = aggregateClickEvents(events);
  let applied = 0;
  await prisma.$transaction(async (tx) => {
    for (const batch of batches) {
      let increment = 0;
      for (const eventId of batch.eventIds) {
        const inserted = await tx.$executeRaw`
          INSERT INTO click_event_dedup (event_id, link_id, expires_at)
          VALUES (${eventId}, ${batch.linkId}::uuid, NOW() + INTERVAL '24 hours')
          ON CONFLICT (event_id) DO NOTHING
        `;
        increment += inserted;
      }
      if (increment > 0) {
        await tx.link.updateMany({
          where: { id: batch.linkId },
          data: { clickCount: { increment: BigInt(increment) } },
        });
        applied += increment;
      }
    }
    await tx.$executeRaw`DELETE FROM click_event_dedup WHERE expires_at < NOW()`;
  });
  return applied;
}

export async function ensureClickConsumerGroup(): Promise<void> {
  try {
    await redis.xGroupCreate(CLICK_STREAM, CLICK_CONSUMER_GROUP, "0", {
      MKSTREAM: true,
    });
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("BUSYGROUP")) {
      throw error;
    }
  }
}

export async function drainClickBatch(
  consumer: string,
  count = BATCH_SIZE,
): Promise<number> {
  const result = (await redis.xReadGroup(
    CLICK_CONSUMER_GROUP,
    consumer,
    { key: CLICK_STREAM, id: ">" },
    { COUNT: count, BLOCK: BLOCK_MS },
  )) as unknown as
    | {
        name: string;
        messages: { id: string; message: Record<string, string> }[];
      }[]
    | null;
  const messages = result?.flatMap((stream) => stream.messages) ?? [];
  return processAndAcknowledge(messages);
}

async function processAndAcknowledge(
  messages: { id: string; message: Record<string, string> }[],
): Promise<number> {
  if (messages.length === 0) return 0;
  const events = messages.map(({ id, message }) => ({
    id: message.eventId ?? id,
    linkId: message.linkId ?? "",
  }));
  const applied = await processClickEvents(events);
  await redis.xAck(
    CLICK_STREAM,
    CLICK_CONSUMER_GROUP,
    messages.map(({ id }) => id),
  );
  return applied;
}

async function retryPendingClickBatch(
  consumer: string,
  count = BATCH_SIZE,
): Promise<number> {
  const result = await redis.xAutoClaim(
    CLICK_STREAM,
    CLICK_CONSUMER_GROUP,
    consumer,
    5_000,
    "0-0",
    { COUNT: count },
  );
  return processAndAcknowledge(
    result.messages.filter((message) => message !== null),
  );
}

export async function runClickWorker(
  consumer = `worker-${process.pid}`,
  shouldStop: () => boolean = () => false,
): Promise<void> {
  await ensureClickConsumerGroup();
  while (!shouldStop()) {
    try {
      const retried = await retryPendingClickBatch(consumer);
      if (retried === 0) await drainClickBatch(consumer);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}
