# API reference

[Back to README](../README.md)

Every route is under `/api`. Responses share one envelope:

```json
{ "success": true, "data": { }, "error": null }
```

Failures set `success: false`, an `error` message, and sometimes a machine-readable `code`. Unknown `/api` paths return `404` with the same envelope.

**Auth** column: **JWT** means `Authorization: Bearer <token>` is required; **optional** means a valid token adds viewer-specific fields (such as `me` or `watched`); **none** means public.

## Rate limits

| Scope | Limit | Key |
|---|---|---|
| All `/api` routes except webhooks | 200 per 15 min | IP |
| `POST /auth/register`, `/auth/login`, `/auth/github/exchange` | 10 per 15 min | IP |
| `GET /auth/github/login`, `POST /auth/github/connect` | 30 per 15 min | IP |
| `POST /hints/*` | 30 per hour | user |
| `POST /me/sync` | 1 per 2 min | user |
| `POST /repos/:owner/:repo/refresh` | 1 per 5 min | repo |

## Health and metadata

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | none | Database and Redis status, worker heartbeat (`up`, `stale`, `unknown`, or `serverless` with `lastDrainAt` in drain mode), college name. `503` when the database or Redis is down. |
| GET | `/cron/drain` | `Authorization: Bearer $CRON_SECRET` | Called by the Vercel cron. Runs a queue drain and returns `{ ran, jobs, ms }`; `ran: false` when another drain holds the lock. `401` without the secret. |
| GET | `/meta` | none | Point table, scoring thresholds, college name and slug. Cached 5 minutes. |

## Auth

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/auth/register` | none | `{ email, password }` (8+ characters). Returns `{ token, user, profileComplete }`. `409` if the email exists. |
| POST | `/auth/login` | none | `{ email, password }`. Returns `{ token, user, profileComplete }`. |
| GET | `/auth/me` | JWT | Current user, including the `github` block (connected, login, token status, sync state). |
| POST | `/auth/logout` | none | No-op; the client discards the token. |
| GET | `/auth/github/login` | none | Browser navigation. Redirects to GitHub to sign in. |
| GET | `/auth/github/callback` | none | GitHub's redirect target. Redirects to the frontend. |
| POST | `/auth/github/exchange` | none | `{ code }` from `/auth/callback`. Returns `{ token, user }`. Codes are single use and expire after 60 s. |
| POST | `/auth/github/connect` | JWT | Returns `{ url }` to link GitHub to the signed-in account. |
| DELETE | `/auth/github` | JWT | Unlinks GitHub. |

## Onboarding

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/onboarding/complete` | JWT | `{ fullName, uid, branch, year }`. `branch` is `CE`, `CSE` or `EXTC`; `year` is `FE`, `SE`, `TE` or `BE`. Joins the college groups and returns `{ token, user }`. `409` if the UID is taken. |
| GET | `/onboarding/status` | JWT | Whether the profile is complete. |

## Repositories

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/repos` | none | Catalog. `language`, `sort` (`stars`, `updated`, `issues`), `page`, `limit` (max 50). |
| GET | `/repos/search` | none | GitHub repository search. `q` (required), `language`, `page`. Catalog hits carry `inCatalog: true`. |
| GET | `/repos/watched` | JWT | The user's watched repos. |
| POST | `/repos/watch` | JWT | `{ owner, repo }`. The repo must already be in the catalog. |
| DELETE | `/repos/watch/:repoId` | JWT | Stop watching. |
| GET | `/repos/:owner/:repo` | optional | Repo with languages, contributors, sync state and `watched`. Adds the repo to the catalog on first view (one GitHub call) and queues a sync when stale. |
| GET | `/repos/:owner/:repo/issues` | none | GitHub issues. `state` (`open`, `closed`, `all`), `difficulty`, `labels` (comma separated, all must match), `page`, `limit` (max 100). |
| GET | `/repos/:owner/:repo/contributors` | none | GitHub contributors as last synced by the worker (database only). |
| GET | `/repos/:owner/:repo/stats` | none | DevQuest members' merged PRs and points in this repo. |
| GET | `/repos/:owner/:repo/activity` | none | Weekly commit activity for the past year, from GitHub, cached 1 hour. |
| POST | `/repos/:owner/:repo/refresh` | JWT | Queue a sync now. |

## Issues and hints

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/issues` | none | Open issues across the catalog. `difficulty`, `language`, `repo` (`owner/name`), `labels` (comma separated, any may match), `label` (substring), `beginner=true` (good first issue and similar labels), `unassigned=true`, `sort` (`recommended`, `newest`, `easiest`, `discussed`), `page`, `limit` (max 100). Each issue carries `repo_full_name` and `is_beginner`. |
| GET | `/issues/facets` | none | What `/issues` can filter by: top labels with colour and open-issue count (`labels`, max 100, default 30), languages, repos, and totals (`open`, `beginner`, `unassigned`, `repos`). |
| GET | `/issues/:id` | none | One issue by UUID, with its repo and the member whose merged PR closed it, if any. |
| POST | `/hints/:issueId/1` | JWT | Level 1 hint. |
| POST | `/hints/:issueId/2` | JWT | Level 2 hint. Requires level 1 first. |
| POST | `/hints/:issueId/3` | JWT | Level 3 hint. Requires level 2 first. |

Hint responses are `{ hintLevel, text, cached }`.

## Leaderboards and groups

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/leaderboard` | optional | `group` (slug, default `college`), `period` (`week`, `month`, `all`), `page`, `limit` (max 100). Includes `me` for a signed-in viewer. |
| GET | `/leaderboard/my-rank` | JWT | The user's ranks (older response shape). |
| GET | `/leaderboard/overall`, `/branch/:branch`, `/year/:year`, `/branch/:branch/year/:year` | none | Deprecated wrappers with the old response shapes. |
| GET | `/groups` | optional | Public groups plus private groups the viewer belongs to. |
| GET | `/groups/:slug` | optional | One group summary. |
| GET | `/stats/overview` | optional | Group totals: members, merged PRs, points, repos, top languages. `group` slug, default `college`. |

Group slugs: `college`, `college-branch-<ce|cse|extc>`, `college-year-<fe|se|te|be>`, `college-<branch>-<year>` (for example `college-cse-te`).

## Users

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/me/stats` | JWT | Own totals, streaks, breakdown and ranks. `period`. |
| GET | `/me/contributions` | JWT | Own PRs. `page`, `limit`, `status`, `repo` (`owner/name`). |
| GET | `/me/ranks` | JWT | Own all-time rank in every group. |
| GET | `/me/sync` | JWT | Sync state, last and next sync. |
| POST | `/me/sync` | JWT | Queue a sync. Returns `{ queued, nextAllowedAt }`. `400 github_not_connected` without GitHub. |
| GET | `/users/:username/stats` | optional | Public stats by GitHub login. `period`. |
| GET | `/users/:username/contributions` | none | Public PR list. `page`, `limit`, `status`, `repo`. |
| GET | `/users/:username/activity` | none | Time series. `bucket` (`day`, `week`, `month`), `from`, `to` (ISO 8601). |
| GET | `/users/:username/repos` | none | Repos the user contributed to, with totals. |

## Webhooks

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/webhooks` | HMAC | GitHub deliveries, verified with `GITHUB_WEBHOOK_SECRET`. See [architecture.md](architecture.md#webhooks). |
