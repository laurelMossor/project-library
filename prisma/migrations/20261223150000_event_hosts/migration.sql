-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_HOST_ADDED';

-- Backfill: every existing personal event's creator is a host.
INSERT INTO "permissions" ("id", "userId", "resourceId", "resourceType", "role", "createdAt")
SELECT concat('eh_', e."id"), e."userId", e."id", 'EVENT', 'ADMIN', NOW()
FROM "events" e
WHERE e."asPageId" IS NULL
AND NOT EXISTS (
  SELECT 1 FROM "permissions" p
  WHERE p."resourceId" = e."id"
    AND p."resourceType" = 'EVENT'
    AND p."userId" = e."userId"
);
