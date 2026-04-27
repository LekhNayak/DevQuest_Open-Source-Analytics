# API Documentation

Base URL: `http://localhost:3000`  
All endpoints are prefixed with `/api`.  
All responses follow the shape: `{ success: boolean, data?: any, error?: string }`.

**Authentication:** Protected routes require an `Authorization: Bearer <token>` header.  
The JWT is issued after GitHub OAuth and after onboarding completion.

---

## Table of Contents

- [Health](#health)
- [Auth](#auth)
- [Onboarding](#onboarding)
- [Repos](#repos)
  - [GET /api/repos](#get-apirepos)
  - [GET /api/repos/search](#get-apireposearch)
  - [GET /api/repos/watched](#get-apireposwatched)
  - [POST /api/repos/watch](#post-apireposwatch)
  - [DELETE /api/repos/watch/:repoId](#delete-apireposwatchrepoid)
  - [GET /api/repos/:owner/:repo](#get-apireposownerrepo)
  - [GET /api/repos/:owner/:repo/issues](#get-apireposownerrepoissues)
  - [POST /api/repos/:owner/:repo/scan](#post-apireposownerreposcan)
  - [GET /api/repos/:owner/:repo/contributors](#get-apireposownerrepocontributors)
  - [GET /api/repos/:owner/:repo/activity](#get-apireposownerrepoactivity)
- [Issues](#issues)
- [Hints](#hints)
- [Webhooks](#webhooks)
- [Leaderboard](#leaderboard)
  - [GET /api/leaderboard/overall](#get-apileaderboardoverall)
  - [GET /api/leaderboard/branch/:branch](#get-apileaderboardbranchbranch)
  - [GET /api/leaderboard/year/:year](#get-apileaderboardyearyear)
  - [GET /api/leaderboard/branch/:branch/year/:year](#get-apileaderboardbranchbranchyearyear)
  - [GET /api/leaderboard/my-rank](#get-apileaderboardmy-rank)
  - [POST /api/leaderboard/resolve](#post-apileaderboardresolve)

---

## Health

### GET /api/health

Public. Server liveness check.

**Response**
```json
{
  "success": true,
  "data": {
    "status": "ok",
    "college": "Your College Name"
  }
}
```

---

## Auth

### GET /api/auth/github

Initiates the GitHub OAuth flow. Redirects the browser to GitHub's authorization page.

**Auth required:** No  
**Query params:** None

**Behavior:** Redirects to `https://github.com/login/oauth/authorize`.  
After the user authorizes, GitHub redirects to `/api/auth/github/callback`.

---

### GET /api/auth/github/callback

GitHub redirects here after authorization. Handled internally — do not call directly.

**Behavior on success:**
- New user (profile incomplete) → redirects to `{CLIENT_URL}/onboarding?token=<jwt>`
- Returning user → redirects to `{CLIENT_URL}/dashboard?token=<jwt>`

**Behavior on failure:** Redirects to `{CLIENT_URL}/login?error=oauth_failed`

**JWT payload:**
```json
{
  "userId": "uuid",
  "githubUsername": "string",
  "profileComplete": false,
  "branch": null,
  "year": null
}
```

---

### GET /api/auth/me

Returns the authenticated user's full profile from the database.

**Auth required:** Yes

**Response**
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "github_id": "12345678",
    "github_username": "octocat",
    "github_avatar_url": "https://avatars.githubusercontent.com/...",
    "full_name": "John Doe",
    "uid": "2K22/CO/101",
    "branch": "CSE",
    "year": "SE",
    "profile_complete": true,
    "created_at": "2024-01-01T00:00:00.000Z"
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 401 | No token provided |
| 401 | Invalid or expired token |
| 404 | User not found |

---

### POST /api/auth/logout

Stateless logout. The server holds no session — the client must discard the JWT.

**Auth required:** No

**Response**
```json
{
  "success": true,
  "data": { "message": "Logged out" }
}
```

---

## Onboarding

### POST /api/onboarding/complete

Completes the user's profile. Must be called once after first GitHub login.  
Returns a new JWT with `profileComplete: true`.

**Auth required:** Yes

**Request body**
```json
{
  "fullName": "John Doe",
  "uid": "2K22/CO/101",
  "branch": "CSE",
  "year": "SE"
}
```

**Validation rules**

| Field | Rules |
|-------|-------|
| `fullName` | Non-empty string |
| `uid` | Non-empty string, must be unique across all users |
| `branch` | One of: `CE`, `CSE`, `EXTC` |
| `year` | One of: `FE`, `SE`, `TE`, `BE` |

**Response**
```json
{
  "success": true,
  "data": {
    "token": "<new-jwt>",
    "user": {
      "id": "uuid",
      "github_username": "octocat",
      "full_name": "John Doe",
      "uid": "2K22/CO/101",
      "branch": "CSE",
      "year": "SE",
      "profile_complete": true
    }
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 400 | Validation error (first failing field) |
| 401 | No token / invalid token |
| 409 | This UID is already registered |

---

### GET /api/onboarding/status

Returns the user's current onboarding state.

**Auth required:** Yes

**Response**
```json
{
  "success": true,
  "data": {
    "profileComplete": false,
    "user": {
      "id": "uuid",
      "github_username": "octocat",
      "github_avatar_url": "https://...",
      "full_name": null,
      "uid": null,
      "branch": null,
      "year": null,
      "profile_complete": false
    }
  }
}
```

---

## Repos

### GET /api/repos

Lists all repos stored in the database, sorted by stars descending.

**Auth required:** No

**Query params**

| Param | Type | Description |
|-------|------|-------------|
| `language` | string | Filter by primary language (e.g. `TypeScript`) |
| `page` | integer ≥ 1 | Page number (default: 1) |
| `limit` | integer 1–50 | Results per page (default: 20) |

**Response**
```json
{
  "success": true,
  "data": {
    "repos": [
      {
        "id": "uuid",
        "owner": "facebook",
        "name": "react",
        "full_name": "facebook/react",
        "description": "The library for web and native user interfaces.",
        "language": "JavaScript",
        "stars": 228000,
        "forks": 46700,
        "open_issues_count": 900,
        "topics": ["declarative", "ui"],
        "github_url": "https://github.com/facebook/react",
        "homepage": "https://react.dev",
        "license": "MIT",
        "default_branch": "main",
        "updated_at": "2024-01-01T00:00:00.000Z"
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 5,
      "pages": 1
    }
  }
}
```

---

### GET /api/repos/search

Live search via GitHub API (not from DB). Results are Redis-cached for 10 minutes.

**Auth required:** No

**Query params**

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `q` | string | Yes | Search query |
| `language` | string | No | Filter by language |
| `page` | integer | No | Page number (default: 1) |

**Response**
```json
{
  "success": true,
  "data": {
    "repos": [ /* same shape as GET /api/repos items */ ],
    "totalCount": 1234
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 400 | q is required |
| 429 | Rate limit exceeded (includes `retryAfter` seconds) |

---

### GET /api/repos/watched

Returns all repos the authenticated user is watching.

**Auth required:** Yes

**Response**
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "owner": "facebook",
      "name": "react",
      "full_name": "facebook/react",
      "description": "...",
      "language": "JavaScript",
      "stars": 228000,
      "open_issues_count": 900,
      "github_url": "https://github.com/facebook/react",
      "topics": ["ui"]
    }
  ]
}
```

---


### GET /api/repos/:owner/:repo

Returns full repo details including language breakdown and top contributors.  
On cache miss (repo not yet in DB): fetches metadata from GitHub, upserts it, then returns. Languages and contributors will be empty arrays until the background sync completes.  
Always queues a background BullMQ job to sync and score issues (deduplicated — only one job per repo runs at a time).

**Auth required:** No

**Path params**

| Param | Description |
|-------|-------------|
| `owner` | GitHub owner login (e.g. `facebook`) |
| `repo` | Repository name (e.g. `react`) |

**Response**
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "owner": "facebook",
    "name": "react",
    "full_name": "facebook/react",
    "description": "...",
    "language": "JavaScript",
    "stars": 228000,
    "forks": 46700,
    "open_issues_count": 900,
    "topics": ["ui"],
    "github_url": "https://github.com/facebook/react",
    "readme_content": "# React\n...",
    "sonarqube_cache_valid": false,
    "languages": [
      { "language": "JavaScript", "bytes": 1200000, "percentage": 87.5 }
    ],
    "contributors": [
      { "github_username": "gaearon", "github_avatar_url": "https://...", "contributions": 2840 }
    ]
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 404 | Repo not found |
| 429 | GitHub rate limit exceeded |

---

### GET /api/repos/:owner/:repo/issues

Returns open issues for a specific repo stored in the database.

**Auth required:** No

**Path params**

| Param | Description |
|-------|-------------|
| `owner` | GitHub owner login |
| `repo` | Repository name |

**Query params**

| Param | Type | Description |
|-------|------|-------------|
| `difficulty` | `easy` \| `medium` \| `hard` \| `expert` | Filter by difficulty label |
| `source` | `github` \| `sonarqube` | Filter by issue source |
| `page` | integer ≥ 1 | Page number (default: 1) |
| `limit` | integer 1–100 | Results per page (default: 20) |

**Response**
```json
{
  "success": true,
  "data": {
    "issues": [
      {
        "id": "uuid",
        "external_id": "1234",
        "source": "github",
        "title": "Fix memory leak in useEffect",
        "state": "open",
        "labels": [{ "name": "bug", "color": "d73a4a" }],
        "author_username": "octocat",
        "author_avatar_url": "https://...",
        "github_url": "https://github.com/facebook/react/issues/1234",
        "difficulty_score": 3.5,
        "difficulty_label": "medium",
        "comment_count": 12,
        "created_at": "2024-01-01T00:00:00.000Z"
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 45, "pages": 3 }
  }
}
```

---

### POST /api/repos/:owner/:repo/scan

Triggers a SonarQube scan for the repo and returns scored issues.  
If the cache is valid (`sonarqube_cache_valid = true`), returns stored issues immediately.  
Otherwise triggers a fresh scan, scores all issues, upserts them, and marks the cache valid.

> **Note:** SonarQube integration is currently stubbed — returns realistic mock data. Real implementation will call the SonarQube Web API using `SONARQUBE_URL` + `SONARQUBE_TOKEN`.

**Auth required:** No

**Path params**

| Param | Description |
|-------|-------------|
| `owner` | GitHub owner login |
| `repo` | Repository name |

**Response**
```json
{
  "success": true,
  "data": {
    "cached": false,
    "scannedAt": "2026-04-27T10:30:00.000Z",
    "issues": [
      {
        "id": "uuid",
        "external_id": "sonar-1714211400000-0",
        "source": "sonarqube",
        "title": "Cognitive Complexity of 24 is too high (max 15)",
        "body": "Refactor this function to reduce its Cognitive Complexity from 24 to the 15 allowed.",
        "state": "open",
        "sonarqube_type": "CODE_SMELL",
        "sonarqube_severity": "MAJOR",
        "sonarqube_file": "src/utils/helpers.ts",
        "sonarqube_line": 87,
        "sonarqube_component": "com.example:project:src/utils/helpers.ts",
        "difficulty_score": 32.5,
        "difficulty_label": "medium",
        "complexity_score": 25,
        "churn_score": 0,
        "loc_affected": 87
      }
    ]
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 404 | Repo not found — sync it first via GET /api/repos/:owner/:repo |
| 502 | SonarQube scan failed |

---

### GET /api/repos/:owner/:repo/contributors

Returns the contributor list for a repo from the database, sorted by commit count descending.

**Auth required:** No

**Response**
```json
{
  "success": true,
  "data": [
    {
      "github_username": "gaearon",
      "github_avatar_url": "https://avatars.githubusercontent.com/...",
      "contributions": 2840
    }
  ]
}
```

---

### GET /api/repos/:owner/:repo/activity

Returns weekly commit activity for the past 52 weeks (from GitHub API, Redis-cached 1 hr).  
GitHub returns a `202 Accepted` while stats are being computed — in that case `data` is an empty array; retry after a few seconds.

**Auth required:** No

**Response**
```json
{
  "success": true,
  "data": [
    {
      "week": 1704067200,
      "days": [0, 2, 5, 3, 1, 4, 0],
      "total": 15
    }
  ]
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 429 | GitHub rate limit exceeded |

--- 

### POST /api/repos/watch

Adds a repo to the authenticated user's watch list. Returns the full updated watch list.  
The repo must already exist in the database (access it via `GET /api/repos/:owner/:repo` first to auto-sync it).

**Auth required:** Yes

**Request body**
```json
{ "owner": "facebook", "repo": "react" }
```

**Validation**

| Field | Rules |
|-------|-------|
| `owner` | Non-empty string |
| `repo` | Non-empty string |

**Response** — returns updated watch list (same shape as `GET /api/repos/watched`)

**Error responses**

| Status | Error |
|--------|-------|
| 400 | owner is required / repo is required |
| 401 | Unauthorized |
| 404 | Repo not found in database — sync it first |

---

### DELETE /api/repos/watch/:repoId

Removes a repo from the authenticated user's watch list using the repo's internal UUID.

**Auth required:** Yes

**Path params**

| Param | Description |
|-------|-------------|
| `repoId` | Repo UUID (from `id` field in any repo response) |

**Response**
```json
{
  "success": true,
  "data": { "message": "Repo unwatched" }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 400 | repoId must be a valid UUID |
| 401 | Unauthorized |

---

## Issues

### GET /api/issues

Global issue feed across all repos with multi-dimensional filtering.

**Auth required:** No

**Query params**

| Param | Type | Description |
|-------|------|-------------|
| `difficulty` | `easy` \| `medium` \| `hard` \| `expert` | Filter by difficulty |
| `source` | `github` \| `sonarqube` | Filter by source |
| `language` | string | Filter by repo primary language |
| `label` | string | Filter by label name (partial match) |
| `page` | integer ≥ 1 | Page number (default: 1) |
| `limit` | integer 1–100 | Results per page (default: 20) |

**Response**
```json
{
  "success": true,
  "data": {
    "issues": [
      {
        "id": "uuid",
        "external_id": "1234",
        "source": "github",
        "title": "Fix memory leak in useEffect",
        "state": "open",
        "labels": [{ "name": "good first issue", "color": "7057ff" }],
        "author_username": "octocat",
        "author_avatar_url": "https://...",
        "github_url": "https://github.com/facebook/react/issues/1234",
        "difficulty_score": 1.2,
        "difficulty_label": "easy",
        "comment_count": 3,
        "created_at": "2024-01-01T00:00:00.000Z",
        "repo_full_name": "facebook/react",
        "repo_language": "JavaScript",
        "repo_owner": "facebook",
        "repo_name": "react"
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 312, "pages": 16 }
  }
}
```

---

### GET /api/issues/:id

Returns a single issue by its internal UUID, including repo context.

**Auth required:** No

**Path params**

| Param | Description |
|-------|-------------|
| `id` | Issue UUID |

**Response**
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "repo_id": "uuid",
    "external_id": "1234",
    "source": "github",
    "title": "Fix memory leak in useEffect",
    "body": "## Description\n...",
    "state": "open",
    "labels": [{ "name": "bug", "color": "d73a4a" }],
    "assignees": [],
    "author_username": "octocat",
    "author_avatar_url": "https://...",
    "github_url": "https://github.com/facebook/react/issues/1234",
    "sonarqube_type": null,
    "sonarqube_severity": null,
    "difficulty_score": 3.5,
    "difficulty_label": "medium",
    "complexity_score": null,
    "churn_score": null,
    "loc_affected": null,
    "comment_count": 12,
    "created_at": "2024-01-01T00:00:00.000Z",
    "updated_at": "2024-01-02T00:00:00.000Z",
    "closed_at": null,
    "repo_full_name": "facebook/react",
    "repo_language": "JavaScript",
    "repo_github_url": "https://github.com/facebook/react"
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 400 | id must be a valid UUID |
| 404 | Issue not found |

---

### POST /api/issues/:id/hint?level=1|2|3

Requests a progressive AI hint for an issue (Grok API).  
Hints are generated **once per (issue, level)** across all users — the first request triggers the Grok call, every subsequent request (any user) returns the stored text.  
Each user's access is still tracked individually for the sequential level check.

**Auth required:** Yes

**Path params**

| Param | Description |
|-------|-------------|
| `id` | Issue UUID |

**Query params**

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `level` | `1` \| `2` \| `3` | Yes | Hint depth — 1 = what is it, 2 = where to look, 3 = how to fix |

**Response**
```json
{
  "success": true,
  "data": {
    "hint": "Look at how the cleanup function in useEffect handles subscriptions...",
    "cached": false
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 400 | level must be 1, 2, or 3 |
| 401 | Unauthorized |
| 404 | Issue not found |

---


## Hints

Progressive AI hints powered by Grok (`grok-3`).  
Hints are generated **once per (issue, level)** across all users and stored in the database — the Grok API is never called twice for the same issue and level.  
Users must request levels in order: level 2 requires level 1 to have been requested first, level 3 requires level 2.

All hint routes require authentication.

---

### POST /api/hints/:issueId/1

Generates or retrieves hint level 1 — explains what the issue is and why it matters. No fix direction, no code.

**Auth required:** Yes

**Path params**

| Param | Description |
|-------|-------------|
| `issueId` | Issue UUID |

**Response**
```json
{
  "success": true,
  "data": {
    "hintLevel": 1,
    "text": "This issue is a null-pointer dereference that occurs when...",
    "cached": false
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 400 | issueId must be a valid UUID |
| 401 | Unauthorized |
| 404 | Issue not found |

---

### POST /api/hints/:issueId/2

Generates or retrieves hint level 2 — tells the student which file and code area to look at, and what concept is involved. No solution.

**Auth required:** Yes  
**Requires:** Level 1 must have been requested first.

**Path params**

| Param | Description |
|-------|-------------|
| `issueId` | Issue UUID |

**Response**
```json
{
  "success": true,
  "data": {
    "hintLevel": 2,
    "text": "Look at the handleSubmit function in src/components/Form.tsx. The issue is related to how async state updates are batched...",
    "cached": true
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 400 | issueId must be a valid UUID |
| 401 | Unauthorized |
| 403 | You must request hint level 1 before level 2 |
| 404 | Issue not found |

---

### POST /api/hints/:issueId/3

Generates or retrieves hint level 3 — gives a concrete fix direction with optional pseudocode or a short snippet.

**Auth required:** Yes  
**Requires:** Levels 1 and 2 must have been requested first.

**Path params**

| Param | Description |
|-------|-------------|
| `issueId` | Issue UUID |

**Response**
```json
{
  "success": true,
  "data": {
    "hintLevel": 3,
    "text": "Wrap the setState call in a useEffect cleanup to cancel the async operation: `if (!cancelled) setState(data)`. Declare a `let cancelled = false` at the top of the effect and set it to true in the cleanup return.",
    "cached": false
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 400 | issueId must be a valid UUID |
| 401 | Unauthorized |
| 403 | You must request hint level 2 before level 3 |
| 404 | Issue not found |

---

## Webhooks

### POST /api/webhooks/github

Receives GitHub webhook events. Must be registered in your GitHub repo/org settings pointing to `{SERVER_URL}/api/webhooks/github`.

**Auth required:** No (verified via HMAC signature)  
**Content-Type:** `application/json`  
**Headers required:**

| Header | Description |
|--------|-------------|
| `X-Hub-Signature-256` | `sha256=<hmac>` of the raw body, signed with `GITHUB_WEBHOOK_SECRET` |
| `X-GitHub-Event` | Event type sent by GitHub |

**Handled events**

| Event | Condition | Action |
|-------|-----------|--------|
| `ping` | Always | Returns `{ message: 'pong' }` |
| `push` | Repo exists in DB | Queues `sync-issues` + `invalidate-sonarqube` for the repo |
| `issues` | `action` is `opened`, `edited`, or `closed` — repo exists in DB | Queues `sync-issues` for the repo |
| _(any other)_ | — | Acknowledged and ignored |

All events return `200`. Unknown repos are silently ignored (repo must be in the DB first).

**Response (ping)**
```json
{ "success": true, "data": { "message": "pong" } }
```

**Response (all other events)**
```json
{ "success": true, "data": null }
```

**Error responses**

| Status | Error |
|--------|-------|
| 401 | Invalid signature |
| 400 | Invalid JSON payload |
| 500 | Webhook secret not configured |

---

## Leaderboard

Points are awarded when a user self-reports resolving an issue (honour system for MVP — no PR verification).

| Difficulty | Points |
|------------|--------|
| easy       | 10     |
| medium     | 25     |
| hard       | 50     |
| expert     | 100    |

All leaderboard list responses are paginated and return only users with `profile_complete = true`.

---

### GET /api/leaderboard/overall

All users ranked by total points, highest first.

**Auth required:** No

**Query params**

| Param | Type | Description |
|-------|------|-------------|
| `page` | integer ≥ 1 | Page number (default: 1) |
| `limit` | integer 1–100 | Results per page (default: 20) |

**Response**
```json
{
  "success": true,
  "data": {
    "entries": [
      {
        "rank": 1,
        "full_name": "John Doe",
        "uid": "2K22/CO/101",
        "branch": "CSE",
        "year": "TE",
        "github_username": "johndoe",
        "github_avatar_url": "https://avatars.githubusercontent.com/...",
        "total_points": 350,
        "issues_resolved": 9,
        "breakdown": { "easy": 3, "medium": 4, "hard": 2, "expert": 0 }
      }
    ],
    "total": 120,
    "page": 1,
    "totalPages": 6
  }
}
```

---

### GET /api/leaderboard/branch/:branch

Users in a specific branch, ranked by total points.

**Auth required:** No

**Path params**

| Param | Values |
|-------|--------|
| `branch` | `CE` \| `CSE` \| `EXTC` |

**Query params:** `page`, `limit` (same as overall)

**Response:** Same shape as overall — entries ranked within the branch.

**Error responses**

| Status | Error |
|--------|-------|
| 400 | branch must be one of: CE, CSE, EXTC |

---

### GET /api/leaderboard/year/:year

Users in a specific academic year, ranked by total points.

**Auth required:** No

**Path params**

| Param | Values |
|-------|--------|
| `year` | `FE` \| `SE` \| `TE` \| `BE` |

**Query params:** `page`, `limit` (same as overall)

**Response:** Same shape as overall — entries ranked within the year.

**Error responses**

| Status | Error |
|--------|-------|
| 400 | year must be one of: FE, SE, TE, BE |

---

### GET /api/leaderboard/branch/:branch/year/:year

Users in a specific branch **and** year, ranked by total points. E.g. all CSE TE students.

**Auth required:** No

**Path params**

| Param | Values |
|-------|--------|
| `branch` | `CE` \| `CSE` \| `EXTC` |
| `year` | `FE` \| `SE` \| `TE` \| `BE` |

**Query params:** `page`, `limit` (same as overall)

**Response:** Same shape as overall.

**Error responses**

| Status | Error |
|--------|-------|
| 400 | branch must be one of: CE, CSE, EXTC |
| 400 | year must be one of: FE, SE, TE, BE |

---

### GET /api/leaderboard/my-rank

Returns the authenticated user's rank across all four leaderboard views simultaneously.

**Auth required:** Yes

**Response**
```json
{
  "success": true,
  "data": {
    "overall":    { "rank": 14, "total": 120 },
    "branch":     { "rank": 5,  "total": 42, "branch": "CSE" },
    "year":       { "rank": 3,  "total": 30, "year": "TE" },
    "branchYear": { "rank": 2,  "total": 12 }
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 401 | Unauthorized |

---

### POST /api/leaderboard/resolve

Marks an issue as resolved by the authenticated user and awards points.  
Idempotent — resolving the same issue twice does not award points a second time.  
Returns the awarded points and the user's updated ranks across all views.

**Auth required:** Yes

**Request body**
```json
{ "issueId": "uuid" }
```

**Response**
```json
{
  "success": true,
  "data": {
    "points_earned": 25,
    "already_resolved": false,
    "ranks": {
      "overall":    { "rank": 11, "total": 120 },
      "branch":     { "rank": 4,  "total": 42, "branch": "CSE" },
      "year":       { "rank": 2,  "total": 30, "year": "TE" },
      "branchYear": { "rank": 1,  "total": 12 }
    }
  }
}
```

**Error responses**

| Status | Error |
|--------|-------|
| 400 | issueId is required |
| 401 | Unauthorized |
| 404 | Issue not found |

---

## Error Reference

All error responses follow this shape:

```json
{
  "success": false,
  "error": "Human-readable error message"
}
```

Rate limit errors additionally include:

```json
{
  "success": false,
  "error": "GitHub API rate limit exceeded. Retry after 3542s.",
  "retryAfter": 3542
}
```

| HTTP Status | Meaning |
|-------------|---------|
| 400 | Bad request / validation failure |
| 401 | Missing or invalid JWT |
| 404 | Resource not found |
| 409 | Conflict (e.g. duplicate UID) |
| 429 | GitHub API rate limit exceeded |
| 500 | Internal server error |
