# Visibility & Privacy — The Rules

> The single contract for the visibility model. **All enforcement lives in one file:**
> `src/lib/utils/server/visibility.ts`. This doc is the human-readable spec for that layer —
> read it before touching any route that reads/lists/mutates user, page, event, post, message,
> or image data. When extending privacy features you are *applying* these helpers to a new
> surface, never inventing a new rule in a route handler.

---

## 0. The model — two independent sibling fields

Visibility is **two orthogonal concerns**, one per object:

| Field | On | Values | Governs |
|-------|----|--------|---------|
| `profileVisibility` | User, Page | `PUBLIC` \| `PRIVATE` | the **profile page** — full profile vs identity stub |
| `contentVisibility` | User, Page | `LISTED` \| `UNLISTED` \| `FOLLOWERS_ONLY` | the **default** a new post/event inherits |
| `contentVisibility` | Post, Event | `LISTED` \| `UNLISTED` \| `FOLLOWERS_ONLY` \| `INVITE_ONLY` (events) | the item's own visibility (a tier). Followers only means followers and members. Invite only is events only: the link opens it; listing and notifying are narrower (see below) |

- **`PUBLIC` profile** — full profile, discoverable in search.
- **`PRIVATE` profile** — still discoverable in search, but renders an **identity-only stub**
  (name / handle / avatar) + a request-to-connect affordance. No headline/bio/location/content.
- **`LISTED` content** — appears in the public collections (Explore/feeds) **and** on the profile.
- **`UNLISTED` content** — on the profile only, never in the public collections.
- **`FOLLOWERS_ONLY` content** — followers of a person, or followers and members of a page.
- **`INVITE_ONLY` events** — anyone with the link can open them. They do not show on Explore. They list on a profile only for hosts and people who can post as the page it's posted to. Notifications go to hosts, people who were invited, and people who RSVPed (rule 10). Hosts invite profiles and emails.
- **An RSVP keeps the event.** Whoever RSVPed, with any answer, can still open the event and its updates on any tier — even after the event is narrowed. Its news (updates, time or place changes, cancellation) reaches only Going, Maybe and Waitlist; Can't make it can open it but isn't told. It never lists for them. See rule 10.

Profile Visibility and Content Visibility are separate. Profile Visibility is who can see the profile. Content Visibility is the default for new posts and events there. A post's or event's own visibility is the tier stored on that item.

- A public profile may use Listed, Unlisted, or Followers only. A private profile may only be Followers only. Saving either setting works out the Content Visibility in `contentVisibilityToSave`, so making a profile Private can change its Content Visibility, and that change moves posts (below). Switching back to Public leaves the Content Visibility as it is.
- A new post or event starts at the Content Visibility of where it is posted. An update or reply copies its parent's visibility.
- While it is a draft, its author can choose a visibility. Save and Publish send the visibility the form shows. The server saves that visibility, or refuses with a reason. It does not pick a different one. This is only on a draft, as the form shows it.
- Posting as the profile itself may use any visibility, including one wider than the page's Content Visibility. A member post never reaches more people than the page's Content Visibility.
- Changing Post to or Posting as carries the visibility over: if it matched the old Content Visibility it becomes the new one, then a member post is lowered to what the page allows. That save sends only the move. The form shows the result before the next save.
- Changing a Content Visibility moves every top-level post and event whose visibility equals the old one, drafted or published, to the new one, then applies the member-post limit. Updates and replies copy their parent. An author's Content Visibility does not move a page's posts, and a page's does not move the author's own posts. A Profile Visibility change moves posts only when it changes the Content Visibility.
- Publishing locks the visibility. Publishing also checks the person may still post there, for an update or reply too. An update or reply publishes only after what it updates, so a published one never changes with a draft parent. Opening an event uses the event's visibility, not the page's: the page name leads to the locked profile when the page is private.

Those are the rules, in order:

1. Every post and event has one visibility. It starts at the Content Visibility of where it is posted, it can change while a draft, and it is locked at publish. A draft opens for whoever may edit it, whatever its visibility.
2. Posting as the profile itself may use any visibility. An editor may publish one item to more people than the page's Content Visibility.
3. A member post never reaches more people than the page's Content Visibility. That is who it is posted as, not a role.
4. Changing a Content Visibility changes every top-level post and event whose visibility equals the old value, then rule 3 is applied. A Profile Visibility change moves posts only through the Content Visibility it leads to.
5. An update or reply has its parent's visibility, and is posted to and as the same place. It publishes only after its parent.
6. Opening an event does not open its page.
7. A private profile's Content Visibility is Followers only. A public profile may use all three.
8. Publishing uses the same check as creating: the person may still post there.
9. The request is what the form shows. The server saves that visibility or refuses with a reason. It never saves a different one.
10. An RSVP, with any answer, keeps the event: it opens on any tier, and never lists. Who hears its news is still chosen by answer (`AUDIENCE_RSVP_STATUSES`: Going, Maybe and Waitlist; reminders Going only); rule 10 only stops visibility from dropping them. For members this holds on their personal profile only (`ownUserIds`, like hosting), not while acting as a page. Guests are recognized by the signed RSVP cookie their email link sets (`guestRsvpIds`, set only by `getViewerContext`); that cookie is sent only on `/events/{id}` paths, so a guest sees an event's updates on the event page, not on `/posts/{id}`. Guest emails are not view-gated.

   **Where it lives is not who's speaking.** `pageId` is where it is posted. `asPageId` is the voice. When it is set it equals
   `pageId` (the page is speaking). When it is null the human author is speaking, even if the post
   lives on a page. Speaking as yourself keeps the draft where it is, and only the person who started
the draft may take that voice (`changeContentVoice`). An admin or editor may post to a page or as that page; a member may post to a
page only when it allows member posts, and never as the page. `showOnAuthorProfile` only changes
where an author-voiced, to-page post also appears. It never changes who can see it.

---

## 1. Invariants (never violate these)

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
   profile. Known gap: an in-app link click renders the new page as the cookie's profile but keeps
   the nav, so a stale tab can mix two profiles until its next save, switch, or reload. A new post, event, comment, follow, or notification setting speaks as the tab's `as`
   (`speakingAction`), checked with `actingViewer` — a page this person can't act as is refused,
   never rewritten as the person. A missing `as` writes nothing. Picking a voice — a draft's author,
   "Commenting as" — switches you to that profile through the same `switchProfile` as the nav, so the
   nav changes with it. The browsing profile changes through **one door**: `switchProfileAction`,
   which checks the role through `actingViewer` and writes the `acting_page` cookie. A render in that
   request reads the cookie, so the page draws as the new profile. A draft's new author is part of
   that same request. A refresh that would be Not found — the browsing profile can't see the page —
   goes to Explore instead. A typed visit to that URL still shows Not found. A comment's voice
   picker greys out, with a reason, any profile that can't see the thread (`voicesThatCanView`); the
   nav switcher stays open. Acting as a page, "+ Create" shows only on that page.

   **A draft is visible to a profile that may edit it** (`isContentOwner`): as yourself, your own
   drafts plus page-voiced drafts of pages you edit; acting as a page, only that page's drafts. The
   normal content gate still applies — the profile that speaks a draft can always see it. The
   event attendee list follows the same rule, and so does a page's collection: it lists exactly the
   drafts this profile could open (`draftsOnPageWhere`, through the same `canEditPageVoice`), so an
   editor sees the page's drafts and a member sees their own to-page draft. An event's updates
   copy its placement and visibility the way a post's replies do (`copyToUpdates` in `content-changes.ts`).

2. **Content-authoritative enforcement.** `whereVisibleTo` reads the post's or event's own
   visibility. The profile's privacy governs the profile view and the default new content inherits.
   It does not re-gate already-created content at runtime.

3. **A new post or event takes the Content Visibility of where it is posted.** `createPost` and
   `createEvent` do this. An update or reply copies its parent. A top-level draft may send the
   visibility its form shows; the server saves that tier or refuses. A move carries it over.

4. **A Content Visibility change moves matching posts.** `applyContentSettingChange` runs in the
   profile save's transaction, and only when the stored Content Visibility actually changes.
   A Profile Visibility change moves posts only when that produces a new Content Visibility.
   The profile save, a draft save that writes a tier or a placement or publishes, and a create that
   can be born published all hold `lockContentSetting` and read the setting after it, so no save
   writes a tier checked against a setting that has since changed.
   Firing the follow/join auto-approve is keyed on `profileVisibility` unlocking (→ `PUBLIC`),
   not on content.

5. **Profiles are discoverable; PRIVATE profiles reveal only identity.** `profileListWhere` returns
   `{}` (all profiles searchable). A PRIVATE profile with no viewer edge renders the LOCKED stub —
   identity only. The search path (`search.ts`) and the stub component must both strip
   headline/interests/location for PRIVATE profiles. Anonymous and logged-in non-edge viewers both
   get the stub (no more existence-deny 404 for profiles).

6. **Global collections are LISTED-only.** Explore uses `postsOnExplore` / `eventsOnExplore`.
   Unlisted and followers-only content stays on the profile collection.

5a. **Suggestions are PUBLIC only; search is not.** Search lets a PRIVATE profile be *found*. A
   suggestion *pushes* a profile at strangers (the Find people "5 people" default), and a PRIVATE
   profile never agreed to that — so `profileSuggestionWhere` filters to `PUBLIC`. Don't reuse
   `profileListWhere` to suggest.

5b. **Counts public, lists gated.** On a FULL profile the follower / following / member *counts* are
   public. The **Followers / Following lists** open for anyone who sees the FULL profile
   (`canViewFollowList`; a LOCKED stub shows no lists). A page's **member list** is members only
   (`canViewMemberList`). The list action enforces these server-side; the UI hiding a link is not
   the gate.

7. **Not-viewable content 404s (never 403).** A detail/mutation route for content the viewer can't
   see returns 404, so it can't be told apart from "missing". This includes **mutation** routes
   (PATCH/DELETE): gate viewability first (→ 404), then authorize the edit (→ 403 only for
   viewable-but-not-editable). Use `requireViewableEvent` / `requireViewablePost`.

7a. **A LOCKED profile hides its collection everywhere.** A page's collection is served only by its
   profile page, which renders the LOCKED stub for non-edge viewers. There is no JSON collection
   route; if one is ever added, it must gate on `requireViewableProfile` (404 for non-edge viewers)
   and use the same getters — an API must not serve what the page view hides.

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

10. **Mutations authorize the specific target**, derived from the session — "logged in" is never
    enough. Guard the id, not just the verb (IDOR is the default failure mode).

11. **Changing a page's settings is a manage action, not an edit action.** For a Page, only
    ADMIN (`canManagePage`) may change `profileVisibility`, `contentVisibility`, `membershipPolicy`,
    or `allowMemberPosts`. An EDITOR (`canPostAsPage`) may edit the rest of the profile. Enforced in
    `saveMyProfile` via the caller's `allowManageChange` flag (the `/api/me/page` route derives it
    from `canManagePage`), so one of those fields from a non-admin is rejected (403) before the
    write. A user always controls their own profile's visibility (self is authoritative).

12. **A post is never wider on its author's profile than on its page.** A to-page post inherits the
    page's audience. Showing it on the author's profile (`showOnAuthorProfile`) adds a place it
    appears; `authorProfilePlacementWhere` still requires the viewer to be able to see it on that
    page. Following the author is not enough to see a private page's member post. Placement
    (`pageId` / `asPageId` / `showOnAuthorProfile`) can change only while the post is a DRAFT, and
    a reply copies its parent's placement. The author gets no shortcut either: an author removed
    from a private page loses sight of their posts there, like any non-member. A page admin can
    still delete them.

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
| may this profile edit this draft | `isContentOwner(viewer, content)` — the one-row form of the draft clause. Event hosts are in `hostedEventIds`; `canEditContent` takes `eventId` through `contentAuthority` |
| opening one post / event | `requireViewablePost` / `requireViewableEvent` (missing and hidden are both null) |
| any other post or event query | `whereVisibleTo(viewer, where)` — open. Pass `"notify"` as the fourth argument when deciding who may be told (a `ContentQuestion`: `open` / `list` / `notify`) |
| someone who RSVPed (rule 10) | nothing to call: `whereVisibleTo` adds the private `rsvpedContent` clause for `open` and `notify`, never `list`. A guest's RSVP comes in as `ViewerContext.guestRsvpIds`, which only `getViewerContext` sets from the RSVP cookie |
| a profile's collection | `collectionOf(profile, viewer, where)` — list |
| Explore | `postsOnExplore()` / `eventsOnExplore()` |
| who may be told | `recipientsWhoCanOpen(object, recipients)` — keys from `viewerKey` |
| which voices may comment | `voicesThatCanView(userId, object)` |
| a profile search | `profileListWhere` (returns `{}`) + strip stub fields for a private profile |
| profiles we suggest | `profileSuggestionWhere` (public only) |
| where a draft is posted, for its picker | `postedOnProfileFor(content, viewer)` → `PostedOnProfile` — null when a member post's author no longer has a role |
| a profile's Content Visibility changed | `applyContentSettingChange(profile, from, to, tx)` — only the posts and events on the old visibility |
| deciding or changing a tier from a profile's setting, in a transaction | `lockContentSetting(tx, profile)` — holds the setting still and reads it |

The shape of a viewer is `ViewerContext`. Build one with `personalViewer` or `pageViewer`. Don't assemble the lists by hand.

---

## 3. Checklist for adding or changing a data route

- [ ] Built `viewer` once via `getViewerContext()` (or `viewerFor` for a notification recipient). Never from a bare user id.
- [ ] **Profile detail:** gated with `requireViewableProfile` / `resolveProfileAccess`. The stub is identity-only.
- [ ] **Content detail:** `requireViewablePost` / `requireViewableEvent` (or `getPostVisibleTo` / `getEventVisibleTo`); not-viewable → **404**. A draft opens for a profile `isContentOwner` allows.
- [ ] **Create / comment / follow / notification settings:** built on `speakingAction`. The voice is the handler's `viewer`, checked from the tab's `as` — never the cookie, and never an unchecked client `asPageId`.
- [ ] **Content list:** `whereVisibleTo` or `collectionOf` beside the caller's filter. Explore uses `postsOnExplore` / `eventsOnExplore`.
- [ ] **Create/PATCH content:** a new post or event takes the Content Visibility of where it is posted. A top-level draft may send the visibility its form shows; the server saves that tier or refuses. An update or reply keeps its parent's. A move carries the visibility over.
- [ ] **Embeds** use the attribution-only selectors.
- [ ] **Relationship lists** gate on the parent profile first.
- [ ] **RSVP / attendee data** (name+email) restricted to the event owner/host.
- [ ] **RSVP cookie:** read it for visibility only through `getViewerContext` (rule 10). Never build `guestRsvpIds` by hand.
- [ ] **Messaging:** page access via `getManagedPageIds`/`canPostAsPage`; `asPageId` verified on every method.
- [ ] **Conversations (DM or group):** participant check → 404 otherwise; messages floored at join time;
      a page message's human sender only for that page's managers; page leave is ADMIN-only.
- [ ] **Mutation:** authorization verifies the caller may act on *this* id.
- [ ] A test exists that a wrong-viewer request gets 404 / a stub / an empty list — not the content.

---

## 4. Anti-patterns that have bitten this codebase

- **Creating content without inheriting visibility.** Content defaults to `LISTED`; if a create
  route omits `visibility`, private-parented content is born LISTED and leaks to feeds. Route
  through the `createPost`/`createEvent` utils. (This was the top finding of the 2026-07-03 audit.)
- **Saving a different visibility than the draft form shows.** The server keeps the sent tier or refuses. It does not lower it.
- **`getEventById` / `getUserByHandle` / `getPageById` do NOT gate** — low-level fetchers; the
  caller must gate.
- **Using `getPagesForUser` to authorize page access** — it includes plain MEMBER. Use
  `getManagedPageIds` / `canPostAsPage`.
- **Gating one HTTP method but not its sibling** (GET vs PATCH), or the SSR page but not its JSON API.
- **Rendering a PRIVATE profile's headline/location** in the stub or search results.
- **Returning 403 for forbidden content** — leaks existence; return 404.
