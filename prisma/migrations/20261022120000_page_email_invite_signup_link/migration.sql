-- AlterTable
ALTER TABLE "page_email_invites" ADD COLUMN     "joinedFromInvite" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "signupInviteId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "page_email_invites_signupInviteId_key" ON "page_email_invites"("signupInviteId");

-- AddForeignKey
ALTER TABLE "page_email_invites" ADD CONSTRAINT "page_email_invites_signupInviteId_fkey" FOREIGN KEY ("signupInviteId") REFERENCES "signup_invites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- BACKFILL START
-- Each signup links to one invite: the latest row for that email created at or before the signup,
-- inside a 10-second window (the send writes the row, then mints the link). If two signups land on
-- one invite, the earliest signup wins. A cancelled row from a failed mint therefore stays unset
-- when the resend is the row that actually minted the link.
WITH candidates AS (
  SELECT DISTINCT ON (s2.id)
    s2.id AS signup_id,
    e2.id AS invite_id,
    s2."createdAt" AS signup_at
  FROM "signup_invites" s2
  JOIN "page_email_invites" e2
    ON e2.email = s2.email
   AND e2."createdAt" <= s2."createdAt"
   AND s2."createdAt" < e2."createdAt" + INTERVAL '10 seconds'
  ORDER BY s2.id, e2."createdAt" DESC
),
one_per_invite AS (
  SELECT DISTINCT ON (invite_id) signup_id, invite_id
  FROM candidates
  ORDER BY invite_id, signup_at
)
UPDATE "page_email_invites" e
SET "signupInviteId" = o.signup_id
FROM one_per_invite o
WHERE e.id = o.invite_id;

-- Only the row whose own signup link was used, and that was claimed for the new account.
UPDATE "page_email_invites" e
SET "joinedFromInvite" = true
FROM "signup_invites" s
WHERE s.id = e."signupInviteId"
  AND s."usedAt" IS NOT NULL
  AND e."claimedUserId" IS NOT NULL;
-- BACKFILL END
