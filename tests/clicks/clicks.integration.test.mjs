import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { prisma } from "../../src/db/client.ts";
import { processClickEvents } from "../../src/clicks/worker.ts";

let ownerId;
let linkId;

before(async () => {
  await prisma.$connect();
  const user = await prisma.user.create({
    data: {
      emailNormalized: `m3-clicks-${crypto.randomUUID()}@example.test`,
      passwordHash: "integration-test-hash",
    },
  });
  ownerId = user.id;
  const link = await prisma.link.create({
    data: {
      ownerId,
      code: `click-${crypto.randomUUID().slice(0, 8)}`,
      destinationUrl: "https://example.test/click",
    },
  });
  linkId = link.id;
});

after(async () => {
  await prisma.$disconnect();
});

describe("click event persistence", () => {
  it("increments counts atomically and ignores redelivered event IDs", async () => {
    const events = [
      { id: crypto.randomUUID(), linkId },
      { id: crypto.randomUUID(), linkId },
    ];
    assert.equal(await processClickEvents(events), 2);
    assert.equal(await processClickEvents(events), 0);
    const row = await prisma.link.findUniqueOrThrow({ where: { id: linkId } });
    assert.equal(row.clickCount, 2n);
  });

  it("preserves concurrent increments without lost updates", async () => {
    const batches = Array.from({ length: 8 }, () => [
      { id: crypto.randomUUID(), linkId },
      { id: crypto.randomUUID(), linkId },
    ]);
    const applied = await Promise.all(batches.map(processClickEvents));
    assert.equal(
      applied.reduce((sum, value) => sum + value, 0),
      16,
    );
    const row = await prisma.link.findUniqueOrThrow({ where: { id: linkId } });
    assert.equal(row.clickCount, 18n);
  });
});
