-- Rename the content-visibility value in place. Prisma's generated migration drops and
-- recreates the enum, which fails on existing rows (`PRIVATE` is not a value of the new type).
-- ProfileVisibility.PRIVATE is a different enum and is not touched.
ALTER TYPE "ContentVisibility" RENAME VALUE 'PRIVATE' TO 'FOLLOWERS_ONLY';
