# DevQuest — Project Context

> Last updated: 2026-04-28

---

## What is DevQuest?

DevQuest is a full-stack web platform that helps developers discover open-source repositories and find beginner-friendly issues to contribute to. It surfaces GitHub Issues scored by difficulty so contributors can filter by skill level. It also runs SonarQube code-quality scans and shows those results alongside the GitHub issues.

The app is built as an **npm workspaces monorepo** with two packages:
- `packages/backend` — Node.js / Express / TypeScript REST API
- `packages/frontend` — React / Vite / TanStack Query / Tailwind CSS SPA

---

## Tech Stack

| Layer        | Technology                                                        |
|--------------|-------------------------------------------------------------------|
| Backend      | Node.js 18+, Express, TypeScript, Passport.js (GitHub OAuth)     |
| Database     | Neon PostgreSQL (cloud, auto-pauses on free tier)                 |
| Cache / Queue| Redis (ioredis), BullMQ for background jobs                       |
| Frontend     | React 18, Vite, TanStack Query v5, Tailwind CSS, lucide-react     |
| Code quality | SonarQube (self-hosted or cloud API)                              |
| Auth         | GitHub OAuth 2.0 → JWT (no sessions)                              |
| HTTP logging | Morgan with custom format matching the app logger style           |

---

## Repository Structure

```
/
├── package.json                  # Workspace root (npm workspaces)
├── .env                          # Secrets: DB, Redis, GitHub, SonarQube, JWT
├── Context.md                    # This file
└── packages/
    ├── backend/
    │   ├── src/
    │   │   ├── index.ts          # Express app entry — middleware, routes, server start
    │   │   ├── auth/
    │   │   │   ├── passport.ts   # GitHub OAuth strategy (upserts user on login)
    │   │   │   ├── jwt.ts        # JWT sign/verify helpers
    │   │   │   └── middleware.ts # authenticateJWT — protects routes
    │   │   ├── db/
    │   │   │   ├── client.ts     # pg Pool singleton
    │   │   │   ├── migrate.ts    # Runs all /migrations/*.sql files in order
    │   │   │   ├── seed.ts       # Optional seed data
    │   │   │   └── migrations/
    │   │   │       ├── 001_users.sql
    │   │   │       ├── 002_repos.sql
    │   │   │       ├── 003_repo_languages.sql
    │   │   │       ├── 004_repo_contributors.sql
    │   │   │       ├── 005_issues.sql
    │   │   │       ├── 006_hint_requests.sql
    │   │   │       ├── 007_leaderboard_scores.sql
    │   │   │       ├── 008_watched_repos.sql
    │   │   │       └── 009_repo_github_sync.sql  # Adds github_issues_synced_at column
    │   │   ├── lib/
    │   │   │   ├── logger.ts     # Colour-coded console logger (SERVER/HTTP/GITHUB/QUEUE…)
    │   │   │   └── redis.ts      # ioredis singleton with lazy connect
    │   │   ├── middleware/
    │   │   │   └── rateLimiter.ts
    │   │   ├── queues/
    │   │   │   └── repoSyncQueue.ts  # BullMQ queue + worker for background jobs
    │   │   ├── routes/
    │   │   │   ├── auth.ts           # /api/auth — GitHub OAuth + JWT
    │   │   │   ├── onboarding.ts     # /api/onboarding
    │   │   │   ├── repos.ts          # /api/repos — list, search, get, issues, scan, watch
    │   │   │   ├── issues.ts         # /api/issues — global issue queries
    │   │   │   ├── hints.ts          # /api/hints — AI hint generation
    │   │   │   ├── leaderboard.ts    # /api/leaderboard
    │   │   │   └── webhooks.ts       # /api/webhooks — GitHub push + issues events
    │   │   ├── services/
    │   │   │   ├── githubService.ts  # GitHub API wrapper with Redis cache
    │   │   │   ├── issueService.ts   # Issue sync logic (full, partial, incremental, webhook)
    │   │   │   ├── scoringService.ts # Difficulty scoring: complexity + churn + type + LOC
    │   │   │   ├── repoService.ts    # upsertRepo helper
    │   │   │   ├── sonarqubeService.ts
    │   │   │   ├── hintService.ts    # AI-powered hints (Groq)
    │   │   │   └── leaderboardService.ts
    │   │   ├── types/
    │   │   │   ├── db.ts
    │   │   │   └── express.d.ts      # Extends Express.User with our user shape
    │   │   └── utils/
    │   │       └── webhookVerifier.ts # HMAC-SHA256 GitHub webhook signature check
    │   ├── tsconfig.json
    │   ├── nodemon.json
    │   └── .eslintrc.json
    └── frontend/
        ├── src/
        │   ├── main.tsx
        │   ├── App.tsx               # Routes: /, /repos/:owner/:name, /issues/:id, …
        │   ├── api/
        │   │   ├── client.ts         # Axios instance (base URL + auth header)
        │   │   ├── repos.ts          # listRepos, searchRepos, getRepo, getRepoIssues, triggerScan
        │   │   ├── auth.ts
        │   │   ├── hints.ts
        │   │   └── leaderboard.ts
        │   ├── pages/
        │   │   ├── HomePage.tsx      # Browse + search repos, language filter, sort
        │   │   ├── RepoPage.tsx      # Repo detail: GitHub Issues tab, SonarQube tab, Contributors tab
        │   │   ├── IssuePage.tsx     # Single issue detail + AI hint
        │   │   ├── DashboardPage.tsx # User dashboard + watched repos
        │   │   ├── LeaderboardPage.tsx
        │   │   ├── LoginPage.tsx
        │   │   ├── OnboardingPage.tsx
        │   │   └── ProfilePage.tsx
        │   ├── components/
        │   │   ├── layout/           # Navbar, Footer, PageLayout
        │   │   └── ui/               # Button, Badge, Card, IssueRow, RepoCard, DifficultyBadge, …
        │   ├── hooks/
        │   │   ├── useAuth.ts
        │   │   └── useDebounce.ts
        │   ├── stores/
        │   │   └── authStore.ts      # Zustand auth store
        │   └── types/
        │       └── index.ts
        ├── vite.config.ts
        ├── tsconfig.json
        └── .eslintrc.json
```

---

## Database Schema (key tables)

### `repos`
| Column                    | Type      | Notes                                        |
|---------------------------|-----------|----------------------------------------------|
| id                        | UUID PK   |                                              |
| github_id                 | BIGINT    | Unique GitHub repo ID                        |
| owner / name / full_name  | VARCHAR   |                                              |
| stars, forks, watchers    | INT       |                                              |
| open_issues_count         | INT       | From GitHub (includes PRs — don't rely on it)|
| language, topics          | VARCHAR / TEXT[] |                                        |
| sonarqube_cache_valid     | BOOLEAN   | FALSE until scan completes                   |
| sonarqube_last_scanned_at | TIMESTAMP |                                              |
| github_issues_synced_at   | TIMESTAMP | NULL=never synced, set=pages 1-2 done        |

### `issues`
| Column              | Type                          | Notes                                 |
|---------------------|-------------------------------|---------------------------------------|
| id                  | UUID PK                       |                                       |
| repo_id             | UUID FK → repos               |                                       |
| source              | ENUM('github','sonarqube')    |                                       |
| external_id         | VARCHAR                       | GitHub issue number or SonarQube key  |
| state               | ENUM('open','closed')         |                                       |
| labels / assignees  | JSONB                         |                                       |
| difficulty_score    | NUMERIC(5,2)                  | 0–100, computed by scoringService     |
| difficulty_label    | ENUM('easy','medium','hard','expert') |                               |
| complexity_score    | NUMERIC                       | 0–40 component                        |
| churn_score         | NUMERIC                       | 0–30 component                        |
| loc_affected        | INT                           | 0–10 component                        |

UNIQUE constraint on `(repo_id, source, external_id)` — upsert-safe.

---

## API Routes

All routes are mounted under `/api`. Auth uses JWT (`Authorization: Bearer <token>`).

| Method | Path                                  | Auth | Description                                              |
|--------|---------------------------------------|------|----------------------------------------------------------|
| GET    | /api/health                           | —    | DB + Redis connectivity check                            |
| GET    | /api/auth/github                      | —    | Start GitHub OAuth flow                                  |
| GET    | /api/auth/github/callback             | —    | OAuth callback → returns JWT                             |
| GET    | /api/repos                            | —    | List synced repos (filter by language, paginated)        |
| GET    | /api/repos/search?q=                  | —    | Live GitHub search (Redis-cached 10 min)                 |
| GET    | /api/repos/watched                    | JWT  | User's watched repos                                     |
| POST   | /api/repos/watch                      | JWT  | Watch a repo                                             |
| DELETE | /api/repos/watch/:repoId              | JWT  | Unwatch a repo                                           |
| GET    | /api/repos/:owner/:repo               | —    | Get repo detail (syncs from GitHub if not in DB)         |
| GET    | /api/repos/:owner/:repo/issues        | —    | List issues (filter: source, difficulty, page, limit)    |
| POST   | /api/repos/:owner/:repo/scan          | —    | Trigger SonarQube scan (returns cached if valid)         |
| GET    | /api/repos/:owner/:repo/contributors  | —    | List contributors                                        |
| GET    | /api/repos/:owner/:repo/activity      | —    | Weekly commit activity (Redis-cached 1 hr)               |
| POST   | /api/webhooks                         | sig  | GitHub webhook receiver (push + issues events)           |

---

## GitHub Issues Sync Architecture

This was the most complex part to get right. Here is the current design:

### Three-state sync logic (per repo, triggered on `GET /api/repos/:owner/:repo/issues?source=github`)

```
dbCount = 0  (never synced)
  → Fetch pages 1-2 from GitHub inline (user sees issues immediately)
  → Set github_issues_synced_at = NOW()  (partial marker)
  → Queue BullMQ job: sync-github-remaining  (pages 3+ survive restarts)

dbCount > 0 AND github_issues_synced_at IS NULL  (partial, background job not done)
  → Re-queue sync-github-remaining (BullMQ deduplicates by jobId — safe to call repeatedly)

dbCount > 0 AND github_issues_synced_at IS NOT NULL  (fully synced)
  → Run syncRepoIssuesSince(since=github_issues_synced_at) in background
  → Fetches only issues updated after last sync using GitHub ?since= param
```

### Why BullMQ instead of raw background promises?

Raw `.catch(() => undefined)` background promises die when nodemon restarts the process during development. Before the fix, this meant `github_issues_synced_at` was never set (the background job never finished), so every page reload re-ran pages 1-2 and never fetched pages 3+. BullMQ persists jobs in Redis and the worker picks them up even after a restart.

### GitHub API quirk: open_issues_count includes PRs

The number shown on the GitHub repo page (`open_issues_count`) includes pull requests. The `/repos/:owner/:repo/issues` endpoint also returns PRs unless filtered. The code filters them out with `!i.pull_request`. This means the DB issue count will always be lower than the displayed open_issues_count — this is correct, not a bug.

### Issue scoring (scoringService.ts)

Difficulty score = `complexity (0–40)` + `churn (0–30)` + `issue_type (0–20)` + `loc (0–10)` = max 100.

- **Complexity**: For GitHub issues — based on label names (good first issue=5, bug=20, etc.). For SonarQube — based on severity (INFO=5 → BLOCKER=40).
- **Churn**: Looks up commit history for files mentioned in the issue body (or sonarqube_file). More commits = higher churn = harder.
- **Issue type**: Security > Bug > Enhancement > Good First Issue.
- **LOC**: Body length (GitHub) or sonarqube_line number.

Labels: ≤25=easy, ≤50=medium, ≤75=hard, >75=expert.

---

## BullMQ Jobs

Queue name: `repo-sync`. Worker concurrency: 2.

| Job name                | Data                              | What it does                                           |
|-------------------------|-----------------------------------|--------------------------------------------------------|
| `sync-issues`           | `{ repoId, owner, name }`         | Full sync: all pages, then sets github_issues_synced_at|
| `sync-github-remaining` | `{ repoId, owner, name }`         | Pages 3+ only, then sets github_issues_synced_at       |
| `invalidate-sonarqube`  | `{ repoId, fullName }`            | Sets sonarqube_cache_valid = FALSE                     |

BullMQ uses `jobId` for deduplication — adding the same jobId twice is a no-op if the job is already queued/running.

---

## GitHub Webhooks

Endpoint: `POST /api/webhooks`

- Verifies `X-Hub-Signature-256` HMAC header before processing.
- **ping**: responds with pong.
- **push**: queues `sync-issues` + `invalidate-sonarqube` for the repo.
- **issues** (opened/edited/closed/reopened): maps the payload to a `MappedIssue`, scores it, and upserts the single issue directly — no full re-sync needed.
- Everything else: acknowledged and ignored.

---

## Frontend Pages

### HomePage (`/`)
- **Browse mode**: lists repos from DB, sorted client-side by stars/forks/issues/updated.
- **Language filter pills**: All, JavaScript, TypeScript, Python, Go, Rust, Java, C++, Ruby, PHP, C — passed as `?language=` to the API.
- **Search mode**: live GitHub search via `/api/repos/search?q=` (debounced). Filters hidden in search mode.

### RepoPage (`/repos/:owner/:name`)
- Fetches repo metadata + languages + contributors from `/api/repos/:owner/:name`.
- Three tabs:
  - **GitHub Issues** (default): paginated list of open GitHub issues from DB, 15 per page.
  - **SonarQube**: difficulty filter pills + paginated SonarQube issues. Shows "Run a scan" empty state if none.
  - **Contributors**: list with avatar, username, commit count.
- Issue count badge on the GitHub Issues tab shows total from pagination.
- Two independent TanStack Query queries (different queryKeys) so tab switches don't re-fetch unnecessarily.

### IssuePage (`/issues/:id`)
- Single issue detail + AI hint button (calls `/api/hints`).

---

## Logger Format

`packages/backend/src/lib/logger.ts` exports a `log` object with colour-coded methods:

```
12:07:52 [SERVER] Listening on http://localhost:3000
12:07:53 [HTTP]   GET /api/repos 200 12ms
12:07:54 [GITHUB] tailwindlabs/tailwindcss — background sync complete (220 issues stored)
12:07:55 [QUEUE]  sync-github-remaining job complete
12:07:56 [DB]     Connected to Neon PostgreSQL
12:07:57 [REDIS]  Connecting to redis://localhost:6379
12:07:58 [WARN]   WEBHOOK | GITHUB_WEBHOOK_SECRET not set
12:07:59 [ERROR]  REPOS | Internal server error
```

Morgan is configured as a custom function that calls `log.http()` to match this format instead of printing raw Combined/Dev format.

---

## Environment Variables (`.env` at repo root)

```
# Database
DATABASE_URL=postgresql://...

# Redis
REDIS_URL=redis://localhost:6379

# GitHub OAuth (for user login)
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

# GitHub API (for repo/issue data)
GITHUB_API_TOKEN=

# GitHub Webhooks
GITHUB_WEBHOOK_SECRET=

# SonarQube
SONARQUBE_URL=
SONARQUBE_TOKEN=

# JWT
JWT_SECRET=
JWT_EXPIRES_IN=7d

# App
PORT=3000
CLIENT_URL=http://localhost:5173
API_URL=http://localhost:3000
NODE_ENV=development

# Optional
COLLEGE_NAME=
```

---

## Dev Commands

```bash
# Root — runs both packages concurrently
npm run dev

# Individual
npm run dev:backend
npm run dev:frontend

# Run DB migrations
npm run migrate --workspace=packages/backend

# Lint
npm run lint
```

Backend runs on port **3000**, frontend on port **5173** (Vite default).

---

## Known Issues / Quirks

1. **Redis 5.x BullMQ warning**: BullMQ logs a compatibility warning with Redis 5.x. It still works but Redis 6+ is recommended.
2. **open_issues_count inflated**: GitHub's count includes PRs. The DB count of non-PR issues will be lower — this is expected.
3. **Neon auto-pause**: The free-tier Neon DB pauses after inactivity. First request after a pause has a cold-start delay (~1–2s).
4. **ESLint type-aware rules disabled**: `@typescript-eslint/no-floating-promises` and similar rules are turned off because `project: tsconfig.json` in parserOptions causes "Cannot read file" errors for files outside the tsconfig include. Type-aware linting would require fixing the tsconfig includes.
5. **SonarQube scan is synchronous**: The `/api/repos/:owner/:repo/scan` endpoint polls SonarQube until the scan finishes (2s intervals). For large repos this can be slow. A future improvement would be to make this async with a job queue.

---

## What Has Been Built (Completed Features)

- [x] GitHub OAuth login + JWT auth
- [x] Repo browsing (list from DB, search via GitHub API)
- [x] Language filter pills + sort options on home page
- [x] Repo detail page (stats, language bar, contributors)
- [x] GitHub Issues tab with full paginated display
- [x] SonarQube Issues tab with difficulty filter
- [x] Contributors tab
- [x] Issue difficulty scoring (complexity + churn + type + LOC)
- [x] Three-phase GitHub issues sync (inline pages 1-2 → BullMQ pages 3+ → incremental `?since=`)
- [x] Webhook handler for push events (invalidate SonarQube cache + re-sync issues)
- [x] Webhook handler for issue events (single-issue upsert, no full re-sync)
- [x] BullMQ background job queue (Redis-backed, survives restarts)
- [x] Redis caching on all GitHub API calls (per-endpoint TTLs)
- [x] Rate limit tracking + RateLimitError surfaced to clients
- [x] Custom Morgan HTTP logger matching app logger format
- [x] Watched repos (add/remove/list)
- [x] Leaderboard
- [x] AI hints via Groq API
- [x] Health check endpoint (`/api/health`)

---

## What Is Planned / Could Be Next

- [ ] **SonarQube async scan**: Queue the scan as a BullMQ job, return a job ID, poll from frontend — avoids the long synchronous wait on the endpoint.
- [ ] **More issue filters on GitHub tab**: filter by label name, author, assignee.
- [ ] **User onboarding flow**: skill level selection so the home page defaults to matching difficulty.
- [ ] **Repo activity chart**: weekly commit activity graph on the repo page (endpoint already exists at `/api/repos/:owner/:repo/activity`).
- [ ] **Dashboard watched repo sync**: auto-sync issues for all watched repos on dashboard load.
- [ ] **Notification system**: alert user when a watched repo gets a new easy issue.
- [ ] **Search within a repo's issues**: full-text search on the GitHub Issues tab.
- [ ] **Redis 6 upgrade**: fix BullMQ compatibility warning.
- [ ] **Type-aware ESLint**: fix tsconfig includes so `no-floating-promises` and similar rules can be re-enabled.
- [ ] **Deployment**: containerise with Docker Compose (backend + Redis), deploy frontend to Vercel or Cloudflare Pages.
