export interface ClickEvent {
  id: string;
  linkId: string;
}

export interface ClickCountBatch {
  linkId: string;
  count: number;
  eventIds: string[];
}

export function aggregateClickEvents(events: ClickEvent[]): ClickCountBatch[] {
  const links = new Map<string, Set<string>>();
  for (const event of events) {
    if (!event.id || !event.linkId) {
      throw new Error("Click events require an ID and link ID");
    }
    const ids = links.get(event.linkId) ?? new Set<string>();
    ids.add(event.id);
    links.set(event.linkId, ids);
  }
  return [...links.entries()].map(([linkId, ids]) => ({
    linkId,
    count: ids.size,
    eventIds: [...ids],
  }));
}
