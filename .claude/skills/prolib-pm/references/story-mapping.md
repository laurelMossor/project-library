# Story mapping

How the Mapping track runs: a guided conversation that turns Laurel's ideas into a shared
picture of what people do, what has to ship, and what can wait. Adapted from Jeff Patton's
user story mapping. It should **reduce Laurel's work, not create it.**

## How the conversation goes

**Draft first, then get corrected.** Suggest a rough draft for each topic so Laurel never
fills in a blank page. Draw on the release ticket first (if there is one), then related
tickets, then the code.

**A draft is only a suggestion.** Nothing counts as Laurel's until Laurel agrees to it. If
the tickets don't cover something, say so, and label anything you add as your own idea.

**One topic per message, with one question.** Put the topic as the header, then a short
draft, then the question. Save anything that belongs to another topic for that topic.

**Present, recommend, wait** means: present the topic, recommend a draft answer, wait.
Laurel decides when a topic is finished and what comes next. Recommending doesn't mean
pushing to the next step, treating things as settled, or steering toward tickets. If the
session needs a closing prompt or buttons, they ask about the current topic only.

**Plain language, short messages.** Talk about people and what they do. Avoid method jargon
("backbone", "cards", "slices", "walking skeleton"). If a line in an old doc matters, ask
whether it still holds instead of quoting it as Laurel's position.

## Where the work lives

**The release ticket on the Notion board, then a PRD.** Drafts and discussion stay in chat.
The final output is one short PRD ([prd-template.md](prd-template.md)), written when Laurel
asks for it; create no other files. If a PRD for the feature already exists, ask before
replacing it. Reworking the release ticket can be part of the conversation. If there isn't
one, ask where this should live.

**Don't write to Notion until the conversation is done.** That includes filing, editing, and
splitting tickets, and the release ticket itself. When Laurel mentions a ticket change along
the way, add it to a running **Ticket changes** list in chat, and write it all at the end
when Laurel says to.

## Opening

Read the release ticket, the related tickets (`docs/PULL_TICKETS.md`), and the code they
touch. Then open with a few lines: what the release is for, what's done, what's open. Say
it if a ticket and the code disagree, in a line. Then start the first topic.

## Topics

Start with People and go in this order unless Laurel goes elsewhere. Any topic can be
revisited.

| Topic | What you draft |
|---|---|
| **People** | Who this is for |
| **Goals** | What each person wants to get done |
| **Start and end** | Where their journey begins and finishes |
| **Journey** | What they do, in order, and what could go wrong |
| **What exists** | The relevant tickets and their status, compared with the code |
| **Gaps** | Where someone gets stuck, as questions |
| **Priorities** | Suggested P0/P1/P2, including what's in or out |
| **Stories and criteria** | High-level requirements, in Laurel's words where possible |

**People, Goals, Start and end.** Name specific people ("a guest who got a link from a
friend"), not "users". Follow one person's journey at a time. A release can have several.

**Journey.** A few steps that read as a story when you say "then" between them. Consider
what the person sees, what they do, and what could go wrong:

- **Who's looking:** logged out, no account, follower, member, editor, admin, speaking as
  a page. Read `docs/VISIBILITY_RULES.md` when the answer depends on who can see what.
- **What state it's in:** draft, unlisted link, private, changed, deleted, empty, full.
- **Where they are:** on a phone, in another time zone, back days later, lost the email.

**What exists.** **Built**, **partial**, or **missing**. Something that works underneath
but that nobody can reach is partial. Check it in the code: a ticket's status, git history,
or the journal doesn't prove what's built. A search that finds nothing doesn't prove it
never was. Laurel may know better.

**Priorities.** What this release needs:

| | Meaning |
|---|---|
| **P0** | We can't ship without it |
| **P1** | Nice to have; we can ship without it. First to follow |
| **P2** | Nice to have; we can ship without it. Later |

Laurel decides. Two questions help find the P0s: can the person still get through the whole
journey without it, and could anyone be harmed, exposed, or misled without it? Prefer a
plain version of every step over a polished version of some. For a new idea, ask "Can we
ship without it?" rather than debating whether it's good.

On tickets that already exist, the Notion board's Priority is separate: Laurel sets it from
what's next. Don't change it or propose changes to it from here.

**Stories and criteria.** Only for P0s that are partial or missing. Say who, what they want,
and why: *As a [specific person], I want to [action] so that [reason].* Describe the need,
not the implementation, and keep each one small and part of the person's journey rather
than a technical layer.

**Product criteria** are a few plain bullets, each clearly true or false:

> - A guest can RSVP without an account.
> - RSVPing twice never counts someone twice.

Stay high level. Steps, exact copy, and field errors belong to `/prolib-qa`, which writes
granular scenarios from these. An unanswered case is an open question for Laurel.

## When the conversation is done and Laurel asks to write it down

Run the antagonist pass first: is anything here mine rather than Laurel's? Does any step of
the journey have no way through? Is a P0 really a P1? Is it already built?

- Write the PRD from [prd-template.md](prd-template.md), and mark anything Laurel hasn't
  agreed to as a draft.
- List the PRD's unbuilt features that have no ticket.
- Show the Ticket changes list before writing it. Match against existing tickets first.
- Link to the PRD and the tickets from the release ticket instead of copying them.
- A P0 ticket uses the Organizing shape, plus its story and a **Product criteria** heading
  of plain bullets (checkboxes belong to QA).
- Every unbuilt feature in the PRD gets its own ticket. One ticket never covers two features.
- A new ticket's Priority matches the PRD. Leave it untouched on existing tickets.
