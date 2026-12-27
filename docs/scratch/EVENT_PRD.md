# Events (PRD)

**Release:** [🥩 MEATUP](https://app.notion.com/p/MEATUP-RELEASE-359453d029b0802885b9dd8e914eac3c) · **Status:** Draft, priorities not yet agreed · **Updated:** 2026-12-22

## Summary

Events let people on the Project Library bring others into what they're making. A host makes an event page, shares the link, and anyone can RSVP without an account.

That much works today. But after someone RSVPs, they leave with nothing to refer back to, and the host has no good way to reach them when plans change. This release closes that gap.

## Who it's for

- **Host**, on their own or through a page they help run. Wants to put on an event, know who's coming, and keep them informed if something changes.
- **Guest**, who got the link and may not have an account. Wants to decide whether to go, say so, and have what they need to get there.

## How it goes

**Host:** creates the event → chooses how it runs → publishes and shares the link → sees who's coming → posts updates that reach people → holds the event, or cancels it and people are told.

**Guest:** opens the link → looks it over → RSVPs, or joins the waitlist if it's full → gets an email, and can add it to their calendar → hears about changes and gets a reminder → goes, or changes their answer.

## Features

**P0:** can't ship without it. **P1:** nice to have, first to follow. **P2:** nice to have, later.

| | Feature | Description | Status |
|---|---|---|---|
| **P0** | [Event page](https://app.notion.com/p/Implement-Event-2d6453d029b080729ca7ce5a78a713c4) | Public page with title, start time and timezone, location, and description. Hosts create and edit directly on the page, starting from a draft. | Done |
| **P0** | [Cover image](https://app.notion.com/p/Images-in-Events-2d9453d029b080429b31eb0bccb30f42) | Host-uploaded banner image on the event page. | Done |
| **P0** | [Location map](https://app.notion.com/p/Events-without-recognized-location-should-have-no-Map-or-be-notified-to-find-a-location-it-s-defaul-3b7453d029b0805b909af0fe5d9f7bd0) | Map on the event page when the location is a recognized place. | Done |
| **P0** | [Host as a person or page](https://app.notion.com/p/Members-can-post-TO-page-not-AS-page-3ee453d029b0807fb9ccfab95459b8b7) | Events can be hosted by an individual or by a page the host helps run. | Done |
| **P0** | [Visibility](https://app.notion.com/p/Three-tier-visibility-model-query-enforcement-36d453d029b081f287d2ccddd8003db4) | Listed, unlisted, or private, inherited from the host's settings. | Done |
| **P0** | Shareable link | Copy-link button on published events. | Done |
| **P0** | [RSVP](https://app.notion.com/p/Richer-RSVP-state-model-36d453d029b08191a94fd3c8f71b5706) | Going, maybe, or can't make it, with an optional plus-one. No account required. | Done |
| **P0** | [Member RSVP](https://app.notion.com/p/Authenticated-member-RSVP-Rsvp-userId-38d453d029b081c092c6fb5c85536720) | Logged-in RSVPs are tied to the member's account. | Done |
| **P0** | Attendee list | RSVP counts on the event page; names and emails visible to the event's hosts, and to the admins and editors of the page it's on. | Done |
| **P0** | [RSVP notification](https://app.notion.com/p/Activity-Notifications-dispatcher-in-app-bell-reminders-379453d029b081239c83fdb6ae1a39a4) | Notifies the host of each new RSVP. | Done |
| **P0** | [RSVP email](https://app.notion.com/p/People-who-RSVP-don-t-get-an-email-426453d029b081c08f0ef7bcd02e206a) | Confirmation email with event details, sent to each person who RSVPs. | Not started |
| **P0** | [Add to calendar](https://app.notion.com/p/427453d029b08134b9f8dc178cf3dc63) | Adds the event to a guest's personal calendar. | Not started |
| **P0** | [End time](https://app.notion.com/p/End-time-on-events-3bd453d029b081c7a225fa0a785e8dee) | Optional end time on an event. | Not started |
| **P0** | [Event updates](https://app.notion.com/p/3bd453d029b081cfb7d2cf8266ad0eac) | Host-written updates posted to the event page. | Not started |
| **P0** | [Update notifications](https://app.notion.com/p/427453d029b08150be9cfe6788c93f06) | Sends updates and time or location changes to people who RSVPed: email, plus the bell for members. | Not started |
| **P0** | [Event cancellation](https://app.notion.com/p/Cancel-event-flow-3bd453d029b081909efbc177790a6cb7) | Marks the event page as cancelled and notifies people who RSVPed. | Not started |
| **P0** | [Events home](https://app.notion.com/p/Events-have-no-home-nowhere-to-find-your-events-and-no-events-only-collection-43e453d029b081e1b2b3e7503a9c5405) | The Events menu item goes to `/events`, with My events (Hosting, Invited, Going) and an events-only collection below. | Not started |
| **P1** | [Comments](https://app.notion.com/p/Comments-infrastructure-36d453d029b0813282b2fa8c02662962) | Comment thread on the event page. | Done |
| **P1** | Message the host | Opens a message to the host from the event page. Account required. | Done |
| **P1** | [Event discovery](https://app.notion.com/p/Map-View-336453d029b080089f28c2695a408dd6) | Listed events appear on Explore, in the collection and on the map. | Done |
| **P1** | Tags | Host-added tags on the event. | Done |
| **P1** | [RSVP changes by email](https://app.notion.com/p/427453d029b08164b6dcccb092180970) | Link in the RSVP email for changing a response without an account. | Not started |
| **P1** | [Attendance limit and waitlist](https://app.notion.com/p/Event-attendance-limits-and-waitlist-357453d029b080ef8ad4f8be9f4ad83e) | Optional cap on attendance, with a waitlist once the event is full. | Not started |
| **P1** | [Co-hosts](https://app.notion.com/p/Co-hosts-event-level-3bd453d029b0812ba301cac2be53735f) | Additional people who can manage a specific event, separate from page roles. Hosts are hosts: every host can edit it, invite, see attendees, add or remove hosts, and cancel or delete it. Only an update's author edits that update. | In progress |
| **P1** | [Reminders](https://app.notion.com/p/Event-reminders-24hr-day-of-3bd453d029b081f0ba5bda94006f61b8) | Automatic reminder before the event: email for guests; the bell for members, plus email if email notifications are on. | Not started |
| **P1** | [Visibility per event](https://app.notion.com/p/427453d029b081d78d26c629379ad033) | Hosts choose who can see each event, starting from their profile or page setting. Required for private events. | In progress |
| **P1** | [Private events](https://app.notion.com/p/3ff453d029b080359e84e9d02a60f832) | Invite only: opens for people who are invited or have the link, and doesn't show on Explore or the host's profile. | In progress |
| **P2** | [Address reveal](https://app.notion.com/p/Address-reveal-on-RSVP-3bd453d029b0816fbcf6ee205053fe5a) | Hides the event address until a person RSVPs. | Not started |
| **P2** | [Share to socials](https://app.notion.com/p/427453d029b081b38346db56c842c9a9) | Sharing to social platforms from the event page. | In progress |
| **P2** | [Time filter](https://app.notion.com/p/Filter-events-by-time-window-3bd453d029b0818389c9d269a0aea6cc) | Filters events by date range, such as this weekend. | Not started |

## Key logic

- **RSVP:** a new RSVP from the same email replaces the earlier one.
- **Update notifications:** time and location changes are sent automatically to everyone going, maybe, or on the waitlist. Maybe also gets updates and cancellations.
- **Reminders:** not sent to maybe.
- **Event cancellation:** once people have RSVPed, hosts are offered cancel instead of delete.
- **Waitlist:** an open spot goes to the first person waiting, who is emailed.
- **Add to calendar:** with no end time, the entry is two hours long.
- **Visibility per event:** listed, unlisted, or followers only (today's private, renamed), plus private once private events exist. The picker says who will be able to see the event.
- **Private events:** the event's regular link works as the invitation, with or without an account. Existing profiles and emails can also be invited.

## Out of scope

N/A

## Open questions

- **Address reveal:** how should it work?
