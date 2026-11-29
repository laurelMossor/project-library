# PRD template

The final output of the Mapping track, saved as `docs/scratch/<FEATURE>_PRD.md`. See
`docs/scratch/EVENT_PRD.md` for a finished example.

Keep it to about a page or two. It covers what and why, not how. Screens, implementation,
and stories and criteria don't belong here.

| Section | Filled from | Notes |
|---|---|---|
| **Summary** | Opening | Two short paragraphs: what it is, why now |
| **Who it's for** | People, Goals | One bullet per person |
| **How it goes** | Start and end, Journey | One line per person |
| **Features** | What exists, Priorities | Every feature, built or not, as if starting from the beginning |
| **Key logic** | Gaps | Behavior and edge cases that don't fit in a feature description |
| **Out of scope** | Priorities | Only what actually came up; otherwise N/A |
| **Open questions** | Gaps | What isn't settled |

In the Features table:

- **Description** is a feature description ("Optional end time on an event"), not how you'd
  tell a friend about it.
- **Status** matches the ticket's status on the board. With no ticket, use the closest one
  from the code (Done, Not started).
- **Feature** links to its ticket, if there is one.
- Sort by priority, then Done first.

## Template

```markdown
# <Feature> (PRD)

**Release:** <link to the release ticket> · **Status:** Draft · **Updated:** YYYY-MM-DD

## Summary

## Who it's for

- **<Person>**, <who they are>. Wants to <goals>.

## How it goes

**<Person>:** <start> → <step> → <end>.

## Features

**P0:** can't ship without it. **P1:** nice to have, first to follow. **P2:** nice to have, later.

| | Feature | Description | Status |
|---|---|---|---|
| **P0** | [<Feature>](<ticket>) | | |

## Key logic

- **<Feature>:** <behavior>.

## Out of scope

N/A

## Open questions

- **<Topic>:** <question>
```
