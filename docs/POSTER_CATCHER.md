# Poster Catcher

A personal event-ingestion tool. Forward a poster photo, a link, or a caption to the Telegram bot
(`PLEvents_bot`). It captures the event into a **staging record** and replies with what it found. You
then review it at `/admin/submissions` and approve it into a real Project Library **Event**, hosted by
the "PL Events" page. Nothing touches the `events` table until you approve.

This doc is the implementation overview. `prisma/schema.prisma` and the source are the source of truth.

## Using it

1. Forward something to the bot:
   - **A poster photo** (best). A screenshot works too, and so does sending it as a file for full resolution.
   - **A link** (Eventbrite, Meetup, a venue page). The bot reads the page's preview info: title, description and image.
     **Instagram links don't work in practice:** send a screenshot of the post instead (see Known limitations).
   - **A caption or plain text** describing the event.

   Any mix works: a photo with a caption, or a link with a note.
2. The bot replies "Got it — extracting event details…", then the outcome, with a link to the review queue.
3. Open `/admin/submissions` (superadmins only). Fix anything that's off, then **approve** (publish or save as draft) or **reject**.

**Core principle:** the bot *captures and stages*; your approval *creates* the event. Approving goes
through `createEventAction`, the same write path as the rest of the app, called in your own session.
There is one event-creation path, not two.

## Flow

```
Telegram ──► /api/telegram/webhook ──► EventSubmission (PENDING) ──► 200 to Telegram
                                            │
                                   after()  ▼
                              extractSubmission (poster-extract.ts)
                                ├─ read the link's Open Graph data, adopt its og:image if no photo
                                ├─ runExtraction (poster-extract-run.ts): model + date gate + geocode
                                └─ save the outcome on the row, reply on Telegram
                                            │
                                            ▼
                    /admin/submissions ── approve ──► createEventAction ──► Event (PUBLISHED or draft)
```

## Pieces

| Concern | Where |
|---|---|
| Intake webhook | [`src/app/api/telegram/webhook/route.ts`](../src/app/api/telegram/webhook/route.ts) |
| Telegram client (auth, getFile/download/send, message parse) | [`src/lib/utils/server/telegram.ts`](../src/lib/utils/server/telegram.ts) |
| Extraction, read-only half (link/OG fetch, prompt, model, date gate, geocode) | [`src/lib/utils/server/poster-extract-run.ts`](../src/lib/utils/server/poster-extract-run.ts) |
| Extraction, saving half (og:image adoption, row update, Telegram reply) | [`src/lib/utils/server/poster-extract.ts`](../src/lib/utils/server/poster-extract.ts) |
| Staging model | `EventSubmission` in [`prisma/schema.prisma`](../prisma/schema.prisma) |
| Submission queries | [`src/lib/utils/server/event-submission.ts`](../src/lib/utils/server/event-submission.ts) |
| Review actions (superadmin) | [`src/lib/actions/admin.ts`](../src/lib/actions/admin.ts) |
| Review UI | [`src/app/admin/submissions/`](../src/app/admin/submissions/) + [`admin/layout.tsx`](../src/app/admin/layout.tsx) |
| Superadmin gate | [`src/lib/utils/server/superadmin.ts`](../src/lib/utils/server/superadmin.ts) |
| Shared image store/create | [`storage.ts`](../src/lib/utils/server/storage.ts) + [`image-attachment.ts`](../src/lib/utils/server/image-attachment.ts) |
| Date gate (shared with review edits) | [`src/lib/utils/event-date.ts`](../src/lib/utils/event-date.ts) |
| Operator scripts | [`scripts/`](../scripts/): `telegram-set-webhook.ts`, `poster-try.ts`, `telegram-takeover.ts`, `dev-remote.ts` |

## Intake (webhook)

- Telegram calls the route for each message. It checks the `X-Telegram-Bot-Api-Secret-Token` header
  (constant-time) **and** a sender allowlist. Anything else is acknowledged and dropped, so Telegram
  doesn't retry it.
- It captures the sender id, the caption/text, the first URL, and the largest photo. Photos sent as an
  uncompressed *file* are handled too. A photo is downloaded and stored through the shared upload path,
  as an `Image` row owned by the Poster Catcher author account.
- It writes one `EventSubmission` (`PENDING`), answers `200` straight away, and runs extraction
  afterwards with `after()`. Even on an error it answers 200, because a 5xx makes Telegram resend the
  same message over and over.

## Extraction

Extraction is split in two so it can be tried safely (see [Iterating locally](#iterating-locally)):

- **`runExtraction`** (`poster-extract-run.ts`) only reads. It imports nothing that writes (no DB,
  storage or Telegram), and a unit test checks that.
- **`extractSubmission`** (`poster-extract.ts`) wraps it with everything that writes: storing an
  adopted og:image, updating the row, and replying to the sender.

What the extraction does:

- **One multimodal model call** through the **Vercel AI Gateway** (`generateObject` + a zod schema). It
  returns `{ found, title, content, eventDate, eventTimezone, location, tags }`. The default model is
  `google/gemini-2.5-flash-lite`; set `POSTER_CATCHER_MODEL` to override it.
- **Inputs are the poster image plus text:** the forwarded caption, and best-effort text fetched from
  the link.
  - For links it reads **Open Graph** metadata (`og:title`, `og:description`, `og:image`). That's how a
    public Instagram caption is read without logging in: the login wall is a JS modal, and the page's
    `<head>` already holds the OG tags.
  - Instagram is retried with a crawler user-agent, and its engagement text is stripped to recover the
    raw caption.
- **The image goes in at high detail**, so small printed text (dates, addresses) is legible.
  - A link's `og:image` becomes the poster when no photo was forwarded, but only if
    `POSTER_CATCHER_AUTHOR_USER_ID` is set, since the image has to be stored and owned.
  - The model gets the stored image's URL. In local dev, where stored images are relative `/uploads/`
    paths, it gets the bytes instead.
- **Times** default to Pacific (America/Los_Angeles) with an explicit UTC offset, unless the poster says
  otherwise. **Relative dates** ("this Friday") resolve against the capture date. A date with **no
  year** takes the year closest to the capture date (sent Dec 23, "Jan 9" is next year and "Dec 20"
  is this year). Recurring posters log the first occurrence.
- **Location** is geocoded through Nominatim (best effort), so the review shows a map pin. Nominatim
  misses "Venue Name, 123 Street, Town", so on a miss it retries without the leading pieces (up to
  three tries, a second apart).
- **Anti-hallucination:**
  - The model must set `found=true` only for a real, specific event.
  - With no readable image, no fetched text, and only a bare-URL caption, the model is skipped
    entirely (`FAILED`), so it can't invent an event.
  - Caption and page text are fenced as untrusted data in the prompt.
- If `AI_GATEWAY_API_KEY` is missing, extraction is skipped and the row goes to `NEEDS_FIX`, so intake
  still works.

## The validity contract

A submission can be captured at any level of completeness. Turning it into an Event has **one hard
gate: a real, resolved, future date.** Everything else (title, content, location, tags) can be
edited before publishing.

| Status | Meaning |
|---|---|
| `PENDING` | Captured; extraction not finished. |
| `READY` | Extraction produced a valid future date. Can be published. |
| `NEEDS_FIX` | Ran, but no usable future date. Shows the reason; add a date to make it `READY`. |
| `FAILED` | Nothing usable, the model found no real event, or extraction errored. Shows the raw input for hand-filling. |
| `PUBLISHED` | Approved and turned into an Event (final). |
| `REJECTED` | Discarded (final). |

## Review + publish (`/admin/submissions`)

- The page is for superadmins only. The layout 404s anyone else, and each review action re-checks
  with `assertSuperAdmin`.
- It lists open submissions with the extracted fields and poster. For each one you can **edit**,
  **approve** (publish, or save as a draft) or **reject**. Approving is idempotent.
- **Disclaimer and source line:** extraction writes a community-share disclaimer into the editable
  `content`. It also adds an `Original source: {url}` line when there's a source link. Both stay
  visible and editable, and publish as shown. There's no contact email; the source line points at the
  real organizer.
- **Approve** calls `createEventAction`, then `publishSubmissionAction`. That attaches the poster in
  `materializeSubmission` and marks the submission `PUBLISHED`. Any superadmin can approve. The poster
  `Image` stays owned by the author account.

## Environment variables

Server-side only (local `.env` + Vercel). See [`docs/DEPLOYMENT.md`](DEPLOYMENT.md) for the annotated list.

| Var | Purpose |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Bot token from BotFather. |
| `TELEGRAM_WEBHOOK_SECRET` | Secret Telegram echoes back; the webhook verifies it. Must match the value used to register. |
| `TELEGRAM_ALLOWED_SENDER_IDS` | Comma-separated Telegram user ids allowed to submit. Empty means nobody. |
| `SUPERADMIN_USER_IDS` | Comma-separated app user ids that may open `/admin/*`. |
| `POSTER_CATCHER_AUTHOR_USER_ID` | App user the bot attributes captured posters to (and you approve as). |
| `POSTER_CATCHER_PAGE_ID` | The "PL Events" page approved events are hosted by. |
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway key. When missing, extraction is skipped (manual fill). |
| `POSTER_CATCHER_MODEL` | Optional vision model id. Default `google/gemini-2.5-flash-lite`; `google/gemini-2.5-flash` reads dense posters more reliably. |

**Setup:** register the webhook once after deploy: `npm run telegram:webhook -- https://<app-url>`.

## Iterating locally

Two ways to try changes without deploying. Both use **prod data**, because that's where the real
posters, the real bot and the real review queue live.

### `npm run poster:try` — tune the prompt or model (no bot)

Runs your local extraction on real inputs and prints what it found. **It writes nothing:** no row is
saved, no image is stored, and no Telegram message is sent. Edit the prompt or schema in
`poster-extract-run.ts`, run it again, and compare.

```bash
npm run poster:try -- https://www.meetup.com/some-event         # a link
npm run poster:try -- ~/Desktop/poster.jpg --caption "Saturday!"  # a photo, with a caption
npm run poster:try -- <submissionId>                             # an existing submission (read from prod)
npm run poster:try -- <submissionId> --model google/gemini-2.5-flash  # same input, different model
npm run poster:try                                               # your saved test set
```

- **Saved test set:** copy `poster-cases.example.json` to `poster-cases.local.json` (gitignored) and
  list your favorite cases: an Instagram post, a poster photo, a Meetup link, a tricky past
  submission. With no arguments, every case runs, so after each prompt change you see all the results
  together.
- Submission ids come from `/admin/submissions`. For those, the script reads the row from the prod DB
  with a select only.
- `--verbose` also prints the event description and the exact text sent to the model.
- Needs `AI_GATEWAY_API_KEY` (`.env`). Each run is a real model call, so it costs a little.

### `npm run telegram:takeover` — test intake and replies (text the bot)

While it runs, messages to `PLEvents_bot` are handled by **your local code** instead of the live site.
You forward posters from your phone as usual, the bot replies from your local code, and the
submissions land in the real review queue. Press **Ctrl-C** to hand the bot back.

What it does:
1. Checks that the live site accepts your local `TELEGRAM_WEBHOOK_SECRET` (it sends an empty update,
   which the route ignores). Handing back re-registers the bot with that secret, so a mismatch would
   leave the live site rejecting every message. If it doesn't match, it refuses to start.
2. Saves where the bot currently points (`.telegram-takeover.json`).
3. Starts the local server on prod data (`dev:remote`, see [DEPLOYMENT.md](DEPLOYMENT.md#running-local-code-on-prod-data-npm-run-devremote)).
4. Clears the bot's webhook and relays each new message to the local webhook route.

On Ctrl-C it marks the messages it already handled (so the live site doesn't process them again),
waits up to a minute for extractions still running, and re-registers the saved webhook. It hands the
bot back the same way if it crashes, and, skipping the wait, if you close the terminal or the local
server stops.

- **Your branch's migrations must match prod's**, or it refuses to start, before touching the bot.
- The rest of the website is unaffected. Only bot messages move.
- **If the terminal was killed hard,** the bot has no webhook until you run
  `npm run telegram:takeover -- --restore`. Nothing is lost: Telegram holds unsent messages for 24
  hours and delivers them once the webhook is back.

## Known limitations

- **Image types aren't trusted from servers.** Telegram serves photo downloads as
  `application/octet-stream`, and Gemini refuses an image sent with that type ("Unsupported MIME
  type"). Before the fix, every forwarded photo ended up `FAILED`. Now `src/lib/utils/image-type.ts`
  is the one place that names an image's type: a server's header only when it says `image/*`,
  otherwise the sender's declared type or the file extension. Posters stored before the fix still
  have the wrong type in Supabase, but extraction names the type from the URL, so they read fine. An
  image URL with no extension is still at the mercy of its header.
- **Instagram links don't work in practice** (confirmed in live testing, Dec 2026). Anonymous requests
  get only a **center-cropped 640px preview** of a post, and the full image is behind a login.
  Details near the edges (often the venue or time) get cut off. Send a **screenshot** of the post
  instead (it reads date, time and description well), or the linked ticket page (e.g. Eventbrite).
  See Future scope.
- **Screenshots are cropped to the poster.** The model also returns `posterBox`, where the artwork
  sits in the image. After extraction, `poster-crop.ts` cuts that region out and it replaces the
  submission's image (the model already read the full screenshot). It skips the crop when the box
  covers most of the image (a plain poster photo) or is tiny (a misread), and any failure keeps the
  full image. The cheap model's box can be a few percent loose; the full screenshot isn't kept on
  the submission, so a bad crop means resending. `poster:try` saves each crop to `.poster-crops/`
  so you can check.
- **Model quality varies on dense posters.** Flash Lite is cheap and usually right. Try
  `google/gemini-2.5-flash` with `poster:try --model` when it misreads.
- **Solo v1.** One submitter and reviewer. The staging table is the seam for a future multi-user version.

## Future scope

### Apify (or similar) for full-resolution Instagram

The Instagram limitation is Instagram's: a plain server fetch can't get the uncropped image without a
login. An **Apify integration** would close that gap. Its Instagram scrapers run with real sessions
server-side and return a public post's full-resolution `displayUrl` and complete caption.

Sketch (additive, env-gated, with fallback):
- Add an `APIFY_TOKEN` env var.
- When the source host is Instagram, call the actor's run-sync API, download `displayUrl` through the
  existing `downloadImage` path, and feed it to the model.
- If the token is unset or the run fails, fall back to today's OG-image path.

Tradeoffs: it's a **metered paid dependency** (against the keep-it-free goal), adds **latency**, and is
still **scraping**, so it can break. For a solo tool, forwarding a screenshot does the same thing for
free. Apify is only worth it if "forward the IG link and it just works" becomes something you rely on.

### Other deferred work

- **Multi-user.** The sender id is already captured. Add a submitter→account mapping and a shared queue.
- **Supported-tags vocabulary.** Move from free-form tags to a site-wide vocabulary (likely on the
  `Topic` model). Filed as a ticket.
- **Duplicates and retries.** A "possible duplicate" flag in review, and a re-extract action on
  `FAILED` / `NEEDS_FIX` items. `runExtraction` is the seam for the latter.
