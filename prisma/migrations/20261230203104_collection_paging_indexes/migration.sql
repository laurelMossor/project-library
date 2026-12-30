-- DropIndex
DROP INDEX "events_eventDateTime_idx";

-- CreateIndex
CREATE INDEX "events_createdAt_id_idx" ON "events"("createdAt", "id");

-- CreateIndex
CREATE INDEX "events_eventDateTime_id_idx" ON "events"("eventDateTime", "id");

-- CreateIndex
CREATE INDEX "events_eventEndDateTime_eventDateTime_idx" ON "events"("eventEndDateTime", "eventDateTime");

-- CreateIndex
CREATE INDEX "posts_createdAt_id_idx" ON "posts"("createdAt", "id");
