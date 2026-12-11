import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateClickEvents } from "../../src/clicks/batch.ts";

describe("click batch aggregation", () => {
  it("groups pending events by link and ignores duplicate event IDs", () => {
    const events = [
      { id: "evt-1", linkId: "link-a" },
      { id: "evt-2", linkId: "link-a" },
      { id: "evt-1", linkId: "link-a" },
      { id: "evt-3", linkId: "link-b" },
    ];
    assert.deepEqual(aggregateClickEvents(events), [
      { linkId: "link-a", count: 2, eventIds: ["evt-1", "evt-2"] },
      { linkId: "link-b", count: 1, eventIds: ["evt-3"] },
    ]);
  });

  it("rejects malformed event identities instead of counting them", () => {
    assert.throws(() => aggregateClickEvents([{ id: "", linkId: "link-a" }]));
    assert.throws(() => aggregateClickEvents([{ id: "evt-1", linkId: "" }]));
  });
});
