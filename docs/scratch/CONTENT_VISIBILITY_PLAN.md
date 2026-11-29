# Visibility per post and event — technical plan

Ticket: [Visibility can't be chosen for a single post or event](https://app.notion.com/p/427453d029b081d78d26c629379ad033). Required by [Private events](https://app.notion.com/p/3ff453d029b080359e84e9d02a60f832).
Status: draft 7 (2026-11-29). Written from code and docs, with assumptions tested on a copy of the local database. Not run in the app.

## Context

Every post and event copies its profile's or page's content setting. A host can't make one event narrower or wider, and today's "Private" really means followers. We want a person to choose for each post or event, and the rules to be hard to get wrong before Private events builds on them.

**Words:** a *member post* is a post or event on a page in a person's own voice, whatever their role. A *guest* is someone invited to or attending an event. *Home* is the user or page profile something lives on.

## Two settings and a tier

Three separate things. Users and pages have the same two settings, and both are changed only by the person themselves or a page's admins.

| | **Profile setting** | **Content setting** | **Tier** |
|---|---|---|---|
| Field | `profileVisibility` on User and Page | `contentVisibility` on User and Page | `contentVisibility` on Post and Event |
| Values | Public, Private | Listed, Unlisted, Followers only | Listed, Unlisted, Followers only (and invite only, next ticket) |
| Decides | Who sees the profile: full, or the private stub | Where a new post or event starts | Who can open this one, who it's shown to and told about, and whether it's on Explore |
| Also | Whether a follow is instant or needs approval. Whether the profile can be suggested. Whether the collection on the profile can be reached at all | | |
| Changing it | Moves no posts or events | Moves what exactly matches (rule 4) | Only while drafting |

**Every place they meet:**

| Case | What happens |
|---|---|
| Profile Private | The content setting is always Followers only. The form switches it, and the server refuses anything else. **This is how going private takes Listed and Unlisted posts with it.** Followers are approved by hand, so it's a real lock |
| Profile Public, content Followers only | Anyone can follow instantly, as today |
| Profile goes back to Public | The content setting stays, as today. Posts stay Followers only until someone changes the content setting too. Pending follow requests are approved, so those people can see Followers only posts |
| Profile Private, one Listed or Unlisted post or event | Allowed when it's set on purpose. The setting is fixed, a single item isn't. It opens for anyone, Listed puts it on Explore, and its name leads to the stub (rule 6) |
| Both settings change in one save | The server checks the pair on the merged result, then moves posts for the content setting only |
| Member post also shown on its author's profile | Shown there only to people who could see it on the page: the page's profile setting and the post's tier both apply (`authorProfilePlacementWhere`, as today) |

## Rules

1. **Every post and event has one tier.** It starts as its home's content setting. A person can change anything about a draft until it's published. The tier locks at publish, like where it lives and who's speaking. A draft ignores its tier: only whoever may edit it can open it.
2. **User and page profiles work the same way.** A profile speaking for itself can choose any tier, wider or narrower than its content setting. For a page, that's anyone who can post as it: admins and editors.
3. **A member post can be narrower than its page's content setting, never wider.** An admin who wants a public event on a page set to Followers only posts it as the page. This goes by voice, not role, so a role change never means recalculating posts.
4. **Changing a content setting moves what exactly matches it.** Everything on the old tier moves to the new one. Everything else stays. With a content setting of Followers only, a few Listed posts, and an invite only event, only the Followers only ones move.
5. **An update or reply is exactly as visible as the post or event it belongs to.**
6. **Opening an event never opens its page.** Someone with the link to an event on a page whose profile setting is Private sees the event. The page's name leads to the private stub, and only name, handle, and photo come with the event (rule 8 in `VISIBILITY_RULES.md`). It already works this way. It becomes a named rule with a test.

**Accepted:** one value can't tell "set by hand" from "on the content setting". Something set by hand to the same tier moves with the rest. The likeliest case: one post set to Followers only on a Listed profile. The content setting goes to Followers only, then back to Listed, and that post comes back Listed too. Storing the choice separately would prevent it and was cut as too much for now. Settings says what will move.

## How a tier is worked out

Rules 1 to 4 are two steps, always in this order: **move, then limit.** Nothing else in the code decides a tier.

```
tier = limit( move(tier) )

move   if the tier equals the old content setting, take the new one. Otherwise keep it
limit  nobody posts wider than they're allowed to. Too wide comes down to the limit
```

Who is limited is a table, not a condition. All of it lives in `src/lib/const/content-visibility.ts`, pure and client-safe.

| `PostingAs` | Means | Widest tier |
|---|---|---|
| `PROFILE` | A profile speaking for itself: your own profile, or as the page | Anything |
| `MEMBER` | Your own voice on a page | The page's content setting |

- `postingAs(item)` is the only place that reads `pageId` and `asPageId` to tell the two apart.
- `widestTier(postingAs, contentSetting)` reads the table.
- `nextTier({ tier, postingAs, from, to })` is move then limit. `withinLimit` is the limit alone.

| Moment | Call |
|---|---|
| Content setting changes | `nextTier`, old setting to new, for each kind of poster and each tier. The bulk updates are built from its answers, so SQL never restates the rule |
| Draft changes home or voice | `nextTier`, old home's setting to new home's |
| Draft is saved with a new tier | `withinLimit` |
| Picker greys out a tier | `widestTier` |

So a member post coming down with its page isn't an exception. It's the limit, which runs every time and does nothing for `PROFILE`.

**Toward configurable permissions** (not built here): three kinds of question stay apart. *Who may act* is a role question, in `permission.ts`. *How wide they may post* is this table. *Who may see it* is `visibility.ts`. A page that later lets members post wider, or adds a third kind of poster, changes a row here. A page that changes which roles can post as it changes `canPostAsPage`. Neither touches the other or the gates.

## Tiers

| Tier | **Open**: who can open the link | **Audience**: who it's shown to and told about | **Explore** |
|---|---|---|---|
| `LISTED` | anyone | anyone | yes |
| `UNLISTED` | anyone | anyone | no |
| `FOLLOWERS_ONLY` | followers and members | followers and members | no |
| `INVITE_ONLY` *(next ticket)* | anyone with the link | hosts | no |

- Detail pages, comments, RSVP, and the comment voice picker ask **Open**. Profile and page collections and notifications ask **Audience**.
- "Wider" and "narrower" follow the order of the table, top to bottom, as its own column. Audience can't give the order, since Listed and Unlisted are both "anyone".
- The profile setting is separate: Private hides the whole collection behind the stub, whatever the tiers are.
- The table is code: `src/lib/const/content-visibility.ts`, client-safe like `roles.ts`, typed `satisfies Record<ContentVisibility, …>`. A new tier won't compile until every column is answered.

## Notifications

A notification is checked at three moments. Today the first asks "could they open it?", which is the wrong question once a link opens for anyone.

| Moment | Where | Today | This plan |
|---|---|---|---|
| Who gets one | `resolveRecipients` (`activity.ts`) → `filterUsersWhoCanView`, for tags and page activity | Asks Open | Asks **Audience** |
| What the bell shows | `hydrateNotificationRows` (`notification.ts`) | Own query, checks the tier only. Withholds title and page name | Same gate as the detail page, so updates follow their root and drafts stay hidden |
| What the email says | The flush uses the same function, as the recipient's profile, at send time | Same | Same code, so it gets the same gate |

| Type | Who's told | Check |
|---|---|---|
| Comment, RSVP | Whoever is speaking: the author, or the page's admins and editors | None needed. It's theirs |
| Tag in a comment | The tagged person or page | Audience |
| Page activity | The page's members | Audience |
| Follows, requests, invites, roles | | Not about a post or event |

- `filterUsersWhoCanView` is shared with the comment voice picker, which must keep asking Open. So it takes the question as a parameter.
- Nothing is sent when a tier changes because a content setting changed. Someone already told keeps the row. If they can't open it anymore, it has no title and leads to Not found, as today.
- A new notification type already can't compile without an entry in `NOTIFICATION_POLICY`. `viewGated` becomes `audienceGated`.

## Permissions

Each question has one named helper in `permission.ts`, and nothing compares roles. That's what lets a page configure them later. No settings are built now.

| Question | Helper | Today |
|---|---|---|
| Edit it, choose its tier | `canEditContent` | The author, or admins and editors when the page speaks |
| Post as the page, and so choose wider than its content setting | `canPostAsPage` | Admins, editors |
| Post to a page | `canPostToPage` | Admins, editors, members where allowed |
| Change the profile or content setting | `canManagePage` | Admins |
| Delete or pin anything on the page | `canModerateContent`, `canPinContent` | Admins, editors |
| See everything published on the page | Any role | Admins, editors, members |

Admins see everything published. A member's unpublished draft stays theirs, as today.

One gap for later: delete and pin borrow "may speak as the page". Private events needs the same question ("may manage what members put here"), so that ticket gives it its own helper, `canModeratePage`, with the same answer today. Making it configurable is then one function.

## Code changes

**Merged, because the copies are the same rule:**

| What | Today | After |
|---|---|---|
| Follower or member of a home | `canViewByOwnerEdge`, `maySeePrivateOf`, part of `canViewProfile` | `hasEdge(viewer, home)`. The profile gate and the content gate both call it and stay separate |
| Collection filter | Scope, drafts, and tier assembled in 4 fetchers. Two take drafts from the viewer, two from the caller (`includeDrafts`). Spread together, so a second `OR` would erase the first | `collectionWhere(home, viewer)`, combined with `AND`, viewer required. 4 fetchers become 2 |
| Content gate without the draft check | `canViewPost`, `canViewEvent` | Folded into `isPostViewable`, `isEventViewable` |
| Updates of an event, of a post | 2 near-identical fetchers | 1. Returns nothing when the parent isn't viewable |
| A Private profile's content setting is Followers only | Server function (Private + Listed only, today), retyped in `VisibilityField` | 1 function beside the tier table |
| List of tiers | Twice in `validations.ts` | The table |
| Anonymous viewer | 2 | 1 |

**Kept separate, because each has its own job:** profile access and content access, posts and events, create and update, "does this viewer have an edge" and its list-query form (`authorProfilePlacementWhere`), search and suggestions, the two updates routes.

**Deleted, no callers:** `canViewUser`, `canViewPage`, `requireViewableProfile`, and the `userId` / `pageId` / `eventId` / `toplevel` / own-drafts branches of `GET /api/posts` and `/api/events`.

**Made safe:**
- Gates and lists name the tiers they allow. Never "not Private", never `{}`. Includes `authorProfilePlacementWhere`.
- A draft opens for whoever may edit it, and its tier isn't asked. Today both are asked, so a removed member's Followers only draft opens for nobody, not even them.
- `isPostViewable` resolves a child to its root (reply → update → event) and applies the root's gate. Nothing in the app can create an update today, so this is for the Event updates ticket, which should also refuse an update on a draft.
- `postListWhere` returns roots only.

**Bugs in the same lines:**
1. `placement?.pageId ?? existing.pageId` in `post.ts` and `event.ts` uses the old page when a draft moves to your profile. Affects pin limits and page notifications.
2. **Publishing doesn't recheck that a person may still post there.** A removed member published an old draft to the page and three members were notified. It also works after a page turns member posts off. Publishing will run the same check creating does (`resolveContentPlacement`). Every save should check permission at that moment. Reading the other saves, posts, events, comments, pins, deletes, and settings do.
3. The settings form: on a Public, Listed profile, clicking Private then Public then Save sends only the narrower content setting. Choosing Private switches the content setting in the form, and choosing Public doesn't switch it back. It will restore the saved value.

**Left alone:** splitting `visibility.ts` (50 files import it). It stays the one file for enforcement.

**Tests that pin what each merge is for.** Written first, against today's code, and unchanged afterward.

| Merged | Has to stay true |
|---|---|
| `hasEdge` | Your own profile, a follower, and any role on a page count. Signed out, a stranger, and acting as another page don't. An author removed from a page loses sight of their posts there |
| `collectionWhere` | Your drafts show only to you as yourself. A page's drafts show to its admins and editors. An editor doesn't see a member's draft. Followers only shows to followers and members. A member post on its author's profile is never wider than on its page |
| `isPostViewable`, `isEventViewable` | A draft opens only for a profile that may edit it. The bell withholds a title the person can't open |
| One updates fetcher | Posts and events both. Newest first. Draft updates for the owner only. Nothing when the parent isn't viewable |
| A Private profile is Followers only | Settings and new page both refuse anything else, including a save with only one of the two fields. The form offers only Followers only |
| One tier list | An unknown tier is refused for a profile and a page |
| One anonymous viewer | Search and suggestions work signed out |
| Deleted API filters | `GET /api/posts` and `/api/events` return only published, Listed, top-level items, whatever is in the URL |

Covered in part today by `event-updates`, `post-updates`, `author-profile-placement`, `profile-content-guard`, and `visibility` unit tests. The gaps are `hasEdge` across every kind of viewer and the user side of `collectionWhere`.

**So it doesn't happen again.** The guidelines already say to look for an existing helper, and `/prolib-review` already looks for second copies. Both depend on someone noticing. Two reasons it was missed: `maySeePrivateOf` and `canViewByOwnerEdge` are private to the file, and 10 of the helpers `visibility.ts` exports aren't in the rules doc.
- **The lint rule.** Comparing `contentVisibility` to a literal outside `visibility.ts` and the tier table fails, and the message names the helper to use. It also has to catch a value pulled into a variable first. The UI files' existing `no-restricted-syntax` block replaces any other, so the rule is added there too.
- **A test that keeps the list true.** The helper table in `VISIBILITY_RULES.md` §2 ("You are… / Use") has to list every function `visibility.ts` exports. Add one without listing it and the test fails. It's the table agents are already told to read first.
- **A question at review.** `/prolib-review` asks of every new helper: what's the closest existing one, and why wasn't it enough?

## Phases

### Phase 1 — Same behavior, safer code (normal deploy, no migration)
1. A matrix test against today's code: tier × viewer (anonymous, stranger, follower, member, author, editor, acting as this page, acting as another) × home × surface (detail, collection, author's profile, Explore, updates, notification). It must pass unchanged after each step, except the bugs above and drafts ignoring their tier. It needs a real database, because unit tests mock Prisma and can't check a filter. Tried: 11 tests in under a second. CI's unit job has no database, so it runs in the e2e job.
2. Merges and deletions.
3. Tier table, safe gates, Audience for notifications.

### Phase 2 — Rename (paused cutover, small diff)
- `ContentVisibility.PRIVATE` → `FOLLOWERS_ONLY`. Renaming the value updates every existing user, page, post, and event at once. Check: the count of `PRIVATE` in each table before equals the count of `FOLLOWERS_ONLY` after. `PRIVATE` is never reused in this enum. `ProfileVisibility.PRIVATE` doesn't change.
- **Write the migration by hand:** `ALTER TYPE "ContentVisibility" RENAME VALUE 'PRIVATE' TO 'FOLLOWERS_ONLY'`. Prisma's generated one drops and recreates the list, and fails on real rows. Tested on a copy: about 1ms, matching counts, no drift, rolls back cleanly.
- "Destructive cutovers" in `docs/DEPLOYMENT.md`, with maintenance mode. During the cutover only, today's code fails on anything that reads a Followers only row, accounts included. The pause doesn't cover `/api`, which is fine for the few minutes it takes. Rollback: rename back, redeploy.

### Phase 3 — Choose while drafting (normal deploy, no migration)
- `updatePost` / `updateEvent` accept `contentVisibility` on a **draft**, checked against the table, needing `canEditContent`. Refused on updates and replies. On anything published, only an actual change is refused, compared after the limit, so pressing Publish again after a lost reply works. Creates don't take it (omit it from `EventCreateData`), so Poster Catcher keeps its page's content setting.
- One save helper: read the home's content setting, work out the tier, write. No lock. A post saved in the same few milliseconds as a setting change can keep the old tier, as today. Accepted as too small to build for.
- Works out the tier again when the tier, the home, **or the voice** changes. Today it's only the home. Example: a draft on a page with a Followers only content setting is set to Listed while posting as the page. Switching "Posting as" to yourself makes it a member post, so it comes down to Followers only, though the page didn't change.
- A tier that's too wide comes down instead of being rejected, so a stale tab can't break a publish.
- A content setting change (`syncDescendantVisibility`) reads the old value in the save's own transaction, applies `nextTier`, then syncs updates and replies. If the content setting didn't change, nothing moves. A profile setting change never runs it.
- The home's content setting goes to editors only, as its own prop. Not on the public selectors.
- Before release, with Laurel's approval: a read-only count on prod of items that don't match their content setting today. They'd count as set by hand from now on. It's zero locally. Also count Private profiles whose content setting isn't Followers only.
**The picker** (`ContentVisibilityPicker`, "Who can see this") sits under "Posting as" and "Post to" on drafts, built on `DropdownShell` and `VisibilitySelector`. It saves in the inline edit session, so Publish commits the text and the tier in one request.
- The tiers in two groups, with the content setting marked "default". The groups match the table's Audience column: shown to anyone, or not. Settings uses the same groups.
  - **Public:** Listed, Unlisted
  - **Private:** Followers only (and Invite only, next ticket)
- On a member post, wider tiers are greyed: "{page} is Followers only." If the voice changes while a pick is unsaved, the picker shows the limited tier right away.
- Copy stays high level: one line per tier. More detail can go in info popups later.

| Tier | Your profile | A page |
|---|---|---|
| Listed | Anyone. Shows on Explore and your profile. | Anyone. Shows on Explore and {page}. |
| Unlisted | Anyone with the link. Shows on your profile, not on Explore. | Anyone with the link. Shows on {page}, not on Explore. |
| Followers only | Only people who follow you. | Only {page}'s followers and members. |

**Labels:** everyone who can see a Followers only item sees "Followers only" on its card and page, so commenters know. Whoever can edit sees the tier beside "Live" on the page, and "Unlisted" on cards in their own collection.

**Settings copy**, shown under the setting that's about to change:

- Content setting: "Posts and events that are {old} will become {new}."
- Profile setting to Private, when it changes the content setting too: "Your {old} posts and events will become Followers only."

### Phase 4 — Docs
`docs/VISIBILITY_RULES.md` (with the full helper table), the `/prolib-review` question, schema comments, `tests/TESTING.md`, release notes, the ticket. Remove mentions of unbuilt features from the rules doc and `profile-update.ts`. File the follow-up: change a published post's or event's tier.

## Private events: designed now, built next

Invite only opens for anyone with the link, so **the link is the secret** and everything else is about who it's shown to.

**In a group:** the page's content setting limits what the *page* shows, and it shows an invite only event to nobody. The member hands out the link, the same as from their own profile. So a member can always choose it (it's never wider than the limit), neither page setting changes it, and it means the same thing everywhere. The picker says: "Anyone you give the link to can open it, including people outside {page}. Its admins and editors can see it too."

| Case | Rule |
|---|---|
| Hosts | Whoever can edit it, plus anyone who may moderate the page it's on (`canModeratePage`) |
| Where hosts find it | Wherever they'd find their other posts, shown only to hosts, like drafts |
| Page's profile setting is Private | Guests see the event, then the private stub (rule 6) |
| Publishing on a page | Members aren't told. Admins and editors are |
| Tagging someone | Told only if they're a host or a guest, so a tag can't hand out the link |
| Attendee list | Organizer only, as today. Not the page's admins |
| Draft | Opens for its owner only. The draft check comes first |
| Member leaves or is removed | Nothing special. It leaves their lists like any other member post, unless they also posted it to their profile. Their saved link and RSVP notifications still open it. Admins can delete it |
| Either setting changes | No change. Invite only is never a content setting, so it never matches one |
| Page editor loses their role | Can't edit or find it. Their link still opens |
| Revoking a link | Not possible, as with Partiful |
| Top-level posts, and content settings | Never. CHECKs. An event's updates carry its tier as a copy |

Also in that ticket: `noindex`, harder to guess event ids (cuid2) and photo names (`crypto.randomUUID()`).

## The ticket's open items

| Item | Recommendation |
|---|---|
| Tier when the voice changes mid-draft | Move, then limit: if it matched the old home's content setting, it takes the new home's. Then, as a member post, it comes down if it's too wide. The picker shows it |
| Changing a tier after publishing, and people who have the link | Follow-up ticket |
| Page members and a private event there | Not shown or told unless invited. Admins and editors are |
| Event photos | Not gated. They appear only on pages people can already open |

## Decisions

Settled with Laurel, 2026-11-29:
- One tier per item. A content setting change moves exact matches. Users and pages alike. Locked at publish. `FOLLOWERS_ONLY`.
- Member posts come down when their page's content setting narrows.
- Posting as the page can go wider than its content setting, the same as a user profile. That includes editors.
- Widening a page's content setting widens member posts that match it, as today.
- Tiers are grouped Public and Private in the UI. Copy stays high level.

- A Private profile's content setting is always Followers only. One item can still be wider on purpose.
- Invite only is for events, never a content setting.
- A member post can come back wider after its page's content setting narrows and widens. People have full control on their own profiles, not as a member of a page.
- A draft ignores its tier. Publishing rechecks permission. No lock. Maintenance mode for the rename.

- A member can't post Listed on a page whose content setting is Unlisted (rule 3). It would put the page's name on Explore.

Nothing is open.

Later, out of scope: cleaning up old drafts, including ones nobody can act on. Whether someone removed from a page can still edit what they published there (they can today, on a page they can still see).

## Verification

- The Phase 1 matrix and the merge tests, before and after.
- `nextTier` truth table: every tier × both kinds of poster × every pair of content settings. The bulk update gives the same answer for the same rows.
- Content setting change, on a user and on a page: Listed to Followers only with Listed, Unlisted, and Followers only posts. The Listed ones move, the other two don't. Followers only to Unlisted with a Listed event: the event stays Listed. A page's Unlisted member post comes down at Followers only. Saving without changing it moves nothing.
- Profile setting change: Public to Private moves Listed posts (content Listed) or Unlisted posts (content Unlisted) to Followers only, through the content setting. Private to Public moves nothing. Private with anything else is refused, including when only one field is saved. Private, then Public, then Save sends nothing.
- Publish refused for a removed member and after member posts are turned off, and the draft can still be moved to their own profile. Publish pressed twice works. A removed member can open their own draft, at any tier.
- A draft moved between homes: one on the old content setting takes the new one, one set by hand keeps its tier.
- Notifications: each type × tier, as the recipient's profile. A tag on a Followers only post doesn't reach a stranger. The voice picker still asks Open.
- Tier refused: published item, update or reply, admin on someone's member post, bad value.
- E2E as alice and sam: sam publishes one post Followers only on a Listed profile. Signed out gets Not found, it's not on Explore, a follower opens it, sam's other posts don't change. Portland Makers Guild hosts one Listed event while its content setting is Followers only. A member post narrows with its page. Switching voice on the same page brings a too-wide tier down. An Unlisted event on Secret Workshop opens signed out, and its page is still the stub.
- The rename on a copy of the local database, with matching counts before and after.
- `/prolib-review` on each phase. `npm run validate` stays with CI.

## Review notes

**Draft 7:** assumptions tested on a copy of the local database (2026-11-29). Held: the rename, move then limit (72 combinations, bulk and one at a time agree), the follower check merge (30 cases), every card shown opens (139 checks), a Listed post on a Private profile opens while the profile stays a stub. Fixed: tier order, handwritten migration, lint rule, where the tests run. Cut the lock.

**Draft 6:** profile setting, content setting, and tier defined separately, with every place they meet. Draft 5 said a post comes back when a profile "goes private and comes back". It comes back only if the content setting is changed back too. The member limit is a table and one function instead of an exception.

**Draft 5:** one tier per item and exact match. Cut the second column and its migration, CHECK, backfill, checker script, and seed changes, and the "Same as your profile" option.

**Draft 4:** restored the lint rule, card labels, and conditional Settings copy. Cut the special case for a member finding a private event after leaving a page. Added merge tests and the discoverability checks.

**Draft 3 fixed:** the notification check was shared with the comment voice picker and would have changed it. Unlisted's audience would have changed who can be tagged today. Guests were in invite only's audience, which would have listed the event on the host's profile for them. A voice change on the same page wasn't rechecked. Picker copy said "your profile" for pages.

**Moved to Private events:** `noindex`, harder to guess event ids and photo names.

**Easy to add later, without rework:** a new tier is one table row. Tiers after publishing means lifting the draft check and adding warnings. Letting member posts go wider is one row in the limit table. Remembering what was set by hand is one nullable column. Permissions stay one helper per question.
