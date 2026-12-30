---
name: prolib-review
description: >-
  Code review for The Project Library — runs the standard /code-review pass, then
  layers on Project Library's house rules and architectural invariants. Use this
  whenever the user wants to review a diff, branch, or PR for this project:
  "review my changes", "review this diff", "review the branch before I push",
  "code review this PR", "anything wrong with this?", or after finishing a feature
  and wanting a check before commit. Prefer this over a bare /code-review here,
  because the bare review doesn't know ProLib's conventions (route constants,
  server-util query layout, permission helpers, identity scoping), its schema
  invariants (post/event mutual exclusion, two-field profile/content visibility,
  draft gating, conversation asPageId scoping), or where the same rule or component
  now has two owners. Not for QA/acceptance of a finished
  ticket against the running app — that's /prolib-qa.
---

# ProLib Code Review

Review changed code for The Project Library. This is a **two-layer** review:

1. **Universal correctness** — bugs, logic errors, security, quality. The built-in
   `/code-review` skill already does this well; don't re-implement it.
2. **Project Library fit** — the house rules and domain invariants a generic
   reviewer can't know. This skill exists for *this* layer.

Run layer 1, then apply layer 2, including the DRY/SOLID pass (step 4). Then check
whether the diff's **tests** protect the change — meaningful coverage gaps and weak
tests (step 6). Report them together.

Most layer-2 findings are **rule violations**, so the **invariant checklist below is
the primary artifact.** The diagrams are supporting actors: they answer one structural
question fast — *"right layer / right enforcement point?"* — that prose alone makes you
trace by hand.

---

## Workflow

### 1. Run the standard review

Invoke the built-in **`/code-review`** on the diff against the base branch.

- **Base: `develop`, unless the user names another** base, branch, or PR. Review
  `git diff develop...HEAD` plus uncommitted changes. When you're *on* `develop`
  (so that range is empty), review uncommitted changes plus commits not yet on
  `origin/develop`. If that's empty too, ask what to review — don't guess. Name the base
  in the report header.
- **Default effort: `high`.**
- **Escalate to `xhigh`** when the diff touches any of: auth (`src/lib/auth.ts`,
  NextAuth), **permissions** (`src/lib/utils/server/permission.ts`, role checks),
  **visibility / messaging** (`src/lib/utils/server/visibility.ts`, conversations —
  identity scoping is a data-leak surface here), or the **Prisma schema**
  (`prisma/schema.prisma`). Correctness matters more than token cost there.
- **When escalating for visibility/messaging, also read `docs/VISIBILITY_RULES.md`**
  before the layer-2 pass — it's the durable contract layer 2 checks against, with its
  own route checklist (§3) and known anti-patterns (§4).
- Model: run on whatever the session is already using. Don't force a model switch.

### 2. Structural map — does the diff respect the layers?

Data flows **top-down through every layer.** The single highest-value structural
catch is a diff that *reaches past* a layer.

```
Client (RSC / "use client")
  └─ API route handlers — src/app/api/{auth,events,posts,pages,me,messages,follows,
        images,image-attachments,requests,search,session,topics,upload,users,notion}/
        │  THIN: parse → authorize → delegate. Should NOT inline Prisma queries.
        ▼
  Permission / visibility gate — src/lib/utils/server/{permission.ts, visibility.ts}
        permission.ts: canPostAsPage, canManagePage, canActAsEntity, hasPermission,
                       getManagedPageIds (ADMIN/EDITOR — the authorization one),
                       getMemberPageIds (any role — the isMember/visibility edge set),
                       getPagesForUser (MEMBER-inclusive — display only, never authz),
                       grant/revokePermission
                       role vocabulary (sets/predicates): src/lib/const/roles.ts
        visibility.ts: getViewerContext, whereVisibleTo/collectionOf,
                       requireViewablePost/requireViewableEvent, profileListWhere,
                       postedOnProfileFor, applyContentSettingChange
        │  ENFORCEMENT POINT — mutations & reads pass through here.
        ▼
  Server-util query layer — src/lib/utils/server/{user,page,post,event,follow,
        message,rsvp,search,...}.ts
        │  ALL Prisma access lives here. Uses shared selectors from fields.ts:
        │   postWithUserFields, eventWithUserFields, *CollectionFields, imageFields…
        ▼
  Prisma — src/lib/utils/server/prisma.ts  →  DB
```

**Checkable rules this makes obvious — each is a finding:**
- A route handler or component that **calls Prisma directly** instead of going through
  the server-util query layer.
- A read of user/page/event/post content that **skips the visibility gate** — i.e. a
  raw `where` instead of the `*ListWhere` / `canView*` helpers in `visibility.ts`.
- A **mutation that writes without a `can*` permission check** first.
- A **hand-rolled Prisma `select`** instead of a shared selector from `fields.ts`.
- A **hardcoded path** instead of a constant from `src/lib/const/routes.ts`.

### 3. Entity invariants — derive shapes from the schema, check the rules

**Derive the entity shapes from `prisma/schema.prisma` at review time** (don't trust a
copy — the schema is the source of truth and changes). Then check the diff against these
stable invariants, which are the high-value catches:

- **Post / Event exclusivity.** A Post carries optional `pageId`, `eventId`,
  `parentPostId`. Schema enforces `DB CHECK: parentPostId IS NULL OR eventId IS NULL` —
  a post is an event-attachment **or** an update to another post, never both. Updates
  are **one level deep** (a child post can't have its own children).
- **Identity scoping (recurring bug).** Page-authored content stores `pageId`; child
  posts store it **redundantly**. Queries for a *user's own* content must filter
  `pageId: null`, or page-authored items leak into the personal view. Conversation /
  message queries must scope by **`asPageId`** — without it a page admin's personal
  inbox leaks page conversations.
- **Two-field visibility.** The contract is **`docs/VISIBILITY_RULES.md`** — read it
  whenever the diff touches this; don't re-derive its rules here. `profileVisibility`
  (`PUBLIC | PRIVATE`, User/Page) governs the profile page; `contentVisibility`
  (`LISTED | UNLISTED | FOLLOWERS_ONLY`, User/Page/Event/Post) governs where content surfaces.
  The high-value catches (the rules themselves are `docs/VISIBILITY_RULES.md`):
  - A new post or event takes the Content Visibility of where it is posted
    (`getContentSetting(profilePostedOn(...))`). An update or reply copies its parent.
    A top-level draft may send the visibility its form shows; the server saves that
    visibility or refuses (`visibilityAsSent`). It does not substitute a different one. Create
    still does not accept a client visibility. `contentVisibility` has **no schema
    default**, so a raw `prisma.*.create` without it fails.
  - A Content Visibility change moves matching posts and events through
    **`applyContentSettingChange`**, only when the stored value actually changes.
    A Profile Visibility change moves posts only when that produces a new Content
    Visibility. A private profile's Content Visibility is Followers only
    (`contentVisibilityToSave`).
  - PRIVATE profiles render an **identity-only locked stub** (no 404, no existence-deny);
    content the viewer can't see **404s, never 403**.
- **Draft visibility.** Posts *and* events default to `DRAFT`; only `PUBLISHED` is
  publicly visible. `requireViewablePost` / `requireViewableEvent` centralize the
  draft + visibility gate (owner/co-manager sees drafts; everyone else 404s) — gate
  detail **and mutation** routes with them *before* authorizing the edit. A
  public-facing query that forgets the status filter (or bypasses the `*ListWhere`
  helpers) leaks drafts.
- **Permission creation.** Creating a Page must auto-create
  `Permission(userId, pageId, PAGE, ADMIN)`.

**Schema-design principles (when the diff changes the schema):** avoid open-ended enums;
prefer single-responsibility models.

### 4. DRY/SOLID — one owner for each operation

Run `npm run check:duplicates` first: it lists helper names declared in two files under
`src/`, which are findings here. Then review the changed code for a rule, write, or
component that already exists somewhere else, or for one function that now does two jobs. The win is consolidation: the next
edit should have one place to get right. Flag a finding when a future change would
update one copy and leave another stale, or when a caller can't use a function without
also taking on behavior it doesn't want.

**Checkable catches — each is a finding:**

- **The same operation written twice.** Two functions, or a function and an inline
  block, that write the same field, enforce the same rule, or render the same control.
  Name the existing owner (a server util, a shared component, `fields.ts`,
  `validations.ts`) and what should call it. A seed or fixture that sets a column
  directly is a different job, not a second owner.
- **A second public door for one behavior.** A route, helper, or component nothing in
  the app calls, kept beside the path that actually runs. The unused one drifts.
- **One unit, two jobs.** A query that also writes. A pure helper living in a module
  that imports Prisma, the network, or an LLM, so a unit test has to mock I/O to import
  a string function. A route that inlines a policy the server-util layer already owns.
  The read stays a read. The policy lives at the caller that means it, usually the route.
- **A shared helper that doesn't fit its callers.** Consolidation is fewer owners, not a
  wrapper around two copies that still diverge. If the helper re-fetches data the caller
  already holds, or it can't run inside the caller's transaction, the shape of the
  helper is the finding.
- **Duplicated UI.** A second component or field block for a control that already has a
  shared one. Extend the existing component.

**Scope.** Start with the diff. Mention duplication the diff joins in untouched code
only when leaving it means two owners of the same rule. Step 9 settles whether the fix
stays in this diff or also pulls the sibling in.

Skip a one-off seed write, presentational repetition that isn't a shared behavior, and
a rename that doesn't remove an owner.

### 5. Other house rules

- **Hand-written TS types** that duplicate schema shapes — the DB schema is the source
  of truth; prefer the schema-derived interfaces in `src/lib/types/` → flag.
- **Validation logic** outside `src/lib/validations.ts` → flag.
- **New re-exports** — the project bans them; import from the original location or move
  the function → flag.
- **Identity-aware UI** that refetches/derives identity instead of reading
  `ActiveProfileContext` (`activeEntity`, `activePageId`, `currentUser`) → flag.
- **Data freshness** (PROJECT_GUIDELINES "Data & saves"). Flag:
  - a client `fetch`/`authFetch` with POST/PATCH/PUT/DELETE in UI code: it should be a Server
    Action in `src/lib/actions/` built on `authedAction`/`publicAction`
  - an action that does its own session check, rate limit, `refresh()`, or try/catch
    instead of leaving them to the wrapper
  - an action that holds business logic instead of calling a `src/lib/utils/server/` util
  - a component that copies a server prop into `useState` (`useState(initialX)`) to
    display it, or that fetches in `useEffect` data its server page could pass as a prop
  - hand-rolled `saving` flags or `AuthError` handling instead of `useAction`
  - a new mutating `/api` route whose only caller is our own UI

### 6. Test coverage — does the diff leave meaningful risk untested?

Look at the tests as part of the diff's surface, not an afterthought. Two checks,
both judged by one bar — **"would this meaningfully protect against a real
regression?"** — never line coverage for its own sake.

**a. Missing cases worth adding.** For the behavior this diff changes, is the
*risk-bearing* path tested? The high-value gaps are the **same invariants from
step 3** plus the security properties this codebase guards — and an invariant
with **no test at all** is the strongest finding this review produces. Watch for:
visibility gates **and a Content Visibility change** (`applyContentSettingChange`,
`contentVisibilityToSave`, a draft's sent visibility), permission gates, identity scoping (`pageId: null` on
a user's own-content query, `asPageId` on conversation queries), draft-status
filtering, no-enumeration auth responses, and the mass-assignment whitelist.
Prefer a **unit test at the enforcement point** (mocked Prisma — fast, exact)
over leaning on an E2E that only walks the happy path. Flag a gap only when a
plausible future change would silently break the behavior and no existing test
would catch it — name the specific case and where it should live.

**b. Efficacy of tests in the diff.** When the diff adds or edits tests, check
each one earns its place:
- It asserts something real — not a body wrapped in `if (await x.isVisible())`,
  not "no error text" on a page that could be blank, not an assertion that only
  proves a mock was called.
- Its name matches what it verifies (a test that exercises the format gate must
  not claim to test the reserved-word check).
- Robust locators (role/label/text over CSS classes) and web-first assertions
  (no `waitForTimeout`/`networkidle`) — `tests/TESTING.md` holds the suite's
  conventions and the storageState/seed-actor model.
- It isn't a duplicate code-path or a constant-asserting canary.

Don't demand tests for trivial or presentational changes — the bar is *meaningful
protection*: security, data integrity, identity scoping, permission paths, and
regressions of bugs this diff (or a prior one) fixed. If coverage is already
adequate, say so explicitly rather than manufacturing a gap.

### 7. Verify before reporting — don't trust this list over the code

Paths, function names, and invariants drift. Before reporting a layer-2 finding that
names a specific field, enum value, helper, or file, confirm it against the source of
truth — **`prisma/schema.prisma`** for schema/enum/relation claims,
**`docs/VISIBILITY_RULES.md`** for visibility-rule claims, and
**`src/lib/utils/server/`**, **`src/lib/const/routes.ts`**, **`src/lib/validations.ts`**
for "this should live in X" claims. If the code and this skill disagree, **the code
wins** — report the discrepancy (and flag that this skill or `PROJECT_GUIDELINES.md`
needs updating) rather than emitting a false positive.

The authoritative convention list is **`docs/guidance/PROJECT_GUIDELINES.md`**; this
skill is a review checklist derived from it, not a second copy.

### 8. Report the findings

Combine the layers into one report. Lead with correctness/security, then Project
Library fit, then DRY/SOLID, then test coverage. For each finding give file:line,
what's wrong, and the fix.

```
## Review: <branch / PR / diff>  (base: <develop | named base>)

### Correctness & security
- <finding> — file:line — <why + fix>

### Project Library fit
- <convention/invariant> — file:line — <what to change>

### DRY & SOLID
- <one owner / one job> — file:line — <what to consolidate onto>

### Test coverage
- <missing case worth adding | weak or misleading test> — file:line — <the risk it protects + the case to add/fix>

Nothing flagged in a section → say so explicitly.
```

If a finding is **ambiguous** (arguably-correct, needs a product/design call), flag it
for the user rather than asserting a verdict.

**The report is the entire first reply.** End that turn. Do not call `AskUserQuestion`,
enter plan mode, or use any other tool in the same reply. A one-line preview plus a
"which should we fix?" form is not the report — the user has to be able to read the
findings before anyone asks them to choose.

### 9. Discuss before planning — do NOT jump to a plan, a scope question, or fixes

This review is a **conversation, not a hand-off.** Step 9 starts on a **later turn**,
after the user has the step 8 report. Asking what to change is the same early move as
writing a plan: both decide the work before the findings have been read.

- **Go over the feedback together.** Walk the high-value findings, explain the *why* and
  how real each one is, and let the user react. Lead with the ones worth tracking; call
  the rest optional.
- **Settle scope only once they have responded.** Which findings get fixed now vs. filed
  as tickets vs. dropped? How aggressive should any refactor be — the PR's own code only,
  or the develop-side code it shares duplication with? Surface design forks (e.g. *where*
  a fix should live) and get a decision. Use `AskUserQuestion` for the genuine choices,
  in that later turn — never attached to the report. **These answers settle *what* to
  do — they are NOT approval to start editing.** A "fix them all" / "fix now" /
  "investigate now" answer chooses scope; it does not skip the plan gate in step 10.
- **Wait for "we're done discussing."** Don't pre-empt the user by starting a plan while
  scope is still open.

### 10. Plan and get approval BEFORE editing — a hard gate

Settling scope (step 9) is **not** a green light to edit. Once scope is settled, enter
plan mode (`EnterPlanMode`), write the implementation plan for the agreed changes, and
call `ExitPlanMode` to get the user's approval. **Do not edit a single file — not even a
one-line comment fix, a test, or an "obviously safe" change — until that plan is
approved.** (Filing a ticket or spawning a task for an out-of-scope finding is fine
without the gate; touching the working tree is not.)

The most common failure here is treating the user's scope answers ("fix them all", "fix
now") as authorization and jumping straight to edits — don't. Scope answers tell you
*which* findings to plan; the plan + `ExitPlanMode` is what unlocks editing.

The plan covers only what was agreed, names the files/helpers to reuse, and includes a
verification section.

**Antagonist pass before `ExitPlanMode` — required.** Run the antagonist pass from
CLAUDE.md on the drafted plan (skeptical staff engineer: hidden coupling, a simpler
route or existing abstraction, DRY/SOLID, edge cases, cuttable scope). Revise the plan
from it and present the hardened version with a short "Tradeoffs weighed" note — never
the first draft. Verify with **targeted checks** (the affected unit/E2E tests, a
typecheck of touched files). Don't run `npm run validate` and don't ask the user to run
it either — it's the CI merge gate and runs automatically on every PR. Don't silently
auto-apply `/code-review --fix`.

### 11. Ticket status

Tickets for the reviewed work sit in **`Review`** on the ProLib Tickets board while this
runs. Once every agreed finding is fixed (or filed as its own ticket) and the fixes are
verified, move them to **`QA`** for `/prolib-qa`. Leave them in `Review` while findings are
open.

---

## Keeping this skill from rotting (read once)

- **The diagrams are scoped to stable boundaries only** — the layer architecture and the
  entity model change rarely, which is why a diagram scoped to them survives. The layer
  diagram stays at the *directory* level (the dirs above), **never per-component**. The
  entity invariants are re-derived from `schema.prisma` at review time. The moment either
  starts listing individual components, it will rot — that's why there's no component-tree
  diagram here.
- **The checklist leads, the diagram supports.** Findings are rule violations; the diagram
  only answers "right layer / right enforcement point?"
