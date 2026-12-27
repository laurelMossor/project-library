-- AlterEnum
ALTER TYPE "RsvpStatus" ADD VALUE 'WAITLIST';
ALTER TYPE "NotificationType" ADD VALUE 'SPOT_OPENED';

-- AlterTable
ALTER TABLE "events" ADD COLUMN "capacity" INTEGER;

-- AlterTable
ALTER TABLE "rsvps" ADD COLUMN "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "rsvps" SET "statusChangedAt" = "createdAt";
