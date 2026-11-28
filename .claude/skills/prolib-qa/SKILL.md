---
name: prolib-qa
description: >-
  QA / acceptance verification for The Project Library tickets. Use this whenever
  the user wants to QA, verify, test, retest, accept, or "check" a ticket — or sweep
  the QA column — in the ProLib Tickets Notion DB. Triggers include "/prolib-qa",
  "QA this ticket", "verify the inline-edit fix", "does this bug still repro?",
  "what's in the QA queue?", "is this ready to mark Done?", or pasting a ProLib
  ticket URL and asking to check it. Two tracks: a CRITERIA track that drafts
  acceptance criteria and writes them straight to the tickets ("write AC for the QA
  column", "add criteria to these tickets"), and a QA track that drives the running
  local dev app, finishes every acceptance criterion, then reports pass/fail with
  evidence plus every observation and everything left untested. After that report it
  asks before writing the ticket. Use it even when the user doesn't say the word
  "QA" but is clearly asking to confirm a finished piece of work behaves correctly in
  the app.
---

# ProLib QA

Verify that a finished ticket actually behaves correctly in the running app, then
record the result. This is **judgment-based acceptance testing**, not a test suite:
you exercise the real flow, *read* what happens, and decide whether it matches intent.

The reason this skill exists: tickets pile up in the **QA** column because most of
them have no written acceptance criteria, so there's no definition of "pass" to check
against. This skill's core move is to **draft that definition from the ticket itself,
write it to the ticket, then verify against it** — which both unblocks the ticket now
and leaves criteria behind for next time.

## Two tracks — pick one at the start

| Track | When | Steps | Output |
|---|---|---|---|
| **Criteria** | "write AC for these", "prep the QA column", tickets with no criteria and no time to drive them | 1 → 2 → write criteria to Notion | Criteria on each ticket, labeled not-yet-driven. Status untouched. |
| **QA** | "QA this", "does this still repro?", "is this ready for Done?" | 1 → 2 → 3 → 4 → 5, then ask → 6 (→ 7) | Verdict only after every criterion is driven. Notion write waits for a yes. |

If the request is ambiguous, default to **QA** (it includes drafting criteria). Neither
track waits for the user to approve criteria — drafts go straight onto the ticket, where
the user can edit them in Notion.

## The one rule about evidence

**Every criterion is exercised in the app, the way a user would.** Some *evidence* for
it may be collected programmatically: click Save in the UI, then query the DB to prove
it persisted; render a PRIVATE profile's locked stub, then `curl` the page logged-out
to prove no fields leak; click Join, then read the network log for the request it sent.
The programmatic check **corroborates** the in-app drive — it never replaces it. "The
API returned 200" with no click is not a pass.

Two narrow carve-outs: **setup** (seeding, granting a role, adding a banner) may use any
tool, and an assertion with **no UI surface at all** (a raw 403/404 on a gate, a DB
invariant) may be checked directly — say so in the evidence column.

## Ticket types are flexible

The QA column holds whatever the user is working on — bugs, features, polish, infra.
Detect the kind from the ticket and adapt, rather than forcing one shape:

- **Bug fix** (most common today) → the criteria *are* "the reported bad behavior no
  longer happens, and the correct behavior does." Reproduce the original steps and
  confirm the fix.
- **Feature** → check the feature does what it set out to do. The ticket body often
  already has an informal checklist (`[x] uploads, [ ] captions`) — normalize that.
- **Anything else** (polish, copy, infra) → judge against the ticket's stated intent.

Don't over-think the taxonomy — read the ticket, figure out what "working" means, and
make that concrete and checkable.

---

## Workflow

### 1. Select the ticket(s)

- If the user gave a ticket URL or ID, use it.
- If they said "the QA queue" / "what's in QA" / gave nothing, query the ProLib DB for
  **Status = `QA`** and list what's there (title, priority, epic), then ask which to
  run — or offer to go through them in priority order.

**One ticket at a time.** A queue is still sequential. Finish every criterion on the
current ticket, send that ticket's report, and only then open the next one. Do not
log in, click, or seed data for ticket B while ticket A still has a row you could drive.

Pull tickets via the REST API, not `notion-search` (which silently returns a partial
set). Follow **`docs/PULL_TICKETS.md`** for the query pattern. Note: `QA` is a real
`Status` value even though that doc's schema table predates it. To get a ticket's full
body (where the repro steps live), fetch its block children — see
[references/notion.md](references/notion.md).

### 2. Draft acceptance criteria (the normal path)

Most tickets arrive with **no** criteria, so this step is the rule, not the exception.

- **If the ticket already has granular criteria** (a checklist or an "Acceptance Criteria"
  section), don't just adopt them — they're often **test/route-oriented**, written from the
  diff ("`GET /api/x` → 404", "unit covers the fan-out"). **Reframe each into an observable
  app scenario a user drives,** and **add the edge cases the author didn't list** — the
  empty/duplicate/over-limit input, the non-owner, the second identity, the anon viewer, the
  after-reload state. That reframe is where the real findings come from: a route-level "pass"
  hides the mislabeled button and the badge that won't refresh.
- **If the ticket has "Product criteria"** (from `/prolib-pm`'s Mapping track), those are
  Laurel's high-level requirements: what the ticket has to achieve. Leave them as written
  and draft granular scenarios from them under "Acceptance Criteria". Every product
  criterion needs at least one scenario, plus the edge cases. If one is ambiguous or
  contradicts the rest of the ticket, flag it instead of reinterpreting it. They are plain
  bullets, so there's nothing to check off; a failed scenario means its product
  criterion isn't met, an untested one means it isn't confirmed, and the report says which.
- **Otherwise, draft them from the ticket body.** The bodies are usually rich — a
  prose repro, the offending route, often a developer hypothesis about the cause.
  Extract, don't invent:
  - Bug → list the **steps to reproduce** and the **expected correct behavior**.
  - Feature → turn the description / informal checklist into observable checks.
  - **Visibility/privacy ticket → "correct" is defined by `docs/VISIBILITY_RULES.md`**
    (two-field profile/content model, locked identity stub for PRIVATE profiles,
    404-never-403 for unviewable content). Read it before drafting, so the criteria
    match the contract rather than intuition about how privacy "should" work.
    **Always include a payload-level criterion, not just a rendered-UI one.** A locked
    stub can look perfectly correct on screen while the server still ships the full record
    (`email`/`bio`/`location`) in the page payload to an anonymous viewer — that's exactly
    where real leaks hide, and a pixels-only criterion sails right past it. Draft it as
    "field X does **not** appear in the anon page HTML / JSON" and verify with the
    payload-leak check in [references/preview-tools.md](references/preview-tools.md)
    (`curl` logged-out + grep the forbidden fields), not just a screenshot of the stub.

Write each criterion as a **manual test scenario**, not an assertion — a concrete thing
you will *do* in the running app, plus the **observable result** that means it passed.
The goal is to exercise what was built and surface issues a unit test can't see: wrong
copy, a dead link, a stale badge, a missing refresh, a 500 in the console. Phrase them
**action-first** ("do X → see Y") so there's no way to "check" one without having driven
it. Avoid vague lines ("works well", "looks good") — they aren't checkable.

```
- [ ] As alice, open the Tools page → the "Lend a tool" button is visible and opens the form
- [ ] Submit with a blank title → inline validation error, and no listing is created (confirm via hard reload)
- [ ] Submit a valid listing → it appears in alice's "My listings" without a manual refresh
```

**A box gets checked ONLY when you drove that scenario live and saw the expected
result.** A passing unit test, reading the code, or "I wrote it so it works" are **not**
grounds to check a box — driving the real app is the entire point of this skill, because
it catches what those miss (the dead deep-link, the badge that won't clear, the edit that
re-fires). If you didn't drive a scenario, leave it unchecked and say so. Never mark one
scenario "verified" because a *sibling* scenario shares its code path — each row is its
own live drive. When the author of the code is the one QA'ing, this is the exact trap:
high confidence in the diff is not evidence from the running app.

**Write the criteria to the ticket — no approval gate.** Append them under an
"Acceptance Criteria" heading as unchecked `to_do` blocks, with a one-line note above:
*"Drafted by QA agent — not yet driven in the app."* That label is what makes skipping
approval safe: nobody mistakes a draft for a verified result, and the user edits in
Notion if a criterion is wrong. If the ticket already had criteria, add your reframed
and edge-case rows beneath the originals rather than deleting theirs. Recipe in
[references/notion.md](references/notion.md).

Show the drafted criteria in chat too (a short list per ticket), then keep going.
**Criteria track stops here.** QA track continues to step 3.

### 3. Bring up the app

Use the in-app **Browser-pane tools** for everything browser-related — read the page,
click, type, run JS, read network/console — never Bash-driven curl-*of-pages* or the Chrome
MCP. (Bash `curl` is fine for the *anonymous* side of an API gate; see below.) The tools give
a text accessibility snapshot that's fast to read and reason over, which is exactly what
reproduce-and-judge needs. Tool names vary by harness — the capability→tool map is at the top
of [references/preview-tools.md](references/preview-tools.md).

Setup specifics — dev server, seeding, the **login procedure + which seeded users to
use**, the **seeded page/admin map + member edges**, and the **real route paths** — are in
[references/setup.md](references/setup.md). Read it before driving the app. Two things from
it that bite immediately: QA logs in as **alice, sam, or private-pat** (never the `laurel`
personal account), and public profiles live at bare `/<handle>` (there is no `/u/` or
`/profile` route).

**Reseed for a clean baseline before a mutating batch** (`npm run db:seed:dev`); don't carry
dirty state across batches to "reuse" earlier activity — it muddies later checks (leftover
notifications/follows from batch N confuse batch N+1). Generate the state you need fresh,
through the UI.

**Batch criteria by actor to cut login churn.** Multi-actor flows (alice → sam → pat → back)
are the biggest time sink — group everything you do *as* one identity before switching.

The Browser-pane tools have non-obvious mechanics — eval-context persistence, **stale console
logs**, ref-map resets, **the a11y tree missing overlay/dropdown content**, and **no way to
drive an OS file dialog** — plus five verification techniques (fetch-interception, hard-reload,
authenticated-`fetch` gate checks, direct DB-ground-truth queries, and the **window-sentinel
soft-refresh-vs-hard-reload** check for "updates without a reload" criteria). They're in
[references/preview-tools.md](references/preview-tools.md); read it before driving.

### 4. Reproduce & verify

**Test the app, not the API** — see "The one rule about evidence" above. Drive the composer,
the Join button, the RSVP form, because a `fetch`/DB-only "pass" hides broken client wiring (a
button on the wrong handler, a form that never submits, a link with the right `href` that lands
on the wrong screen). Then collect whatever programmatic evidence proves the effect. If a human
would click it, you click it. "I inserted the row" is setup; "the button creates the row" is
the test.

**Follow deep-links to their destination — don't trust the `href`.** A link/notification can
carry the correct URL and still land on the wrong screen (a tab that defaults elsewhere, a race,
a redirect). Click it and confirm where you actually end up.

Walk each acceptance criterion in the running app:

- **Translate any production URL to a local repro.** Ticket bodies link to *production*
  records (`theprojectlibrary.com/...` or older `theprojectlibrary.vercel.app/...`)
  whose IDs do **not** exist in your local seed DB. Don't open those links. Instead
  recreate the scenario locally — e.g. "create a fresh post as alice and reproduce the
  field-clearing there." This is the single most common way an agent gets QA wrong here.
- Drive the flow through the UI; after each meaningful action **read the page** to confirm
  state. **The a11y tree misses overlay/dropdown/popover content** — if a menu or
  autocomplete "looks empty," take a screenshot before concluding nothing rendered.
- **Watch console + network as you go** — a clean-looking UI can still be throwing errors or
  failing requests underneath, and a criterion isn't "pass" if the console is erroring.
  **But** the console log is cumulative and replays *stale* compile errors long after a fix —
  never fail a criterion on the log alone; confirm against a fresh page read or hard reload.
- **To prove persistence, hard-reload** (or read the DB) — `router.refresh()`/optimistic UI
  can show the new value without it reaching the DB, and some views don't refetch after a
  mutation. **To prove an effect actually happened, query the DB directly.** To prove an
  endpoint-routing criterion, intercept `fetch`. All in
  [references/preview-tools.md](references/preview-tools.md).
- Mark each criterion **pass / fail / blocked**, capturing evidence: a screenshot for visual
  results, a network/console excerpt for errors, a DB-query result for "the effect persisted."
- **Surface design/UX/scope issues, not just functional bugs.** The highest-value QA output is
  often *not* a checkmark — it's an observation that two features overlap confusingly, a label reads
  wrong, or a shipped behavior contradicts an unwritten product decision. Name it and (with the
  user) file it, even though no AC covers it.
- If something is **ambiguous** (criterion underspecified, behavior arguably-correct,
  needs design judgment) — flag it for the user, don't guess a verdict.

### 5. Report to the user — only after every criterion on this ticket is driven

Finish **all** acceptance criteria on **this** ticket before sending any report, and
before touching the next ticket. Do not stop mid-ticket to summarize progress, ask
permission to continue, or report a partial table. Do not start the next ticket's
setup or clicks while this one is open.

A row is "not tested" only when you **cannot** drive it: a native file picker, the
signup rate limit, a bug above that blocks the step, or seeded data that does not
exist and cannot be created with alice, sam, private-pat, or justa. "Out of time,"
"I'll do it on the next pass," and "moving on to the next ticket" are not reasons.
If another QA actor can log in and do the step, do that before the report.

Keep going until every row has a result. Then report **this ticket only**. The next
ticket starts after that report is in the chat.

Then report in chat. Use this shape:

```
## QA: <ticket title>  (<priority> · <epic>)

Verdict: PASS / FAIL / NEEDS REVIEW

| Criterion | Result | Evidence |
|---|---|---|
| <criterion 1> | ✅ pass | <screenshot / note> |
| <criterion 2> | ❌ fail | <what happened + console/network excerpt> |

### Observed
- <what you saw, where, how to repro> — or "Nothing observed."

### Not tested
- <criterion or edge case not driven> — <why: upload dialog, rate limit, blocked by bug above, no seed data a QA actor can create> — or "Everything above was driven."
```

**Observed** and **Not tested** are required in every report, even when empty — write
the "nothing" line explicitly. They're often the most valuable part: a stale badge, a
console error on an unrelated page, a confusing label, an edge case the ticket never
considered. An empty "Not tested" is a claim that every row was driven live; only make
it when true. Offer to file observations as tickets.

If the verdict is **NEEDS REVIEW** or the result is ambiguous, pause and ask the user
before writing anything.

After the report, ask exactly:

> Want me to check these off in the ticket, and add the failures, observations, and not tested at the very top of the ticket?

Do not write the ticket until they say yes. Step 6 is that write.

If every criterion passed, nothing was left untested, and Observed has nothing
concerning, say **"I'll move this ticket to Done"** and move Status to `Done`. A
failure, an untested row, or a concerning observation means you do not say that and you
do not move it to Done.

### 6. Write back to Notion — only after they say yes

On a yes, write this ticket before starting the next one. The next ticket's testing
also waits until this ticket's report is already in the chat. Do all three:

1. **Check off the scenarios you drove and passed.** Fetch the ticket's block children,
   find the `to_do` blocks under the "Acceptance Criteria" heading, and PATCH `checked:
   true` **only for scenarios you actually drove live and that passed**. Leave un-driven
   or failed scenarios unchecked — an unchecked box is honest signal, not a gap to paper
   over. If the criteria weren't written yet, append them now, checking only the driven-
   and-passed ones. Update the "Drafted by QA agent — not yet driven" note to
   *"QA'd <date>: checked rows were driven live."* Never label the section "verified
   live" unless every checked row was.
2. **Put the result at the very top of the ticket.** A short heading, then the failures,
   the observations, and the Not tested items, in that order. On a clean pass, say
   there were no failures and nothing concerning was observed.
3. **Move Status** — `Done` only for the clean pass in step 5. Otherwise leave it, or
   move it to `In progress` when a criterion failed.

**Do NOT post a QA-result comment.** This integration lacks comment-insert, so
`POST /v1/comments` returns 403 **every time** — it's a guaranteed-failing call, not a
nice-to-have to attempt-and-note. The checked-off criteria + Status ARE the durable
record; the verdict summary goes in your **chat report** to the user, not on the ticket.

The exact REST recipes (fetch blocks, PATCH to_do checked, PATCH status) are in
[references/notion.md](references/notion.md).

**Exception:** if the user explicitly says to defer Notion writes (e.g. "don't touch
Notion yet"), respect that for the current run.

### 7. Optional: lock in a regression test

When a bug fix passes and the repro is now known and stable, offer to promote it into a
permanent Playwright spec under `tests/` so it can't silently regress. The repro you
just performed *is* the test script. Don't do this for every ticket — reserve it for
flows worth guarding (auth, posting, events, messaging, anything previously broken).
See `tests/TESTING.md` for the existing suite's conventions and helpers.

---

## Things that trip up QA here (read once)

- **One ticket, then the report, then the next ticket.** Drive every row on the
  current ticket, report that ticket, and only then start another. A drivable row
  left "not tested" means the ticket is not finished and the report is early.
- **Prod URLs ≠ local data.** Recreate the scenario locally; never test against the prod
  link in the ticket. (Restated because it's the #1 failure mode.)
- **Log in as alice, sam, or private-pat — never `laurel`** (the owner's personal/admin
  account). All three QA actors follow `username:username` (`<user>@example.com` / password =
  username; pat is `pat@example.com` / `pat`). Only alice, sam, private-pat, and laurel are
  seeded — george/dolores/fiona/iris don't exist. Full user + page/admin/member map in
  [references/setup.md](references/setup.md).
- **Routes:** public profiles are bare `/<handle>` (no `/u/`, no `/profile`); owner edit
  mode is `/<handle>?edit=true` (the `edit` param is the source of truth). See setup.md.
- **Signup is rate-limited** (5/hr per IP, keyed `signup:unknown` locally). If a criterion
  needs a brand-new account and you hit the limit, note it rather than treating it as a fail.
- **Console-clean counts — but the log is stale.** Console errors / failed requests during
  a flow fail a criterion; however the console log is cumulative and replays old compile
  errors, so confirm against a fresh page read before failing on it. See
  [references/preview-tools.md](references/preview-tools.md).
- **Don't post Notion comments — they always 403 here.** The integration can move Status and
  check off `to_do` criteria, but `POST /v1/comments` returns "Insufficient permissions" **every
  time** (it lacks comment-insert). Don't attempt it. The checked criteria + Status are the
  durable record; the verdict summary goes in your chat report, not on the ticket.
- **Can't drive a file upload.** A `<input type=file>` (avatar/image upload) opens a native OS
  picker the browser-pane tools can't populate. Verify upload-dependent criteria another way
  (Chrome MCP `file_upload`, or set the state via API/DB then assert the sync) and say which —
  never mark an upload criterion pass you couldn't actually drive. See
  [references/preview-tools.md](references/preview-tools.md).
- **One worker, shared dev DB.** If you create test data, clean it up (or note it) so the
  next run starts clean — see the cleanup patterns in `tests/TESTING.md`.
