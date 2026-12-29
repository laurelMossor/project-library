# Visibility & Privacy — The Rules

> The single contract for who sees what. Read it before touching any route or component that
> reads, lists, or changes user, page, event, post, message, or image data.
>
> Three questions stay apart, each with one home:
> - **Who may see it:** `src/lib/utils/server/visibility.ts`. Every gate lives here.
> - **How widely someone may post:** the visibility table and visibility rules in `src/lib/const/content-visibility.ts` (pure, safe to import on the client).
> - **Who may act** (edit, post as a page, host, manage): `src/lib/utils/server/permission.ts`.
>
> Making permissions configurable later changes one helper or one table row, never the gates. When
> you extend privacy to a new surface you apply these helpers. Never invent a rule in a route or
> component.

---

## 0. The model

Three fields decide who sees what.

| Field | On | Values | Decides |
|-------|----|--------|---------|
| `profileVisibility` (**Profile Visibility**) | User, Page | Public, Private | who sees the profile: the full profile or the locked stub |
| `contentVisibility` (**Content Visibility**) | User, Page | Listed, Unlisted, Followers only | the visibility a new post or event starts at |
| `contentVisibility` (the item's **visibility**) | Post, Event | the three above, plus Invite only for events | who can view it, and which collections show it: on a profile, and on Explore by follows and membership |

Profile Visibility and Content Visibility are separate settings. Only the person, or a page's admins (invariant 11), changes them.

### Profiles

- **Public:** the full profile. Found in search, and can be suggested (invariant 5a).
- **Private:** still found in search, but it renders a **locked stub**: name, handle, avatar, and a request-to-connect button. No headline, bio, location, or content. Follows need approval. A private profile's Content Visibility is always Followers only (R7).

### Visibilities

A visibility answers two questions:
- **Can view:** who can open it.
- **Shows in a collection:** whose collections list it. In code: `view` and `collection`. Notifications ask `view`.

| Visibility | Can view | Shows on a profile | Shows on Explore |
|------|------|----------|---------|
| Listed | anyone | anyone | anyone |
| Unlisted | anyone | anyone | the followers and members of where it's posted, its author included |
| Followers only | followers and members | followers and members | the followers and members of where it's posted, its author included |
| Invite only (events) | hosts, invitees, people who RSVPed, and the page's admins and editors (§5.3) | hosts, and the page's admins and editors | no one |

- Detail pages, comments, RSVPs, the comment voice picker and notifications ask Can view. Collections ask Shows in a collection: a profile's, a page's and Explore.
- **Explore goes by where a post or event is posted** (invariant 6). A follow is a subscription: you see what the people and pages you follow post, what's posted on pages you belong to, and your own, beside everyone's Listed. Logged out, Listed only.
- Followers only on a page means its followers and its members.
- Wider and narrower follow the table's order (`order` in `CONTENT_VISIBILITY`), which compares audiences. Order is its own column because Listed and Unlisted have the same audience.
- The table is code: `CONTENT_VISIBILITY` in `content-visibility.ts`. A new visibility won't compile until every column is answered. Its audience must be no larger than the visibility above it.
- Invite only is for events, never a Content Visibility. The picker groups the visibilities as Public (Listed, Unlisted) and Private (Followers only, Invite only).

### The rules

Code comments cite these as R1–R10.

1. **Every post and event has one visibility.** It starts at the Content Visibility of where it is posted (`getContentSetting(profilePostedOn(…))`). It can change while a draft and locks at publish. A draft opens only for whoever may edit it, whatever its visibility.
2. **Posting as the profile itself may use any visibility**, wider or narrower than its Content Visibility. Users and pages work the same way. For a page, that is anyone who can post as it: admins and editors.
3. **A member post never reaches more people than its page's Content Visibility.** This goes by who it is posted as, not by role, so a role change never means recalculating posts. An admin who wants a wider event on a Followers-only page posts it as the page. A member can't post Listed on an Unlisted page, because that would put the page's name on everyone's Explore. Event rules differ (§5.3): anyone may make an event Invite only.
4. **Changing a Content Visibility moves exactly what matches it.** Every top-level post and event on the old value, draft or published, moves to the new one. Then R3's limit applies. Updates and replies copy their parent. Narrowing a page's setting brings matching member posts down, and widening it widens them. A person's setting never moves a page's posts, and a page's setting never moves a person's own posts. A Profile Visibility change moves posts only through the Content Visibility it leads to. Going back to Public keeps the Content Visibility and approves pending follow requests. Nothing is sent when a visibility changes this way. A notification someone already got stays; if they can no longer open the item, it shows no title and leads to Not found.
5. **An update or reply has its parent's visibility,** and is posted to and as the same place. It publishes only after its parent. Event rules differ (§5.5): an event update always speaks as its author.
6. **Opening an event does not open its page.** Someone who can open an event on a private page sees the event. The page's name leads to the locked stub, and only its name, handle, and photo come with the event (invariant 8).
7. **A private profile's Content Visibility is Followers only. A public profile may use all three.** `contentVisibilityToSave` works out the setting when either one is saved, so making a profile Private can change its Content Visibility, and that change moves posts (R4). One item on a private profile can still be wider on purpose: it opens for anyone, and Listed puts it on everyone's Explore.
8. **Publishing uses the same check as creating:** the person may still post there. An update or reply gets the same check.
9. **The server saves what the form shows.** Save and Publish on a draft send the visibility the picker shows. The server saves that visibility or refuses with a reason (`isVisibilityAllowed`, `visibilityAsSent`). It never saves a different one.
10. **An RSVP, with any answer, keeps the event:** it can be viewed on any visibility, and never shows in a collection. Event rules differ (§5.2, §5.8).

### How a visibility is worked out: move, then limit

Always in this order, and nothing else in the code decides a visibility.

- **Move:** if the visibility equals the old Content Visibility, it takes the new one. Otherwise it stays.
- **Limit:** a member post comes down to its page's Content Visibility.

| Helper | Does |
|--------|------|
| `whoIsSpeaking(item)` | the only place that tells `PROFILE_ITSELF` (any visibility) from `PERSON_ON_PAGE` (a member post, up to the page's setting) |
| `carryVisibilityOver` | move, then limit: a setting change, or a draft whose Post to or Posting as changed |
| `limitVisibility` / `isVisibilityAllowed` | the limit alone |
| `widestVisibilityAllowed` | what the picker greys out |
| `visibilitiesMovedBy` | builds the bulk updates for a setting change, so SQL never restates the rule |

Changing Post to or Posting as on a draft carries its visibility over this way. That save sends only the move, and the form shows the result before the next save.

### Where it lives is not who's speaking

`pageId` is where it is posted. `asPageId` is the voice. When `asPageId` is set it equals `pageId`: the page is speaking. When it is null the person is speaking, even if the post lives on a page. Speaking as yourself keeps the draft where it is, and only the person who started the draft may take that voice (`changeContentVoice`). An admin or editor may post to a page or as that page. A member may post to a page only when it allows member posts, and never as the page. `showOnAuthorProfile` only changes where a person-voiced post on a page also appears. It never changes who can see it.

### Accepted tradeoffs

- **One value can't tell "set by hand" from "on the Content Visibility".** On a Listed profile, a post set by hand to Followers only moves with the setting: change the setting to Followers only and back to Listed, and that post comes back Listed. Settings says what will move.
- **A member post can come back wider** after its page's setting narrows and then widens again. People have full control on their own profile, not as a member of a page.
- **Event photos aren't gated on their own.** They appear only on pages people can already open.

---

## 1. Invariants (never violate these)

Each invariant says where a rule is enforced.

1. **One layer, no scattered checks.** Visibility decisions come from `visibility.ts` helpers. A
   route must never re-implement "is this PRIVATE and am I a follower" inline.

1a. **You see what the profile you're on can see: its own content, what it follows, and the pages it holds a role on.**
   On your personal profile that is your own content, the people and pages you follow, and every page
   you are an admin, editor, or member of. Acting as a page, it is that page's own content and what
   that page follows. Pages hold no roles, so another page you belong to is not visible until you
   switch back to yourself. A notification is read as the profile it was sent to (`contextPageId`),
   never as whoever triggered it. Laurel admins Page A and is a member of private Page C: as Laurel
   she sees both; acting as Page A she sees Page A and what Page A follows, and Page C comes back
   when she switches to herself. Editing, deleting, and pinning still come from your roles, and you
   have to be able to see something before you can change it. Build the viewer with `viewerFor` /
   `getViewerContext` — never from a bare user id.

   **The cookie is the browsing profile; a tab speaks as the profile it shows.** The `acting_page`
   cookie is the last profile you switched to, and a refresh or a full page load renders as that
   profile. Known gap: an in-app link click, or a filter or page change on a collection, renders the
   new page as the cookie's profile but keeps
   the nav, so a stale tab can mix two profiles until its next save, switch, or reload. A new post,
   event, comment, follow, or notification setting speaks as the tab's `as` (`speakingAction`),
   checked with `actingViewer` — a page this person can't act as is refused, never rewritten as the
   person. A missing `as` writes nothing. Picking a voice — a draft's author, "Commenting as" —
   switches you to that profile through the same `switchProfile` as the nav, so the nav changes
   with it. The browsing profile changes through **one door**: `switchProfileAction`, which checks
   the role through `actingViewer` and writes the `acting_page` cookie. A render in that request
   reads the cookie, so the page draws as the new profile. A draft's new author is part of that same
   request. A refresh that would be Not found — the browsing profile can't see the page — goes to
   Explore instead. A typed visit to that URL still shows Not found. A comment's voice picker greys
   out, with a reason, any profile that can't see the thread (`voicesThatCanView`); the nav switcher
   stays open. Acting as a page, "+ Create" shows only on that page.

   **A draft is visible to a profile that may edit it** (`isContentOwner`): as yourself, your own
   drafts plus page-voiced drafts of pages you edit; acting as a page, only that page's drafts. The
   normal content gate still applies — the profile that speaks a draft can always see it. The
   event attendee list follows the same rule, and so does a page's collection: it lists exactly the
   drafts this profile could open (`draftsEditableBy`, the clause `isContentOwner` states for one
   row), so an editor sees the page's drafts and a member sees their own draft on the page.

2. **Content-authoritative enforcement.** `whereVisibleTo` reads the post's or event's own visibility.
   Profile Visibility governs the profile view, and Content Visibility the visibility new content starts
   at. Neither re-gates content that already exists.

3. **A new post or event takes the Content Visibility of where it is posted** (R1). `createPost` and
   `createEvent` do this. An update or reply copies its parent (`copyToUpdates` in
   `content-changes.ts` keeps them in step). A top-level draft may send the visibility its form shows;
   the server saves that visibility or refuses (R9). A move carries it over. `contentVisibility` has no
   schema default, so a raw `prisma.*.create` without it fails.

4. **A Content Visibility change moves matching posts** (R4). `applyContentSettingChange` runs in
   the profile save's transaction, and only when the stored Content Visibility actually changes.
   The profile save, a draft save that writes a visibility or a placement or publishes, and a create that
   can be born published all hold `lockContentSetting` and read the setting after it, so no save
   writes a visibility checked against a setting that has since changed. Auto-approving pending follows
   and joins is keyed on Profile Visibility becoming Public, not on content.

5. **Profiles are discoverable; private profiles reveal only identity.** `profileListWhere` returns
   `{}` (all profiles searchable). A private profile with no viewer edge renders the locked stub
   (`resolveProfileAccess` → `LOCKED`), for signed-out and signed-in viewers alike, never a 404.
   The search path (`search.ts`) and the stub component must both strip headline, interests and
   location for private profiles.

5a. **Suggestions are Public only; search is not.** Search lets a private profile be *found*. A
   suggestion *pushes* a profile at strangers (the Find people "5 people" default), and a private
   profile never agreed to that — so `profileSuggestionWhere` filters to Public. Don't reuse
   `profileListWhere` to suggest.

5b. **Counts public, lists gated.** On a full profile the follower / following / member *counts* are
   public. The **Followers / Following lists** open for anyone who sees the full profile
   (`canViewFollowList`; a locked stub shows no lists). A page's **member list** is members only
   (`canViewMemberList`). The list action enforces these server-side; the UI hiding a link is not
   the gate.

6. **Explore goes by where a post or event is posted.** Listed shows for everyone. Unlisted and
   Followers only show for the followers and members of where it's posted, its author included
   (an approved follow; a pending request doesn't count). Acting as a page, that's the page's
   follows and its own posts. Invite only, drafts and cancelled events never show. Explore is
   `getCollectionPage({ type: "EXPLORE" }, viewer, query)`, over `collectionOf({ type: "EXPLORE" }, viewer, …)`,
   whose audiences come from the `explore` column of `CONTENT_VISIBILITY`.

7. **Content the viewer can't open 404s (never 403).** A detail or mutation route for content the
   viewer can't open returns 404, so it can't be told apart from "missing". This includes
   **mutation** routes: gate viewability first (→ 404), then authorize the edit (→ 403 only for
   viewable-but-not-editable). Use `requireViewableEvent` / `requireViewablePost`. Event rules
   differ (§5.3): a published Followers-only or Invite-only event shows its locked stub instead.

7a. **A locked profile hides its collection everywhere.** A profile's collection is served only by
   its profile page, which calls `getCollectionPage` after `resolveProfileAccess` and renders the
   locked stub for non-edge viewers instead. There is no JSON collection route, Explore's included;
   if one is ever added, it must gate on `resolveProfileAccess` (404 unless `FULL`) and call
   `getCollectionPage` — an API must not serve what the page view hides.

8. **Embeds carry only attribution fields.** Nested selects on another entity ship
   `publicUserEmbedFields` / `publicPageEmbedFields` (id/handle/name/avatar) — never bio, location,
   interests, aboutContent, email, or the visibility fields.

9. **Messaging is identity-scoped, ADMIN/EDITOR for pages.** Page conversation access uses
   `getManagedPageIds` / `canPostAsPage` (ADMIN/EDITOR) — **never** `getPagesForUser` (which
   includes plain MEMBER). Acting as a page is verified from the session on the thread GET and on
   every write action, never trusted from a client `asPageId`. Access, read state, and the writes
   live in `src/lib/utils/server/message.ts`. The read-route prelude is `message-routes.ts`. The
   write guard is `message-commands.ts`, behind `src/lib/actions/message.ts`. Callers apply those,
   never re-derive the check. For DMs **and groups**:
   - **Participant-only.** A conversation is reachable only by an identity that is a participant;
     everyone else gets **404** on every method (never 403 — no existence leak).
   - **History from join time.** A participant sees only messages sent at/after it joined (its
     participant row's `createdAt`) — in the thread, the inbox preview, and unread counts.
   - **A page speaks with one voice.** Other members see a page's messages as the page only. The human
     sender (`Message.senderId`) is included **only** when the viewer is that same page (its
     co-managers) — never in another member's payload.
   - **Leaving as a page is a manage action (ADMIN, `canManagePage`)** — it removes the page for all of
     its managers. EDITORs may still read, send, rename, and add.
   - **Read state is per identity** (`ConversationParticipant.lastReadAt`); a page's marker is shared by
     its managers. Email read-suppression uses the same marker (`isMessageReadBy`).
   - **A departed speaker leaves a tombstone.** When the person or page who sent a message is gone,
     the message keeps its place with its words removed (`deletedAs`). Comments do the same.

10. **Mutations authorize the specific target**, derived from the session — "logged in" is never
    enough. Guard the id, not just the verb (IDOR is the default failure mode).

11. **Changing a page's settings is a manage action, not an edit action.** For a Page, only
    ADMIN (`canManagePage`) may change `profileVisibility`, `contentVisibility`, `membershipPolicy`,
    or `allowMemberPosts`. An EDITOR (`canPostAsPage`) may edit the rest of the profile. Enforced in
    `saveMyProfile` via the caller's `allowManageChange` flag (the `/api/me/page` route derives it
    from `canManagePage`), so one of those fields from a non-admin is rejected (403) before the
    write. A user always controls their own profile's visibility (self is authoritative).

12. **A post is never wider on its author's profile than on its page.** A post on a page reaches the
    page's audience. Showing it on the author's profile (`showOnAuthorProfile`) adds a place it
    appears; `belongsTo`'s USER case (used by `collectionOf`) still requires the viewer to be
    able to see it on that page. Following the author is not enough to see a private page's member
    post. Placement (`pageId` / `asPageId` / `showOnAuthorProfile`) can change only while the post is
    a draft, and a reply copies its parent's placement. The author gets no shortcut either: an
    author removed from a private page loses sight of their posts there, like any non-member. A page
    admin can still delete them.

---

## 2. The helpers, and when to reach for each

| You are… | Use |
|----------|-----|
| an anonymous viewer | `UNAUTHED_VIEWER` — empty lists, so a query matches nothing it shouldn't |
| the person, with their roles | `personalViewer(userId, pageRoles)` |
| acting as one page | `pageViewer(userId, pageId)` |
| the viewer for this request | `getViewerContext()` — once, at the top of a handler |
| a viewer the caller already has a session for | `viewerContextFor(ctx)` |
| one exact page voice | `actingViewer(userId, pageId)` — null when they can't act as it; unlike `viewerFor`, it never falls back |
| a recipient (bell, email, @-mention) | `viewerFor(userId, contextPageId)` |
| the profile this viewer is | `profileRef(viewer)` |
| "is this the viewer's own profile?" | `isViewerProfile(viewer, ref)` |
| showing a page's manage controls | `canManageFromProfile(viewer, pageId)` |
| a follow of a user / a page | `isFollower` / `isFollowingPage` |
| a role on a page | `isMember(viewer, pageId)` |
| seeing a profile | `canViewProfile(kind, entity, viewer)` |
| full profile or locked stub | `resolveProfileAccess` → `ProfileAccess` `FULL` / `LOCKED` |
| a profile's follower list | `canViewFollowList(access)` |
| a page's member list | `canViewMemberList(viewer, pageId)` |
| may this profile edit this draft | `isContentOwner(viewer, content)` — the one-row form of the draft clause. Event hosts: §5.4 |
| opening one post / event | `requireViewablePost` / `requireViewableEvent` (missing and hidden are both null) |
| an event the viewer can't open | `getLockedEventStub(id)` → `LockedEventStub` — attribution only, for a published Followers-only or Invite-only event; null means 404 (§5.3) |
| any other post or event query | `whereVisibleTo(viewer, where)` — Can view by default. Pass a `ContentQuestion` (`view` / `collection`) as the fourth argument |
| a host, an invitee, someone who RSVPed | nothing to call: `whereVisibleTo` adds them (§5.2) |
| the invites that are this viewer's (the Invited tab on /events) | `liveInvitesFor(viewer)` — the same rule `invitedContent` uses; null when there can be none (§5.2) |
| a collection (Explore, a profile, a page) | `getCollectionPage(place, viewer, query)` for a page of cards; `collectionOf(place, viewer, where, table)` for the `where` under it. Both ask `collection`. A `CollectionPlace` is a person, a page, or `{ type: "EXPLORE" }` |
| which notice recipients can view it | `recipientsWhoCanView(object, recipients)` — keys from `viewerKey` |
| which voices may comment | `voicesThatCanView(userId, object)` |
| a profile search | `profileListWhere` (returns `{}`) + strip stub fields for a private profile |
| profiles we suggest | `profileSuggestionWhere` (public only) |
| where a draft is posted, for its picker | `postedOnProfileFor(content, viewer)` → `PostedOnProfile` (const/content-visibility.ts) — null when a member post's author no longer has a role |
| working out a visibility | `carryVisibilityOver` / `limitVisibility` / `widestVisibilityAllowed` / `visibilitiesMovedBy` (§0) |
| a profile's Content Visibility changed | `applyContentSettingChange(profile, from, to, tx)` — only the posts and events on the old visibility |
| deciding or changing a visibility from a profile's setting, in a transaction | `lockContentSetting(tx, profile)` — holds the setting still and reads it |
| reading a profile's two settings, outside such a transaction | `profileSettings(profile, db?)` — `not_found` when the profile is gone |

The shape of a viewer is `ViewerContext`. Build one with `personalViewer` or `pageViewer`. Don't assemble the lists by hand.

**`viewer.actingPageId` is a voice only inside a `speakingAction` handler**, where it was checked against the tab's `as`. Anywhere else (`authedAction`, a server page) it is only the profile the switcher is on: use it to choose what to show, never to record or announce who acted. Event notices take the acting person's id and work out the voice themselves (§5.3, "Who an event notice names").

---

## 3. Checklist for adding or changing a data route

- [ ] Built `viewer` once via `getViewerContext()` (or `viewerFor` for a notification recipient). Never from a bare user id.
- [ ] **Profile detail:** gated with `resolveProfileAccess`. The stub is identity-only.
- [ ] **Content detail:** `requireViewablePost` / `requireViewableEvent` (or `getPostVisibleTo` / `getEventVisibleTo`); can't open → **404**, except a published Followers-only or Invite-only event's locked stub (§5.3). A draft opens for a profile `isContentOwner` allows.
- [ ] **Create / comment / follow / notification settings:** built on `speakingAction`. The voice is the handler's `viewer`, checked from the tab's `as` — never the cookie, and never an unchecked client `asPageId`.
- [ ] **Content list:** `whereVisibleTo` or `collectionOf` beside the caller's filter. A collection page (Explore, Events, a profile) is `getCollectionPage(place, viewer, query)`; Explore is the place `{ type: "EXPLORE" }`.
- [ ] **Create/PATCH content:** a new post or event takes the Content Visibility of where it is posted. A top-level draft may send the visibility its form shows; the server saves that visibility or refuses. An update or reply keeps its parent's. A move carries the visibility over.
- [ ] **Embeds** use the attribution-only selectors.
- [ ] **Relationship lists** gate on the parent profile first.
- [ ] **Events:** Event rules differ (§5). Attendee names and emails only for hosts and the page's admins and editors (§5.8). Guest cookies are read only through `getViewerContext` (§5.2). Each notice picks its own recipients, and Can view only removes the ones who can't open the item (§5.3). Event permission checks go through `eventAuthority`, and a post's through `contentAuthority` (§5.4). Event notices go through `event-news.ts` with the acting person's id, never an actor (§5.3).
- [ ] **Messaging:** page access via `getManagedPageIds`/`canPostAsPage`; `asPageId` verified on every method.
- [ ] **Conversations (DM or group):** participant check → 404 otherwise; messages floored at join time;
      a page message's human sender only for that page's managers; page leave is ADMIN-only.
- [ ] **Mutation:** authorization verifies the caller may act on *this* id.
- [ ] A test exists that a wrong-viewer request gets 404 / a stub / an empty list — not the content.

---

## 4. Anti-patterns that have bitten this codebase

- **Creating content without inheriting its visibility.** A create route that sets `contentVisibility`
  itself instead of taking it from where it is posted gave private-parented content a Listed visibility
  that leaked to feeds. Route through the `createPost` / `createEvent` utils. (The top finding of
  the 2026-07-03 audit.)
- **Saving a different visibility than the draft form shows.** The server keeps the sent visibility or refuses. It does not lower it.
- **`getEventById` / `getUserByHandle` / `getPageById` do NOT gate** — low-level fetchers; the
  caller must gate.
- **Using `getPagesForUser` to authorize page access** — it includes plain MEMBER. Use
  `getManagedPageIds` / `canPostAsPage`.
- **Gating one HTTP method but not its sibling** (GET vs PATCH), or the SSR page but not its JSON API.
- **Rendering a private profile's headline/location** in the stub or search results.
- **Returning 403 for forbidden content** — leaks existence; return 404.
- **Letting visibility pick who's told.** Gating a page announcement on visibility alone once told a whole page about an invite-only event. Each notice picks its own recipients, and Can view only removes the ones who can't open the item.
- **Building an event's authority by hand.** `{ ...event, eventId: event.id }` at each caller is how comment moderation left hosts out. Use `eventAuthority`.

---

## 5. Event rules

Events follow everything above unless this section says otherwise. This section lists only the rules that differ. Enforcement lives in `visibility.ts` and the event utils (`event.ts`, `rsvp.ts`, `event-news.ts`). Apply their helpers; never re-derive a check in a route or component.

### 5.1 An event is not its page

- An event posted on a page lives there and starts at the page's Content Visibility (R1). Opening the event never opens the page or its other content (R6). Someone who can open the event only because they host it, were invited, or RSVPed sees that event and its updates, and nothing else of the page. A private page shows them its locked stub.
- Page roles still count on the page's own events. The page's admins and editors (`canPostAsPage`) can open, list, moderate, cancel, and delete every event on the page, invite-only ones included. Plain members get what the event's visibility gives them.

### 5.2 Hosts, invitees and RSVPs

Three kinds of people get more than an event's visibility gives them:

| Who | Can view | Shows in a collection (for them) | Told about it | Enforced by |
|-----|------|-----------------|---------------|-------------|
| A host (§5.4) | on any visibility | yes | yes | `hostedEventIds` on the viewer → `hostedContent` |
| An invitee, while the invite is live | on any visibility | no | yes | `invitedContent` — by account (`userId`), by a claimed address (`claimedUserId`), or by the signed link (`linkedInviteIds`), through `liveInvitesFor` |
| Someone who RSVPed, with any answer | on any visibility, even after the event is narrowed | no | by answer (§5.8) | `rsvpedContent` |

- "Shows in a collection" here means profile and page collections. **Hosting, an invite or an RSVP never adds an event to Explore, and never keeps one off.** Explore goes by where it's posted (invariant 6), so a co-host sees an event there exactly when they would without hosting it: it's Listed, or they follow its profile or belong to its page. They always have it under Hosting on /events.
- A member gets these on their personal profile only (`ownUserIds`), not while acting as a page.
- A signed-in invitee is recognized by their account, or by an address invite their account claimed (at signup, `claimEventEmailInvites`, or when the host typed an address that already had an account). A guest without an account is recognized by a signed cookie that an emailed link sets. The cookie is sent only on `/events/{id}` paths. That's why a guest sees an event's updates on the event page, not on `/posts/{id}`.
  - **An RSVP:** the link in the RSVP email (`guestRsvpIds`), read only by `getViewerContext`.
  - **An invite:** the link in the invite email (`/events/{id}/invite?t=`, signed with its own purpose in `signed-token.ts`) sets the invite cookie. `withLinkedInvites` reads it into `linkedInviteIds` for both `getViewerContext` and `viewerContextFor`, signed in or out, so someone invited at another address can open, comment and RSVP.
- Never build these lists by hand. The Invited tab on /events reads `liveInvitesFor`, so a removed invite or a cancelled event leaves it. Its Going tab also counts an RSVP made signed out with the account's email, the same match the event page makes (`getRsvpByEmail`); accepted risk: anyone can type an address, but it only lists events the person can already open.
- A signed link works for whoever holds it, the same as the RSVP link. An invite's link stops working once the invite is removed (§5.7).

### 5.3 Visibilities on events

- Events may use all four visibilities (`EVENT_VISIBILITIES`). Posts may not use Invite only (`POST_VISIBILITIES`). The only exception is an event's update, which copies its event's visibility (DB CHECK `posts_invite_only_event_updates`).
- **Listed and Unlisted events open for anyone with the link**, signed in or not. That is how hosts share an event with people who aren't on the site.
- **An event the link can't open shows its locked stub, never a 404.** This applies to a published Followers-only or Invite-only event (`CONTENT_VISIBILITY[visibility].lockedStub`), for anyone who can't open it, through `getLockedEventStub` and `LockedEventPreview`. It works the way a private profile shows its stub.
  - The stub shows who is hosting the event (attribution fields only, invariant 8) and who it is for.
  - It shows nothing else: no title, time, place, description, or photos.
  - **Followers only:** "Only followers of {profile} can see this event," with a follow button. A follow request is needed if the profile is private. Following opens it.
  - **Invite only:** "This event is invite only." Ask the host for an invite.
  - A draft still 404s, and posts still 404 (invariant 7).
- **Followers only** opens for followers and members of where it is posted (§0), plus hosts and people who RSVPed (§5.2).
- **Invite only:**
  - **Can view:** hosts, invitees, people who RSVPed (§5.2), and the admins and editors of the page it is on (its audience is `PAGE_MANAGERS`). Anyone else with the link sees the stub.
  - **Shows in a collection (for them):** on a profile, only hosts and the admins and editors of the page it is on, through the same visibility clause. Never on Explore (`collectionOf({ type: "EXPLORE" }, viewer, …)`).
  - **Told about it:** hosts, invitees, and people who RSVPed (`invitedContent`, `rsvpedContent`). Publishing one on a page tells the page's admins and editors, not its members.
  - Hidden from search engines (`robots` in `src/app/events/[id]/page.tsx`). Link previews show only what a signed-out visitor can open (`generateMetadata` on that page), so a stub's preview carries no title, description, or image, and is `noindex`. Event ids are hard to guess (cuid2).
- **Anyone may choose Invite only anywhere:** on their own profile, as a page, or as a member posting to any page, Followers only included. Its audience is the smallest of any visibility, so it is always within R3's limit. Invitees outside the page are people the host named one by one, not an audience the page broadcasts to. A Content Visibility change never moves an invite-only event, since Invite only is never a Content Visibility.
- The visibility order (`narrowerVisibility`, `limitVisibility`, `carryVisibilityOver`, `visibilitiesMovedBy`) compares audiences (`AUDIENCE_ORDER`), and Invite only is last. A test pins the order (`content-visibility.test.ts`).
- Each notice picks its own recipients, and Can view only removes the ones who can't open the item: `recipientsWhoCanView(object, recipients)` and `viewGated` in `NOTIFICATION_POLICY` (`activity.ts`), `PAGE_ACTIVITY` included.
- A cancelled event never shows on Explore (`collectionOf({ type: "EXPLORE" }, viewer, …)`).

**Who an event notice names.** A notice names the person who acted, by their id, never the profile switcher's page (§2). `event-news.ts` works out the voice from the event row, one rule for every event notice (`NEWS` and `PERSON_NEWS` voices, `eventActor`):
- **Changes, cancelling, adding a host, inviting** (`"event"`): the page, when the event is posted as that page and the person may speak for it (`canPostAsPage`). Otherwise the person, so a host who isn't an editor of the page is named as themselves.
- **Updates** (`"author"`): always the author (§5.5).
- **Reminders** (`"none"`): no one.
- The person who acted is never told of their own act. Publishing on a page names the publisher, in the voice they published in (`notifyPageActivity`; R8 already checked they may use it).

### 5.4 Hosts

- **Hosting is its own permission, not a page role.** Admins, editors and members belong to pages. An event has hosts: a Permission row with role HOST, the only role an event takes (DB CHECK `permissions_host_only_on_events`, `MANAGING_ROLE` in `permission.ts`). One check reads it, `isEventHost`, inside `canEditContent`.
- Anyone can host: a page member or not, a follower or not. Adding a host never changes the page, its settings, or its visibility.
- **Hosts are hosts.** There is no main host or co-host: every host has the same power over the event. **Hosts can:**
  - edit the event's words, time, place and capacity (`canEditContent`)
  - post updates (§5.5)
  - invite people and remove invites (`inviteToEvent`, `removeEventInvite`)
  - see attendees' names and emails, and the invite list
  - add and remove any host (`addEventHost`, `removeEventHost`)
  - cancel and delete the event, and delete any update or comment on it (`canModerateContent`)
- Only an update's author edits its words, a host included (§5.5): `canEditContent` skips the host clause for an update (`isEventUpdate`), and `canModerateContent` lets hosts delete it.
- **Hosts can't:** change Post to or Posting as (`canPlaceContent` has no host clause), change the page or its settings, or see more of the page than their own roles allow. A host who is also a page member keeps their member rights. Hosting adds none.
- On an event posted as a page, the page's admins and editors can also do everything hosts can, because they speak for the page (`canPlaceContent`).
- On a member's event on a page, the page's admins and editors see the whole event, attendees and invites included, and can cancel and delete it and its updates and comments (`canModerateContent`, §5.1). They aren't hosts: they can't edit it, invite, or add or remove hosts.

| | Host | Admin/editor of the page it's **posted as** | Admin/editor of the page a **member's** event is on |
|---|---|---|---|
| See it, attendees and invites included | yes | yes | yes |
| Edit, invite, post updates, add or remove hosts | yes | yes | no |
| Cancel, delete, delete updates and comments | yes | yes | yes |
| Edit an update's words | their own | their own | no |
- Every permission check on an event goes through `eventAuthority(event)`, so the host clause can't be left out.
- A personal event's creator is its first host (`createEvent`). A personal event always keeps at least one host (`wouldRemoveLastAdmin`). An event posted as a page may have no hosts, since the page speaks for it.
- A hosted event shows in the host's Hosting tab on `/events` (`getMyEvents`).

### 5.5 Updates: the author is always the author

- **Whoever posts an update is its author and its byline, always.** This holds on a personal event, a member's event, and an event posted as a page. An update never speaks as the page (`parentOf` in `post.ts` gives it `asPageId: null`).
- An update lives where its event lives and copies its visibility (`copyToUpdates` copies only `pageId` and `contentVisibility`, R5). Its audience is matched on its event (`reachOf`), so it reaches exactly the event's audience, whoever wrote it.
- Hosting is enough to post an update: an event update skips the page's posting check (`resolveContentPlacement`), which still applies to replies.
- Only the author edits an update's words. Hosts, and on a page event the page's admins and editors, can delete it.
- Leaving an empty draft discards it only for the person who started it, or an editor of the page it's posted as (`canPlaceContent`). Another host leaving it never does. Any host can still delete it.
- No updates on a draft or a cancelled event (`parentOf`).
- **Nothing rewrites an update's author:** not handing the event on, not a host leaving. When an author deletes their account, their update becomes a tombstone (`deletedAs` USER, author null, words removed; DB CHECK `posts_author_or_tombstone`), the way messages and comments do (invariant 9). It shows as "Deleted user" (`DeletedUpdate`) and hosts can still delete it.

### 5.6 Handing an event on

- A personal event whose owner stops hosting or deletes their account passes to the longest-standing remaining host who may still post where it lives (`eventSuccessor` chooses, `passPersonalEventTo` moves it). Any host qualifies for an event on someone's own profile. For a member's event on a page, only a host the page lets post qualifies (`canPostToPage`).
- **Only the owner changes.** `passPersonalEventTo` writes only the event's owner. The visibility stays: an event on a profile may use any visibility, and R4 already holds a member's event to the page. Updates keep their authors (§5.5). On a handed-on personal event, Followers only now means the new owner's followers.
- **No host qualifies.** Leaving is refused: "No other host can post to {page}. Add one who can, or cancel the event." Deleting the account deletes the event if nobody is coming, and otherwise refuses: "Cancel it or add a host first." (`eventsNeedingCancel`). Cancelling always works, so nothing gets stuck.
- An event posted as a page is never handed on. The page keeps it.

### 5.7 Invites

- Hosts invite profiles and email addresses (`inviteToEvent`). Invitees don't have to belong to the page or have an account.
- **Invites go out only once the event is published.** Inviting on a draft saves the invite and sends nothing. Publishing sends every live invite not yet sent: a bell for a profile, an email with its signed link for an address. Inviting on a published event sends right away. A cancelled event takes no invites. Publishing calls `sendPendingEventInvites`, which stamps `notifiedAt` before sending, so publishing twice never sends one twice.
- **An email invite never tells the host whose account an address belongs to**, the same as page invites (`PageEmailInvite.joinedFromInvite`). The row stays an address row with `claimedUserId` set, a duplicate is matched by address only, and the invite list (`listEventInvites`) never selects the claimed account. The list shows the address, and the account holder also gets the invite privately in the app. Accepted risk: if that person RSVPs or comments, the host sees their profile, because they acted.
- **Removing an invite cancels it** (`cancelledAt`; `LIVE_EVENT_INVITE` is the one "live" condition) rather than deleting it. The person is no longer told about the event, and their signed link stops opening it. Someone who already RSVPed keeps the event (R10). The daily email cap (`EMAIL_INVITE_DAILY_CAP`) counts cancelled invites too. Inviting a cancelled address again restores the invite without sending a second email.

### 5.8 RSVPs and who hears what

- An RSVP, with any answer, keeps the event (R10, §5.2). Who hears its news is still decided by the answer (`AUDIENCE_RSVP_STATUSES`):
  - updates, changes and cancellation: Going, Maybe and Waitlist
  - reminders: Going only
  - Can't make it: can open the event, but isn't told
- Notices go through `notifyEventAttendees`, which picks its audience from `eventAudience` in `NOTIFICATION_POLICY`.
- **A change attendees are told about** is a moved start, a changed place, or a cleared place (`eventNoticeWorthyChange`). Changing or removing the end time never notifies.
- Guest emails are not view-gated: the guest gave that address when they RSVPed.
- RSVP confirmation emails are capped at 5 per address per day (`queueRsvpConfirmation` in `rsvp.ts`), so no one can make the site flood an address. The RSVP itself is never refused for this.
- Attendee names and emails are for hosts and for the admins and editors of the page the event is on (`canModerateContent`, §5.4).

### 5.9 Cancelling and deleting

- Cancelling is final and tells attendees. A cancelled event can't be edited (pinning still works, `updateEvent`), and takes no updates or invites.
- Deleting needs nobody to be coming. If people are, cancel first so they are told (`needsCancelBeforeDelete`). One helper, `eventsNeedingCancel`, applies this when an event is deleted, a page is deleted, or an account is deleted.
