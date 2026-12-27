-- Invite-only is an event content tier. Profiles and pages never use it;
-- a post may only be invite-only when it belongs to an event (an update).
-- A new enum value can't be used in the same transaction that adds it, so
-- these CHECKs sit in their own migration after 20261223160000_event_invite_only.

ALTER TABLE "users"
    ADD CONSTRAINT "users_content_visibility_not_invite_only"
    CHECK ("contentVisibility" <> 'INVITE_ONLY');

ALTER TABLE "pages"
    ADD CONSTRAINT "pages_content_visibility_not_invite_only"
    CHECK ("contentVisibility" <> 'INVITE_ONLY');

ALTER TABLE "posts"
    ADD CONSTRAINT "posts_invite_only_event_updates"
    CHECK ("contentVisibility" <> 'INVITE_ONLY' OR "eventId" IS NOT NULL);

-- Exactly one of userId / email on an event invite, matching AccessRequest.
ALTER TABLE "event_invites"
    ADD CONSTRAINT "event_invites_user_xor_email"
    CHECK (("userId" IS NOT NULL)::int + ("email" IS NOT NULL)::int = 1);
