# Events home (`/events`): technical plan

Ticket: [Events have no home](https://app.notion.com/p/43e453d029b081e1b2b3e7503a9c5405) (P0, MEATUP). Mock: `/dev/mock/events` (throwaway, delete in step 7).

**Goal.** The Events menu item opens `/events`. At the top, **My events** shows Hosting, Invited and Going for the profile you're on, as the regular collection grid inside the Connections-style tabbed panel. Below that, **Find events** is the Explore collection fixed to events (grid, list, map, search, topics).

## Already done (this session)

These shipped ahead of the plan and only need tests (see Tests):

- **TabbedPanel on phones.** Tabs no longer overlap. The strip scrolls sideways and keeps the selected tab in view without moving the page. `fitContent` drops the `min-h-96` panel height.
- **`ProfileSectionHeader`.** "(avatar) Alice Example **Messages**" on Messages and Connections. Connections hides its rail on phones (`collapseLeftOnMobile`), as Messages already did.

## Depends on

The invite / co-host / waitlist work in progress in this checkout: `EventInvite`, `RsvpStatus.WAITLIST`, `Event.cancelledAt`, the `INVITE_ONLY` tier, and the `event_hosts` migration, which backfills host permission rows for existing personal events. Build after those migrations are applied locally. Right now the dev server's Prisma client is behind that schema, so every event query 500s. This ticket adds no migration.

## Settled

- **Who "you" are** follows `docs/VISIBILITY_RULES.md` 1a: the profile you're on.
  - **Hosting.** As yourself: events where you hold the event host role (`viewer.hostedEventIds`, which covers your personal events and the ones you co-host). Acting as a page: events spoken as that page (`asPageId`). Page events you edit show when you switch to that page, matching how drafts and "+ Create" already behave.
  - **Going.** Your RSVPs with Going, Maybe or Waitlist (`ATTENDEE_STATUSES`). Can't make it is left out.
  - **Invited.** `EventInvite` rows for your account that you haven't answered yet, meaning you have no RSVP of any status. An email-only invite has no account to match, so it doesn't appear. That's the invite work's choice to make, not this ticket's.
  - Acting as a page, Going and Invited are hidden, because pages don't RSVP or get invited. Only Hosting shows.
- **Upcoming only.** An event drops off once it has ended (`hasEnded`: its end time, or start + 2h). Drafts are exempt, so a host can still find a draft whose date has passed. Cancelled events stay, since the card already shows a Cancelled chip and a guest needs to see it.
- **Every list goes through `whereVisibleTo`,** so a Going RSVP to an event you can no longer see stays hidden. Hosting does **not** use `collectionOf`, because that drops Invite only events, which a host must see.
- **Grid, not rows.** The tabs render the existing `FilteredCollection` grid. No new row component (the List view's styling is a separate problem).
- **Reads on the server page,** so an RSVP or publish elsewhere refreshes My events the normal way.

## Steps

1. **Server: `getMyEvents(viewer)` in `src/lib/utils/server/event.ts`.** It returns `{ hosting, invited, going }` as `EventItem[]`, soonest first.
   - Hosting filter: `viewer.actingPageId ? { asPageId } : { id: { in: viewer.hostedEventIds } }`.
   - Going and Invited key on `viewer.ownUserIds`, which is empty while acting as a page, so they come back empty with no branch. Invited is `invites: { some: { userId } }` with `rsvps: { none: { userId } }`.
   - Going also selects the viewer's RSVP status, so the card can say Maybe or Waitlist.
   - Hydration: `getEvents` and `GET /api/events` each repeat the "rows → images batch → `toCollectionMeta`" mapping. Pull it into one private helper in `event.ts` and use it from all three (two copies become one, plus the new caller).
2. **Upcoming filter: `notEndedWhere(now)` beside `hasEnded` in `src/lib/utils/event-time.ts`.** It's a plain Prisma-shaped object that mirrors `hasEnded`, with one unit test pinning that the two agree.
3. **RSVP chip on the card.** Add an optional `viewerRsvp?: RsvpStatus` to `EventItem`, set only by `getMyEvents`. `CollectionCard` shows a Maybe or Waitlist chip beside Draft and Cancelled, in the same style.
4. **Browse: extract `ExploreCollection` from `src/app/explore/page.tsx`.** It takes props `{ title, type?: "event" }`. Explore renders it with its banner and notice. `/events` renders it with `type="event"`. When the type is fixed:
   - It fetches only events.
   - It hides the All/Events/Posts buttons and the sort dropdown via a `FilterBoard` prop. The dropdown does nothing for events, which always sort upcoming first.
   - It skips the effect that follows `?type=` in the URL.

   `useFilterParams` already writes to the current path, so `/events?view=map` works as is. `SearchBar` gets an optional `placeholder` ("Search events...").
5. **`MyEvents` client component in `src/lib/components/event/`.** It renders from props.
   - **None in any tab:** the empty card ("Find or create an event!") with `CollectionCreateButton`.
   - **Otherwise:** `TabbedPanel` with `fitContent` and `collapseLeftOnMobile`, opening on the first tab with events. Each tab shows the `FilteredCollection` grid, or one line of empty-tab copy.
   - **Rail identity:** the profile tag in the rail is now the same block in Messages, Connections and here. Extract it once (`RailProfileTag`, including the Me / role badge) and use it in all three.
6. **Page `src/app/events/page.tsx` (server) and nav.**
   - **Page:** `getViewerContext()`, then `getMyEvents` when signed in, then `HeadingTitle` "Events", `MyEvents`, and `ExploreCollection`.
   - **Create button:** the header shows it only when the server found at least one event, because the empty card has its own. That's one boolean from the server, not a client check. `CollectionCreateButton`'s `target` becomes optional, and `NewItemModal` already treats no target as the profile you're on.
   - **Signed out:** one line, "Log in to see events you're hosting, invited to, or going to," linking to `LOGIN_WITH_CALLBACK(EVENTS)`. No Create button.
   - **Nav:** in `HamburgerMenu`, Events goes to `EVENTS` with a new caption. Delete `EXPLORE_EVENTS`, its only use. Update the comment in Explore that names it.
7. **Delete the mock** at `src/app/dev/mock/events/`.

## Tests

Kept light: each one pins a rule that would break silently.

- **DB (`tests/db/my-events.test.ts`, on the existing fixtures):**
  - A personal draft and an Invite only event both show in Hosting.
  - A co-host sees the event too.
  - Acting as a page shows that page's events, and Going and Invited are empty.
  - Going includes Maybe and Waitlist but not Can't make it.
  - Invited drops an event once you RSVP.
  - An ended event is gone and an ended draft stays.
  - A Going RSVP to a Followers only event you no longer follow is hidden.
- **Unit:** `notEndedWhere` agrees with `hasEnded` at the boundaries (with an end time, and without one at start + 2h).
- **Unit, TabbedPanel (already built):** selecting a tab past the strip's edge scrolls the strip, not the window, and `fitContent` drops the minimum height.
- **Unit, ProfileSectionHeader (already built):** it names the given profile, falls back to the profile you're on, and shows just the title when signed out.
- **E2E (one test in an existing spec):** the menu's Events item lands on `/events` showing My events and Find events.

## Acceptance criteria (for the ticket)

- The Events menu item opens `/events`.
- As alice, an event she hosts (including a draft) is under Hosting, an event she RSVP'd Maybe is under Going with a Maybe chip, and an invite she hasn't answered is under Invited.
- With none of those, My events shows "Find or create an event!" with one Create button, and the header has none.
- Acting as a page, only Hosting shows, with that page's events.
- Find events shows only events, without the All/Events/Posts buttons. Grid, List and Map work, and search works.
- Signed out, `/events` shows the login line and the event list.
- On a phone, all three tabs are readable, and tapping one scrolls it into view.

## Tradeoffs weighed

- **Reuse Explore rather than `ProfileCollectionSection` for browse.** The profile section filters an in-memory list and carries pin logic. Explore already does server search, debouncing and URL sync, which `/events` needs.
- **Three queries instead of one union.** Each tab has a different filter, and three small `whereVisibleTo` queries are easier to read and test than one OR with tagging. They're bounded by "upcoming" and share one image batch.
- **The `viewerRsvp` field on `EventItem` instead of a per-item label map through `FilteredCollection`.** One optional field and one chip beats threading a map through the grid, and Going without labels would show Maybe as Going.
- **Hiding Going and Invited for pages instead of showing "(0)".** It's simpler, and true to the data.
- **Cut:** a separate "past" view (that's the P2 time filter), a direct "New event" shortcut (the ticket asks to reuse the profile Create button), and any change to the List view's styling.
