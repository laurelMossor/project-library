# Release Notes

High-level summary of releases for The Project Library. Bullets are intentionally coarse — see `docs/guidance/JOURNAL.md` for the per-session detail and the git history for specifics.

Most recent work is at the top. Dates and contents are correlated from git tags and the journal. `v0.2.0`+ map to real git tags; `v0.1.0` is a retroactive label for the early pre-tag scaffolding (split out at the schema-v0.4 rewrite, the clean architectural break). Later releases are short, incremental polish-and-fix passes.

**Bullet style:** a short bold headline, then one tight clause naming the concrete pieces (semicolon-separated) — one scannable line, no meta-commentary.
> *Example*: **Transactional email** — email verification + password reset via a swappable Resend sender; verification enforced at login.


---

## v0.6.0 — Explore shows what you follow

- **Explore shows what you follow** — Unlisted and Followers only posts and events from the people and pages you follow, the pages you're in, and you, beside everyone's Listed ones; Invite only never appears.
- **Numbered pages** — Explore, Events and profiles show 12 at a time with Previous and Next; search and topics cover the whole collection, and Explore search matches topics too.
- **Simpler sort and cards** — Relevance leaves the sort menu; the visibility pill is gone from cards and post and event pages.

### Bug Fixes

- **Upcoming events on Explore** — no longer drop off past 50; upcoming events come first.
- **Switching profiles** — Explore shows what the profile you switch to follows, without a reload.

## Unreleased — Invite-only events and sharing

- **Invite only** — an event visibility that opens only for the people invited (plus its hosts and the page's admins and editors); anyone else with the link sees a private stub. It stays off Explore. Hosts invite by profile or email, and invites go out when the event is published.
- **Share** — Share uses the device sheet when it exists, otherwise copies the link. Event pages send Open Graph title, description, and cover image.

## Unreleased — Event hosts

- **Co-hosts** — add people who host one event. Every host can edit it, invite, see attendees, add or remove hosts, and cancel or delete it; only an update's author edits that update. A personal event's last host can't leave; deleting an account passes it to another host when there is one. Page-posted events keep the page.
- **Page managers on members' events** — the admins and editors of a page see the whole of a member's event on it, attendees and invites included, and can cancel or delete it. They don't edit it or manage its hosts.

## Unreleased — Event reminders

- **Going reminder** — everyone Going hears about it in the 24 hours before start, members in the Events digest and guests by email. Moving the start more than a day out lets the reminder fire again.

## Unreleased — Attendance limit and waitlist

- **Attendance limit** — optional, 1–10,000. Counts show spots left, or Full and how many are waiting.
- **Waitlist** — a Going RSVP that doesn't fit waits in line; the first party that fits gets a freed spot. Plus-ones that wouldn't fit are refused. Lowering the limit demotes nobody.

## Unreleased — Event end time and calendar

- **End time** — optional, after the start; moving the start keeps the duration. An event is past when it ends (or two hours after it starts, if there's no end).
- **Add to calendar** — Google, or Apple / Outlook via an .ics download. Emails can use a signed calendar token.
- **Time zone on new drafts** — the browser's zone; publishing requires one. Existing events without a zone are Pacific.

## Unreleased — A visibility for each draft

- **Choose who can see a draft** — Listed, Unlisted, or Followers only, on the draft, as the form shows it. Save and Publish send that choice. A member post can't reach more people than its page allows.
- **Content Visibility moves matching posts** — changing it moves posts and events that were on the old one, including when a private profile becomes Followers only. The rest stay.
- **Moving a draft carries its visibility** — Post to and Posting as bring the visibility along, and a member post is lowered to what the new place allows.

## v0.5.3 — Invites that resolve, and one profile at a time (11/28/26)

Invite, visibility, profile-switching, and group-message work from PR #67 (`today-things`).

- **You see what your profile can see** — yourself: your content, follows, and pages; acting as a page: its content and follows.
- **One profile at a time** — the server tracks the profile you're on; "Posting as" and "Commenting as" switch the nav too.
- **Follow as a page** — following while acting as a page follows as the page.
- **Adding to a group message** — posts an "Alice added Sam" line; unread and emailed only for the person added.
- **One profile picker** — group messages and page Members share it.

### Bug Fixes

- **Invites that resolve** — someone who joins from a page's invite link shows as their profile; past signups convert on deploy.
- **Invite rows** — a profile no longer hides behind an email row; Cancel clears every row for that address.
- **Repeat invites and requests** — no longer send another notification.
- **Draft privacy** — picking yourself as author no longer moves a page draft to your profile.
- **Removed authors** — someone removed from a private page no longer sees their posts there.
- **Silent clicks** — an action that can't reach the server now says so.
- **Message** — Message on a page's own post opens the page, not the person who wrote it.
- **Notification settings** — save to the profile on screen, even if another tab has switched.
- **Polish** — page draft banner; edit prompts hidden from non-editors; "Invites sent" clears on cancel.

---

## v0.5.2 — Menus, connections, and creating in place (10/18/26)

Nav and menu rework from PR #64 (`polish-3-menu-and-destination-surfacing`); the Create button, membership default, and review fixes from PR #65 (`bits-and-bobs`).

- **Identity menu** — Settings, switching identities, and Log out live in one menu under your profile picture, with a Create a page chip.
- **Captioned main menu** — Connections is a top-level item; every item carries a short caption; a new Events item opens Explore filtered to events.
- **Members and connections on profiles** — pages show a public member count; Followers, Following, and Members each open a list; the member list is members only.
- **Find people** — shows five random public profiles before you search, people you don't follow first; results use the same profile card as everywhere else.
- **Page invites** — pending invites carry an attention dot, and Accept / Decline open right on the row.
- **Create from a profile** — a "+ Create" button beside the collection search on any profile you can post to or as; it opens New Post / New Event aimed at that profile, so a member's draft starts on the page in their own voice.
- **Leaner profile collections** — the redundant "{name}'s Collection" and "History" headings are gone; the profile header already names the owner.
- **Member posts follow membership** — opening a Closed page to Invite only or Request to join turns member posts on by default; admins can still switch it off.

### Bug Fixes

- **Menu dismiss** — clicking outside an open menu closes it without also clicking whatever was underneath.
- **Notification dots** — unread dots on the bell and menu icons pin to the icon's corner consistently.
- **Post titles after publishing** — an untitled published post shows "Title (optional)" while you edit it, so a title can be added later.
- **Safe login redirects** — login only returns you to an in-app page; a crafted link can't send someone off-site after they log in; a Create target survives being asked to log in again.
- **One draft per Create** — starting a post or event no longer leaves a duplicate empty draft behind.

---

## v0.5.1 — Page activity notifications (10/15/26)

- **Page activity notifications** — when a post or event is published in a page, its admins, editors, and members hear about it in their personal bell; the person who published it is left out; new "Page activity" email setting, on by default.
- **Publishing is one-way** — a published post or event can't be moved back to draft.

---

## v0.5.0 — Meatup part 2: Groups & Messaging (10/13/26)

Group messaging, page membership, member posting, account setup, and deletion. Group messaging is on `meatup-4-group-messaging` (PR #52), generated avatars on `meatup-6-boring-avatars`, setup plus deletion on `meatup-7-odds-and-ends`, and comment tagging on `comment-mentions`; none are merged yet. Invite by email merged in PR #59 (`meatup-11-inapp-group-invite`).

- **Group messaging** — multi-person threads alongside DMs; pages act as shared inboxes; per-person read state.
- **Page membership settings** — Closed / Invite only / Request to join, set per page; members auto-follow the page.
- **Role invitations** — page roles are invites the person accepts; pending invitees show in the member list.
- **Invite by email** — page admins invite by address from Connections with an optional note, up to 20 a day; existing accounts get the in-app invite; new people get a signup link and find the invite waiting after they join; invite notifications ask "Approve or Decline?".
- **Plain-letter invite emails** — site and page invites read as a short note with the link written out plus a plain-text part, to stay out of Gmail Promotions.
- **Members post to a page** — members post and create events on a page, credited as "alice › Page"; admins and editors can post to their page in their own voice or as the page, even when member posts are off.
- **Generated avatars** — profiles without a photo get a Bauhaus mark in Project Library colors.
- **Account and page setup** — one "Set up your account" page for a new person and a new page; the handle is the URL; name and handle fill each other until one is typed by hand, on signup too.
- **Confirm before anything is kept** — a new page is only created on "Looks good"; leaving, reloading, or Back never deletes an unfinished account; "Delete this account" is an explicit, confirmed action that only works before setup is finished.
- **Delete account and page** — any page admin can delete that page; deleting an account or a page leaves a tombstone so other people's messages and comments remain.
- **Comment tagging** — type @ to tag a person or page; real handles show bold; "tagged you in a comment" notification opens the comment; comments read oldest to newest.

### Bug Fixes

- **Event images** — deleting an event removes its stored images.
- **Page settings visibility** — a page admin opening profile settings directly now sees the visibility sections.
- **Explore is listed-only** — your own and your pages' unlisted or private posts no longer appear on Explore; they stay on your profile.
- **Post updates** — anyone who can open a post now sees its updates, including on unlisted posts.
- **Setup deletions** — closing a second setup tab can no longer delete an account that was just confirmed; a new page's handle can't land on a different page.
- **Role tags** — roles read "Admin", "Editor", "Member", and "Me", and the nav shows your role on a page right away.
- **Pins** — pin controls follow the server's rules and appear only on the profile on screen.
- **Signup handle** — the handle is a clearly required field, and an empty one says so.
- **Post title placeholder** — "Title (optional)" is faded grey again; the new-page name uses the same style.

---

## v0.4.3 — Meatup part 1 (9/19/26)

- **Member RSVPs** — logged-in members RSVP with auto-filled identity; closes email spoofing on member RSVPs.
- **Plus-one guests** — one guest per RSVP with guest-aware counts; toggle in the form and guest row in the attendee list.
- **Event map & dates** — no default SF pin; map hidden until a place is picked; past events off Map View; posted dates with local-time timestamps; map pin popup shows date and time.
- **Poster Catcher and revisions** — Telegram bot stages posters/links; vision LLM extracts fields; superadmin review & publishes. PDT-default times; locations auto-geocode with a review map; bot reply links to the review queue.
- **Superadmin gate** — env allowlist for operator `/admin/*` surfaces.
- **Password confirm** — signup asks for the password twice, matching reset.
- **Open photos** — event banners and profile photos open full-size from the cropped view.
- **Tags & topics** — unified onto one blue chiclet; title-cased on input with case-insensitive de-dup.

### Bug Fixes

- **Page handle editing** — pages can change handle from Page Info settings.
- **RSVP display** — attendee count includes guests; timestamps show local date and time.
- **Description wrap** — long URLs in post and event descriptions wrap instead of clipping.

---

## v0.4.2 — Fast-follows and bug fixes (2026-08-09)
- **Remove placeholder About and Community Guidelines content** — Not in line with the site's AI content policy (which is also only in draft)
- **Notification email delivery** — scheduled digest flush no longer silently no-ops in prod; cron targets the canonical `www` host instead of the redirecting apex.
- **Settings consolidation** — profile visibility, content visibility, and email notifications now live together on one `/settings/profile` page (reached via "Edit Profile Settings").

### Bug Fixes

- **Avatar sync** — a changed profile photo now updates the nav profile tag and profile page immediately, with identity derived from one server source instead of a stale client cache.
- **Reset password** — the account Settings "Reset Password" button is enabled and links to the existing reset-via-email flow, instead of sitting disabled as a placeholder.

---

## v0.4.1 — Invite tooling & email-link fix (2026-07-26)

- **Email link fix** — production verification, password-reset, and notification links now resolve to the canonical site URL instead of `localhost`
- **Tooling** — `npm run invite`, an interactive operator CLI for sending beta invitations via Resend, with a dedicated invite email template.

---

## v0.4.0 — "Netwerk" (2026-07-25)

The Netwerk release: privacy/visibility, membership, notifications, transactional email, and release safety. Shipped to prod 2026-07-25 — the project's first major prod schema migration.

- **Two-field visibility** — profile (Public / Private) and content (Listed / Unlisted / Private) visibility; centralized enforcement, cascade-sync, identity-scoped messaging.
- **Membership & access requests** — page members (add / remove / role-change, self-leave); Request-to-Follow / Request-to-Join approval flow; private-profile locked preview; self-service Join behind a beta flag.
- **Comments** — comment on posts and events; compose / edit / delete; comment as a page.
- **Notifications** — in-app activity bell (Activity-Streams dispatcher, per-recipient fan-out) and a coalescing email digest; per-context preferences; one-click unsubscribe.
- **Transactional email** — email verification + password reset via a swappable Resend sender; verification enforced at login.
- **Post photos & captions** — carousel photo add/edit for posts on a shared upload/modal helper.
- **Schema-invariant hardening** — DB CHECK constraints; guarded post creation; closed an ownership-reassignment hole.
- **CI, uptime & release safety** — `validate` PR gate; `/api/health` + scheduled prod ping; `migrate deploy` on build; `proxy.ts` maintenance-mode gate for destructive cutovers.
- **Bug-fix & inline-edit rounds** — shared profile-update executor (silent data-loss fix); `session.dirtyFields`-driven inline fields; BUGS epic (connections refresh, deep-links, stale-session).
- **Tooling** — `/prolib-qa`, `/prolib-review`, `/prolib-pm` skills; Playwright E2E efficacy pass.

---

## v0.3.2 — Bug fixes (2026-05-09)

- **Production sync** — applied the final pending migration to prod Supabase, reseeded, uploaded missing images.
- **Fixes** — stale `/profile` route references in E2E tests; page-owned events no longer leaking onto the creator's personal profile.

## v0.3.1 — "Beta ready as I'll ever be" (2026-05-09)

The beta-prep polish push.

- **Map view polish** — controls bar, radius filtering, viewport-aware counts, iOS Safari sizing fix; shared Leaflet/location-search components.
- **Beta UX layer** — global profile search page, welcome banner, landing headers, early-beta messaging.
- **Settings/profile rework** — `/profile` consolidated into `/settings`; expanded personal-info form; edit/preview reversal.
- **Event timezone support** — human-readable seed format and timezone-aware display.
- **M4 polish** — custom 404, `/about` and `/guidelines` pages, footer/banner cleanup; shared delete-confirm, publish hints, image auto-compression.

## v0.3.0 — Seed rewrite & many minor fixes (2026-05-07)

- **Seed system rewritten** — self-contained per-user / per-page JSON packets; tests auto-seed a fresh DB.
- **Profile UX overhaul** — consolidated user/page edit into one `ProfileEditClient`; WYSIWYG inline elements (links + text).
- **Microsite & profile polish** — About Page entry point, settings avatar, photo captions, RSVP autofill, profile search dropdown.
- **Performance** — N+1 query sweep across page events/posts routes; dead code removal.
- **Bug fixes** — page posts no longer defaulting to draft; explore sorting so events stop dominating the feed.

## v0.2.0 — First official version (2026-05-05)

The cumulative baseline. The app was rebuilt onto the unified **Page** model (schema v0.4) and most of its core features landed before this tag, mid-way through the Spats launch.

- **Schema v0.4** — eliminated Owner/Org/Project; unified everything onto a single **Page** concept with a role-based **Permission** table (ADMIN/EDITOR/MEMBER).
- **Profile switching** — act as yourself or as any Page you manage, via `ActiveProfileContext`, with server-enforced permissions.
- **Conversation-based messaging** — polymorphic participants (User or Page), shared Page inboxes, unread notifications, inline tabbed message view.
- **Authoring & inline editing** — batched `InlineEditSession` save model, draft/published post lifecycle, inline-editable profiles, posts, and events.
- **URL flattening** — unified `/[handle]` routes backed by a single `Handle` table; old `/u/`, `/p/`, `/o/` trees removed.
- **Invite-gated signup** — single-use email invites, with a dev bypass for local/test.
- **Explore & collections** — filtering, sorting, grid/list/map views (Leaflet), pinned posts, profile pictures, image captions.
- **Foundations** — Playwright E2E suite, basic observability/logging, Vercel analytics.

## v0.1.0 — Early scaffolding (pre-release)

Initial build on the original Owner/Org/Project schema (the v0.3 data model). Pre-tag; "just hacking away."

- **Owner/Org/Project data model** — v0.3 schema initialized and deployed to production Supabase.
- **Profile & settings** — user and org profile settings pages, inline profile editing, org switching with session-owner permission checks.
- **Filtering UI** — reusable view-toggle (grid/list/map) components.
