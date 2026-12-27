# Project Library — Status

> Live tracker for where we are. Brevity is the feature — the high-level "where are we right now?" doc Claude reads at session start. Full history lives in `JOURNAL.md`.

**Last updated:** 2026-10-03
**Current phase:** Open Beta. **Netwerk (`v0.4.0`) is shipped to production** — the whole stack (two-field visibility, membership flag, in-app + email notifications, comments, transactional email, post photos, BUGS epic) went live on `main`/prod in the 2026-07-25 migration cutover, the project's first major prod schema migration. Follow-ups `v0.4.1` and `v0.4.2` shipped since. **v0.5.0 (Meatup)** — RSVP deepening + Poster Catcher — is staged on `develop` / in final review; next: ship it, then Open Source Launch.
**Usership:** A growing base of real users in open beta — treat prod as live (real data, real accounts). DB operations require approval.
**Authoritative plan (only access if prompted):** [Open Beta – Project Plan (Google Doc)](https://docs.google.com/document/d/1FTW9_Ny-DWrPzHlO1BGGrfQFqOu4JBxZX2j-F_G5OMI/edit)
**Ticket board (only access if prompted):** [ProLib Tickets (Notion)](https://www.notion.so/2d6453d029b080e99ebffce9169b18c6)

## Open Beta

### Netwerk — shipped ✅ (2026-07-25)

Live on prod. First major prod migration: 17 migrations applied behind a maintenance-mode pause, no data loss. Deploy model now: auto `migrate deploy` on build for additive changes; the `proxy.ts` maintenance gate + manual migrate for destructive cutovers. Runbook: [`docs/DEPLOYMENT.md`](../DEPLOYMENT.md).

### Meatup — in progress

- **meatup-1 (RSVP)** — merged to `develop`: plus-one guests (`RsvpGuest`) and server-authoritative [authenticated member identity (`Rsvp.userId`)](https://app.notion.com/p/38d453d029b081c092c6fb5c85536720), which lit up the previously-inert RSVP-actor guard. Migration pending prod deploy.
- **meatup-2 (Poster Catcher)** — merged to `develop` (PR #48): Telegram intake -> LLM extraction -> superadmin `/admin/submissions` review -> publish via the existing event write path. Submissions migration already applied to prod.
- **meatup-3 (polish)** — merged to `develop` (PR #49): map pins show date/time, image lightboxes, signup password confirm, review findings closed.
- **minor-tweaks** (this session, off `develop`) — tag/topic UI DRY'd onto one blue chiclet + shared `TagsField`; Poster Catcher accuracy/UX: times default to Pacific with explicit offset, model → Gemini Flash Lite, location auto-geocodes with a review map, bot reply links to the review queue. Task 1 QA criteria drafted; Task 2 pending user QA. Adds a `latitude`/`longitude` migration on `EventSubmission`.
- **meatup-4 (group messaging)** — on `meatup-4-group-messaging`: conversations addressed by id, per-participant read state, sender attribution only for a page's own managers.
- **meatup-5 (membership + post to page)** — on `meatup-5-membership-post-to-page`, in QA, not on prod. Membership is a per-page policy (Closed by default, Invite only, Request to join; Open is rejected). Every new role is an invitation. Members can post *to* a page in their own voice (`pageId` = audience, `asPageId` = who is speaking). Additive migration `20261003192037_membership_and_post_to_page`.

### Open Source Launch — not started

## Recent work

- **2026-12-23** — `events-release`: end time, calendar, RSVP email, updates/cancel, waitlist, reminders, co-hosts, invite-only events, share/OG. DB races and the Playwright journeys pass. Still on the branch; not committed.

Most recent first. Full detail in `JOURNAL.md`.

- **2026-10-03** — `meatup-5-membership-post-to-page`: membership policy replaces the Join flag; role grants are invitations the invitee accepts; posting to a page (author's voice, page's audience) is separate from posting as the page. Five tickets moved to QA.
- **2026-10-03** — `meatup-4-group-messaging`: MVP group messaging on the 1:1 model, conversations addressed by id, per-participant read markers, page sender attribution only for that page's managers.
- **2026-09-13** — `minor-tweaks`: tag/topic UI unified onto one blue chiclet (removable draft variant) + shared `TagsField`, title-case-on-entry with case-insensitive dedup; Poster Catcher — Pacific-default times with explicit offset, model → Gemini Flash Lite, location auto-geocode + review confirmation map, bot reply links to `/admin/submissions`.
- **2026-08-16** — meatup-2 Poster Catcher: Telegram intake, LLM extraction, superadmin `/admin/submissions`; prod hardening (Open Graph links, anti-hallucination, draft tags); rebased onto develop; prolib-review fixes (SSRF guard, idempotent approve). v0.5.0 release notes updated.

---

## How to use this doc

- Claude reads this at session start (see `.claude/CLAUDE.md`).
- When something ships, move it into "Recent work" with a date; trim entries older than ~2 weeks.
- When a blocker lifts, delete it — this is *status*, not *history* (that's `JOURNAL.md`). Don't accumulate cruft.
