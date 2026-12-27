-- AlterTable
ALTER TABLE "events" ADD COLUMN "eventEndDateTime" TIMESTAMP(3);

-- Existing events without a zone get the same Pacific fallback the picker uses.
UPDATE "events" SET "eventTimezone" = 'America/Los_Angeles' WHERE "eventTimezone" IS NULL;
