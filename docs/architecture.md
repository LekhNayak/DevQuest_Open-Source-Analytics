# Architecture

[Back to README](../README.md)

## Layout

```
packages/
  backend/                Express API and BullMQ workers (TypeScript, CommonJS)
    src/index.ts          API entry: middleware, routes, /api/health
    src/worker.ts         Worker process entry
    src/routes/           One router per /api/<prefix>
    src/services/         Business logic: sync, scoring, stats, GitHub client, OAuth
    src/workers/          Queue processors and GitHub error handling
    src/serverless/       Drain mode for Vercel: queue drains, their triggers, mode switch
    src/queues/           Queue definitions and enqueue helpers
    src/config/scoring.ts Points table and scoring thresholds
    src/db/migrations/    Plain SQL migrations, applied in file name order
  frontend/               React SPA (Vite, TypeScript)
    src/pages/            Home, Login, AuthCallback, Onboarding, Dashboard, Repo, Issue, Leaderboard, Profile
    src/api/              Axios client per backend area
lambda/sonar_scan.py      Stand-alone SonarCloud scan script (not called by the app)
```

## Processes

| Process | Command | Does |
|---|---|---|
| API | `node dist/index.js` | Serves `/api/*`, verifies webhooks, enqueues jobs. Never calls GitHub for sync work. |
| Worker | `node dist/worker.js` | Runs the three queue workers and registers the maintenance schedules. Drains in-flight jobs on SIGTERM (30 s limit). |
| nginx | frontend image | Serves the built SPA and proxies `/api` to the API container. |

On Vercel there is no worker process: the API runs in drain mode and processes the queues itself after enqueues, on a request tick and from a daily cron. See [Deployment](deployment.md#how-jobs-run-without-a-worker).

Both Node processes exit on an uncaught exception and rely on the Docker restart policy (or nodemon in development). Unhandled promise rejections are logged and do not exit.

## Queues

All queues use 5 attempts with exponential backoff starting at 30 s. Repo and user jobs are deduplicated by id, so a second request for the same repo or user while one is queued is dropped.

| Queue | Job | Concurrency | Work |
|---|---|---|---|
| `repo-sync` | `sync-repo` | 2 | Repo metadata and issues (fatal on failure), then languages, contributors and README (best effort). New or changed open issues are scored for difficulty. A failure is stored in `repos.issues_last_error` and shown on the repo page and in `/api/health`. See [Issue sync](#issue-sync). |
| `user-sync` | `sync-user-contributions` | 4 | Searches the user's merged PRs, scores them and writes `contributions`. See the sync diagram in the README. |
| `maintenance` | see below | 1 | Scheduled fan-outs and housekeeping. |

Scheduled maintenance jobs, registered idempotently on every worker start (in drain mode, on the first drain of each function instance, without `heartbeat`):

| Job | Schedule | Work |
|---|---|---|
| `heartbeat` | every 30 s | Writes `worker:heartbeat` to Redis (90 s TTL), read by `/api/health`. |
| `fanout-user-syncs` | every 5 min | Queues up to 200 accounts whose `next_sync_at` has passed and whose token is active, with 0 to 60 s of jitter (none in drain mode). |
| `fanout-repo-syncs` | every 15 min | Queues up to 100 repos: featured or watched repos older than 1 hour, repos viewed in the last 14 days older than 24 hours, and repos part-way through a full issue pass (older than 10 minutes). |
| `reconcile-nightly` | 03:00 UTC | Queues a `reconcile` sync for every connected account, spaced 2 s apart. A reconcile re-scans at least the last 30 days. |
| `recompute-scores` | manual | Re-scores stored contributions whose `scoring_version` is behind `SCORING.version`, without calling GitHub. Trigger with `maintenanceQueue.add('recompute-scores', {})`. |

### Issue sync

Issues are read through GitHub's GraphQL API, which returns issues only. The REST issues endpoint mixes in pull requests, and on busy repos most of a page was PRs. Each `sync-repo` run does four passes (`services/issueService.ts`):

1. **Beginner pass**: every open issue with a beginner label (`good first issue` and similar), so a new repo shows them on its first sync.
2. **Full pass**: all open issues, newest first, `MAX_BACKFILL_PAGES_PER_RUN` pages of 100 per run. The cursor is saved in `repos.issues_backfill_cursor`, so a large repo is read over several runs. GitHub's exact open-issue count is saved in `repos.github_open_issues`. A new full pass starts `ISSUE_FULL_PASS_HOURS` after the last one finished.
3. **Incremental pass**: issues updated since the last sync, open and closed, so edits and closures show up between full passes.
4. **Reconcile**: when a full pass finishes, open rows it never saw (`issues.last_seen_open_at` older than the pass start) are marked closed. It refuses to close more than 20 rows if that is also more than half the repo's open rows, and logs a warning instead.

### GitHub errors in jobs

`workers/errorHandling.ts` maps GitHub failures onto BullMQ:

- **Rate limit on the server token**: the whole queue pauses until the reset time, and the job goes back to the queue without using an attempt.
- **Rate limit on a user's token**: only that job is delayed until the reset.
- **404 or bad credentials**: the job fails permanently.
- **Anything else**: normal retry with backoff.

During a user sync, a rejected user token is marked `invalid` and the sync continues on the server token. Failed syncs set `sync_state = 'error'` and try again 30 minutes later.

## Sign-in

Email sign-up stores an `scrypt` hash with a random salt. GitHub sign-in uses OAuth with a signed `state` and a nonce cookie, and the session JWT never appears in a URL:

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant G as GitHub
  participant R as Redis
  B->>A: GET /api/auth/github/login
  A-->>B: 302 to GitHub, signed state + nonce cookie
  B->>G: Authorize (scope read:user)
  G-->>B: 302 to /api/auth/github/callback?code&state
  B->>A: callback with nonce cookie
  A->>A: verify state signature and nonce
  A->>G: exchange code for token, fetch profile
  A->>R: store one-time code (60 s)
  A-->>B: 302 to /auth/callback?code=...
  B->>A: POST /api/auth/github/exchange
  A->>R: GET and DEL code atomically
  A-->>B: session JWT (7 days)
```

Any failure redirects to `/login?github=error&reason=<code>`. Connecting GitHub to an existing email account uses the same callback with `purpose: 'connect'` and lands on `/dashboard?github=connected`, then queues a priority user sync. GitHub tokens are stored AES-256-GCM encrypted in `github_accounts`, a separate table so a `SELECT *` on `users` can never return them.

## Webhooks

`POST /api/webhooks` is mounted before the JSON body parser and the general rate limiter, because the HMAC signature covers the raw bytes.

| Event | Effect |
|---|---|
| `ping` | Logged. |
| `push` | Queues a repo sync for a catalog repo. |
| `issues` (opened, edited, closed, reopened) | Upserts the issue directly. |
| `pull_request` (closed and merged) | Queues a user sync for the PR author if they are a connected user (30 s delay for GitHub's search index), and a repo sync. |

## Data model

| Table | Holds |
|---|---|
| `users` | Email, password hash, college profile (name, UID, branch, year), GitHub id and login, last seen. |
| `github_accounts` | One verified GitHub identity per user: encrypted token, token status, sync watermark, sync state, next sync time. |
| `repos`, `repo_languages`, `repo_contributors` | The catalog and its sync state. |
| `issues` | GitHub issues of catalog repos with difficulty score and label. |
| `watched_repos` | Repos a user follows. |
| `hint_requests` | Hint levels each user unlocked, with the text. |
| `contributions` | One row per merged PR per user: PR and repo facts, status, base and bonus points. `points` is a generated column, so it cannot disagree with the status. This table is the only source for stats and leaderboards. |
| `groups`, `group_members` | The college, its 3 branch, 4 year and 12 branch-year subgroups, and (in future) rooms. |
| `leaderboard_scores` | Legacy manual claims. Copied into `contributions` by migration 016; no longer read. |

| Migration | Change |
|---|---|
| 001 to 008 | Users, repos, languages, contributors, issues, hint requests, leaderboard scores, watched repos |
| 009 | `repos.github_issues_synced_at` |
| 010 | `pr_url` on legacy leaderboard scores |
| 011 | Email and password columns; GitHub columns become nullable |
| 012 | All timestamps to `TIMESTAMPTZ`, plus stats indexes |
| 013 | Per-repo sync bookkeeping |
| 014 | `github_accounts`; unique GitHub usernames |
| 015 | Groups and memberships, seeded with the college subgroups |
| 016 | `contributions`, backfilled from legacy claims |
| 017 | Issue sync state: `repos.github_open_issues`, the full-pass cursor and times, the last sync error; `issues.last_seen_open_at` |

## Caching

| Data | Where | Lifetime |
|---|---|---|
| Stats and leaderboards | Redis, keyed by a stats version | 60 seconds; every sync or membership change bumps the version |
| AI hints | Redis and `hint_requests` | 7 days in Redis; the database copy is reused for every user |
| GitHub search results | Redis | 10 minutes |
| `/api/meta` | HTTP `Cache-Control` | 5 minutes |
