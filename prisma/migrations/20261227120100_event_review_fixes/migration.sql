-- Event hosts: every event permission is a HOST, and HOST is only for events.
UPDATE "permissions" SET "role" = 'HOST' WHERE "resourceType" = 'EVENT';

ALTER TABLE "permissions"
    ADD CONSTRAINT "permissions_host_only_on_events"
    CHECK (("resourceType" = 'EVENT') = ("role" = 'HOST'));

-- Event invites: removing cancels (the cap still counts it), invites send on publish,
-- and an email that belongs to an account is claimed for it privately.
ALTER TABLE "event_invites"
    ADD COLUMN "cancelledAt" TIMESTAMP(3),
    ADD COLUMN "notifiedAt" TIMESTAMP(3),
    ADD COLUMN "claimedUserId" TEXT;

-- Existing invites were sent when they were created.
UPDATE "event_invites" SET "notifiedAt" = "createdAt";

CREATE INDEX "event_invites_claimedUserId_idx" ON "event_invites"("claimedUserId");

ALTER TABLE "event_invites"
    ADD CONSTRAINT "event_invites_claimedUserId_fkey"
    FOREIGN KEY ("claimedUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Posts: an event update keeps its author, and becomes a tombstone when the author's
-- account is deleted. Every other post is deleted with its author.
ALTER TABLE "posts" ADD COLUMN "deletedAs" "DeletedAs";
ALTER TABLE "posts" ALTER COLUMN "userId" DROP NOT NULL;

ALTER TABLE "posts" DROP CONSTRAINT "posts_userId_fkey";
ALTER TABLE "posts"
    ADD CONSTRAINT "posts_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "posts"
    ADD CONSTRAINT "posts_author_or_tombstone"
    CHECK ("userId" IS NOT NULL OR ("deletedAs" IS NOT NULL AND "eventId" IS NOT NULL));

-- An event update always speaks as its author.
UPDATE "posts" SET "asPageId" = NULL, "showOnAuthorProfile" = false WHERE "eventId" IS NOT NULL;
