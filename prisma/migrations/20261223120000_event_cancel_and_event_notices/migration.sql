-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_UPDATE';
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_CHANGED';
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_CANCELLED';

-- AlterEnum
ALTER TYPE "NotificationCategory" ADD VALUE 'EVENTS';

-- AlterTable
ALTER TABLE "events" ADD COLUMN "cancelledAt" TIMESTAMP(3);
