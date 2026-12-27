-- Hosting is its own permission, not a page role. A new enum value can't be used in the
-- same transaction that adds it, so the backfill and CHECK sit in the next migration.
ALTER TYPE "PermissionRole" ADD VALUE 'HOST';
