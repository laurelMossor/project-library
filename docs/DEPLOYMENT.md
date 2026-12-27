# Deployment Guide

How to ship code + database migrations to production safely.

> **The one rule that bit us before:** migrations do **not** run automatically on
> `git push`. If new code goes live expecting a column that hasn't been migrated
> yet, the app throws 500s — and without alerting, that can sit broken unnoticed.
> The runbook below exists to make that failure impossible to reach by accident.

---

## Release runbook (the safe path)

Follow this order every time. The golden rule: **the schema a build depends on
must exist before that build serves traffic.**

1. **Write & test the migration locally.**
   ```bash
   npm run db:migrate      # creates + applies the migration on the local DB
   npm run validate        # lint, typecheck, unit, e2e, build — must be green
   ```
2. **Keep migrations backward-compatible (expand, then contract).** A deploy is
   safe when the *old* running code tolerates the *new* schema. So:
   - **Additive** (new nullable column, new table, new index — e.g. `emailVerified`,
     `tokenVersion`): safe. Old code ignores it; new code needs it.
   - **Destructive** (drop/rename a column, NOT NULL without a default, data
     backfill): do it in **two** deploys — first add the new shape and migrate
     reads/writes to it, then remove the old shape in a later release once nothing
     uses it. Never drop-and-deploy in one step.
3. **Commit the migration files** (`prisma/migrations/**`) together with the code
   that depends on them, and merge to `main` (CI must be green — see below).
4. **Deploy.** The Vercel build runs `prisma migrate deploy` **before** it
   builds/serves (see "Automated" section below), so the schema is always in place
   first. If you ever deploy outside that pipeline, run the migration **before**
   promoting the new code:
   ```bash
   npm run db:migrate:deploy   # applies pending migrations to prod (.env.production)
   ```
5. **Verify** (next section). Don't assume green = working.

---

## Maintenance mode (destructive cutovers)

`src/proxy.ts` gates the site: `MAINTENANCE_MODE=1` serves a 503 pause page from the edge (no
render, so it holds even mid-migration). `/api` is excluded, so `/api/health` stays reachable.

**Vercel env vars (Production)** — changes take effect only on the **next redeploy**:
- `MAINTENANCE_MODE` — `1` = on, anything else = off.
- `MAINTENANCE_BYPASS_TOKEN` — secret; hit any URL with `?maint_bypass=<token>` to set a cookie
  and browse the real site while the public sees the pause. Practice locally with the same two
  vars in `.env.local`.

### Cutover playbook (destructive migrations)

The gate must already be live on **both `main` and `develop`**. Then:

1. **Back up** (free tier has no PITR). Follow [Local production backup](#local-production-backup).
2. **Clear drift** — if an object already exists in prod: `prisma migrate resolve --applied <name>`.
3. **Pause:** `MAINTENANCE_MODE=1` → redeploy.
4. **Migrate:** `npm run db:migrate:deploy`.
5. **Deploy code:** merge `develop`→`main` (the build's `migrate deploy` is now a no-op); keep the pause on.
6. **Verify** behind the pause via `?maint_bypass=<token>`.
7. **Unpause:** `MAINTENANCE_MODE=0` → redeploy.
8. **Confirm:** `/api/health` ok, `migrate status` clean; keep the backup until confident.

---

## Local production backup

Supabase free tier has no point-in-time recovery, so a dump on this machine is the copy. `DIRECT_URL` in `.env.production` is the session pooler on port **5432** (`*.pooler.supabase.com`). That is the connection that works from here. The direct database host is IPv6-only and failed with P1001. Do not dump through the transaction pooler (`:6543`).

`pg_dump` has to be the same major version as the server (17 as of 2026-10). Homebrew's `postgresql@17` provides it.

```bash
mkdir -p ~/prolib-backups
set -a && source .env.production && set +a
STAMP=$(date +%Y%m%d-%H%M)
pg_dump "$DIRECT_URL" --no-owner --no-privileges -Fc \
  -f "$HOME/prolib-backups/prolib-prod-${STAMP}.dump"
pg_restore --list "$HOME/prolib-backups/prolib-prod-${STAMP}.dump" | grep "TABLE DATA public "
```

The archive is custom format (`-Fc`), about the size of the July 2026 dump plus whatever has landed since. The `grep` line should list the app tables (`users`, `pages`, `posts`, `events`, and the rest). Keep the file until the change you were protecting against is confirmed. These dumps are outside the repo, in `~/prolib-backups/`.

To look at a backup locally, restore only `public` into an empty local database. Do not play the whole archive back onto the live Supabase project. It also contains `auth`, `storage`, and other platform schemas.

```bash
createdb prolib_restore
pg_restore --no-owner --no-privileges -n public \
  -d prolib_restore ~/prolib-backups/prolib-prod-<stamp>.dump
```

## After deploying: verify (don't trust silence)

The week-long outage happened because nothing *told us* it was down. After every
deploy:

- [ ] Load the production site and click through one logged-in flow (e.g. log in,
      open a profile). A blank/500 page here = the deploy is broken; roll back or
      fix-forward now, not later.
- [ ] Check `prisma migrate status` against prod shows **no pending** migrations:
   ```bash
   NODE_ENV=production npx prisma migrate status
   ```
- [ ] Skim the Vercel runtime logs for a burst of 500s right after the deploy.

> Uptime alerting is now automated (see **Monitoring** below), so a broken deploy
> pages you instead of waiting to be discovered — but the manual post-deploy glance
> above is still worth 30 seconds.

---

## Monitoring (uptime + health)

The silent-outage class (site up, but content/DB broken — as on 04/19) is now
covered without any third-party account:

- **Health endpoint — `GET /api/health`** ([src/app/api/health/route.ts](../src/app/api/health/route.ts)).
  Public, uncached. Runs the **real** read paths, not just connectivity: a
  `SELECT 1` gate, then the actual Post/Event collection queries (same selects as
  `/explore`) and a User/auth-data query, plus a required-env presence check.
  Returns `200 {"status":"ok", checks:{…}}` when all pass, `503` otherwise. Because
  it exercises the live schema, a missing/renamed column (the 04/19 failure mode)
  surfaces as a 503 — a bare `SELECT 1` would not have caught it.
  - Deliberately *excluded* (side-effectful/peripheral): real login, sending a test
    email, image storage / map tiles. Add a separate "deep" check later if wanted.

- **Uptime pinger — `.github/workflows/uptime.yml`.** A scheduled GitHub Actions
  job curls `https://theprojectlibrary.com/api/health` every ~15 min (plus manual
  `workflow_dispatch`). If it doesn't get `200` + `"status":"ok"`, the run fails and
  GitHub emails the workflow author.
  - **You must enable the email:** GitHub → Settings → Notifications → Actions →
    email. Without it, a failed run is silent.
  - Caveats: scheduled runs can lag under GitHub load (treat as ~15–30 min
    detection); GitHub auto-disables the schedule after 60 days of repo inactivity.

- **Error tracking (individual 4xx/5xx anomalies)** is *not* wired up yet — see the
  deferred "Anomaly / error reporting for 400s/500s" ticket. Until then, Vercel
  runtime logs capture 500s if you need to dig in.

---

## Automated: `migrate deploy` runs in the build ✅ (implemented)

This removes the "I forgot to run migrations" failure mode entirely — the Vercel
**production** build applies pending migrations before it serves. The `package.json`
build script is now:

```json
{
  "scripts": {
    "build": "prisma generate && npm run build:migrate && next build",
    "build:migrate": "sh -c 'if [ \"$VERCEL_ENV\" = production ]; then npx prisma migrate deploy; else echo \"Skipping migrate deploy (VERCEL_ENV=${VERCEL_ENV:-unset})\"; fi'"
  }
}
```

**Production-only by design.** The guard keys on `VERCEL_ENV` (`production` |
`preview` | `development`) — *not* `NODE_ENV`, which Vercel sets to `production` for
preview builds too. So only production builds run `migrate deploy`; preview/branch and
local builds print a skip line and continue straight to `next build`. This makes it
impossible for a preview build to mutate a database schema — fail-safe by construction,
independent of how each environment's `DATABASE_URL`/`DIRECT_URL` is scoped.

Requires `DIRECT_URL` to be set in the Vercel project env vars (it is). If the
migration fails on a production build, `sh` exits non-zero, the `&&` chain breaks, the
build fails, and the **old** deploy keeps serving — a safe, fail-closed outcome.

Trade-offs:
- Every **production** deploy runs `migrate deploy`. That's exactly what you want for
  additive migrations. For a **destructive** migration, follow the two-deploy
  expand/contract pattern above so an automated apply is still safe.
- **Preview builds do *not* auto-apply migrations.** A schema change reaches a live DB
  only via a deliberate production deploy (or a manual `npm run db:migrate:deploy`). If
  you ever need a preview to exercise a brand-new migration, apply it to that preview's
  DB by hand.

### Keep the auto-migrate? (decision, 2026-07-25)

**Yes.** It's right for **additive** migrations (the common case) and closes the "forgot to
migrate → 500s" gap. Its only hazard — flipping schema mid-build on a **destructive** change —
is handled by the maintenance playbook above (migrate manually first, so the build's
`migrate deploy` is a no-op).

---

## Migration commands

### Development (local database)
```bash
npm run db:migrate          # create + apply a migration locally (.env.development)
```

### Production (remote database)
```bash
npm run db:migrate:deploy   # apply existing migrations only (.env.production)
```

### `prisma migrate dev` vs `prisma migrate deploy`
- **`migrate dev`** — creates new migration files AND applies them to the local
  DB. Development only; **never run against production.**
- **`migrate deploy`** — applies existing migration files, never creates them.
  This is the production-safe command.

---

## Resolving a failed migration (P3009)

If a migration fails in production, you must resolve it before applying new ones.

### 1. Check status
```bash
NODE_ENV=production npx prisma migrate status
```
Shows which migrations are applied, failed, or pending.

### 2. See what actually happened
Inspect whether the migration applied partially, and the error:
```sql
SELECT migration_name, finished_at, applied_steps_count, logs
FROM _prisma_migrations
ORDER BY started_at DESC
LIMIT 5;
```

### 3. Resolve it
- **Failed completely (no tables created)** → mark rolled back, fix the SQL, re-deploy:
  ```bash
  NODE_ENV=production npx prisma migrate resolve --rolled-back <migration_name>
  ```
- **Partially applied** → mark applied, then write a *new* migration for the missing pieces:
  ```bash
  NODE_ENV=production npx prisma migrate resolve --applied <migration_name>
  ```
  ⚠️ Only use `--applied` if you're sure those changes are really in the DB, or you'll get schema drift.

### 4. Verify
```bash
NODE_ENV=production npx prisma migrate status
NODE_ENV=production npx prisma db pull   # what's actually in the DB
```

---

## Rollback plan

1. **Don't panic** — the previous deploy's code is still what's running until the new one is promoted.
2. Read the migration error logs.
3. Fix-forward (new migration) or roll back the failed migration per the section above.
4. Re-run the migration once fixed.

For destructive changes, the expand/contract pattern is the rollback safety net: because the old column/shape still exists, you can revert the code deploy without losing data.

### Events release migrations

- `20261222120000_add_event_end_and_timezone_backfill` — additive. Nullable `eventEndDateTime`; null `eventTimezone` values backfilled to `America/Los_Angeles`. Safe to roll the code forward or back independently of the column.
- `20261223120000_event_cancel_and_event_notices` — additive. `Event.cancelledAt`; `EVENT_UPDATE` / `EVENT_CHANGED` / `EVENT_CANCELLED`; `EVENTS` notification category.
- `20261223130000_event_capacity_and_waitlist` — additive. `Event.capacity`; `RsvpStatus.WAITLIST`; `Rsvp.statusChangedAt` (backfilled from `createdAt`); `SPOT_OPENED`. **Rollback past this migration:** map existing `WAITLIST` rows to `MAYBE` first, or Postgres will refuse to drop the enum value.
- `20261223140000_event_reminders` — additive. `Event.reminderSentAt`; index on `eventDateTime`; `EVENT_REMINDER`.
- `20261223150000_event_hosts` — additive. `EVENT_HOST_ADDED`; backfills an EVENT ADMIN row for every personal event's creator.
- `20261223160000_event_invite_only` — additive. `ContentVisibility.INVITE_ONLY`; `EVENT_INVITED`; `event_invites`.
- `20261223170000_event_invite_only_checks` — CHECKs: profiles and pages are never invite only; posts are invite only only with `eventId`; an event invite has exactly one of `userId`/`email`.

---

## Environment variables

`.env.production` must define both connection strings:
```bash
DIRECT_URL="postgresql://postgres:password@host:5432/dbname"   # direct — used for migrations
DATABASE_URL="postgresql://postgres:password@host:5432/dbname" # pooled — used by the app at runtime
```
`prisma.config.ts` uses **`DIRECT_URL`** for migrations, so it must be set wherever you run `migrate deploy`.

### Poster Catcher (Telegram event ingestion)

Set locally (`.env` / `.env.local`) and in Vercel. All are server-side (no `NEXT_PUBLIC_`).

```bash
TELEGRAM_BOT_TOKEN="123456:ABC..."          # from BotFather (bot: PLEvents_bot)
TELEGRAM_WEBHOOK_SECRET="<random-string>"   # echoed back by Telegram; verified by the webhook route
TELEGRAM_ALLOWED_SENDER_IDS="111111111"     # comma-separated Telegram user ids allowed to submit
SUPERADMIN_USER_IDS="<user-id>"             # comma-separated app user ids that can open /admin/*
POSTER_CATCHER_AUTHOR_USER_ID="<user-id>"   # app user the bot attributes captured posters to
POSTER_CATCHER_PAGE_ID="<page-id>"          # the "PL Events" page approved events are hosted by
AI_GATEWAY_API_KEY="<vercel-ai-gateway-key>" # extraction is skipped (NEEDS_FIX) when unset
POSTER_CATCHER_MODEL="google/gemini-2.5-flash-lite" # optional; vision-capable model id (default shown)
```

- Find your Telegram sender id by forwarding any message to `@userinfobot`, or read it from the first webhook log.
- After deploy, register the webhook once: `npm run telegram:webhook -- https://<your-app-url>`.
- `POSTER_CATCHER_AUTHOR_USER_ID` should match the account you're logged in as when approving, because attaching the poster to a new event requires owning the image.

### Running local code on prod data (`npm run dev:remote`)

`npm run dev:remote` starts `next dev` with `.env.production` loaded first, so the local code reads and writes the **prod** DB and Supabase storage. (`next dev` on its own always reads `.env.development`, but it never overwrites a variable that's already set.) It prints a banner with the DB host.

- **Refuses to start unless this branch's migrations exactly match prod's** `_prisma_migrations`, in both directions. Run it from a branch that matches what's deployed.
- **Email is off by default, both kinds.** Direct mail (password resets, verification) is logged to the terminal, not sent. Notification emails aren't queued either (`EMAIL_OUTBOX_DISABLED=1`), because prod's flush would send anything that lands in the outbox. In-app notifications still appear, since they're ordinary data. `npm run dev:remote -- --email` turns both back on, so real users get mail.
- Maintenance mode and the dev-only secrets (signup bypass, Notion) are blanked.
- Closing the terminal stops the server too (it would otherwise keep running on prod data in the background).
- Everything you click changes real data. `npm run telegram:takeover` uses the same server; see [`POSTER_CATCHER.md`](POSTER_CATCHER.md#iterating-locally).

---

## Pre-deploy checklist

- [ ] Migration tested locally (`npm run db:migrate`)
- [ ] `npm run validate` green locally **and** CI green on the PR
- [ ] Migration is additive — or, if destructive, split into expand/contract deploys
- [ ] Migration files (`prisma/migrations/`) committed with the dependent code
- [ ] `.env.production` has correct `DIRECT_URL` + `DATABASE_URL`
- [ ] Production database backed up (if it holds real data)
- [ ] Plan to verify after deploy (load the site, check `migrate status`, skim logs)
