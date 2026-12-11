CREATE TABLE "click_event_dedup" (
    "event_id" TEXT NOT NULL,
    "link_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "click_event_dedup_pkey" PRIMARY KEY ("event_id"),
    CONSTRAINT "click_event_dedup_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "links"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "click_event_dedup_expires_at_idx" ON "click_event_dedup"("expires_at");
