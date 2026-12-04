# Plan: make DevQuest's issue lists match GitHub

Status: implemented on branch `feat/issue-sync-accuracy` (2026-12-05). Needs migration 017 and the issue re-score applied to the database.

## The problem

DevQuest's issue counts and lists don't match GitHub. Measured on 2026-12-05:

| Repo | Open issues on GitHub | Open in DevQuest | Good first issues on GitHub | Last issue sync |
|---|---|---|---|---|
| react/react | 909 | 272 | 1 | 2026-11-12 |
| vercel/next.js | 1,155 | 66 | 11 | 2026-05-25 |
| vitejs/vite | 500 | 70 | 0 | 2026-06-02 |
| expressjs/express | 117 | 39 | 0 | 2026-05-06 |
| tailwindlabs/tailwindcss | 40 | 63 (more than GitHub) | 0 | 2026-05-06 |

Six separate causes stack up. Each one is in the code today.

### 1. The first sync reads pull requests and throws them away

`syncIssuesIncremental` ([issueService.ts](../../packages/backend/src/services/issueService.ts)) calls GitHub's REST `GET /repos/{o}/{r}/issues`. That endpoint returns issues **and** pull requests together. The first sync reads at most 10 pages of 100, newest first, then drops the PRs. react/react has 909 issues and 799 open PRs, so the first 1,000 items held only about 270 issues. next.js has about 3,000 open PRs, so only 66 issues got through.

### 2. Skipped issues are never fetched

After the first run, the sync only asks for issues updated since the watermark (`since=`). An old issue that the first run skipped is only fetched again if someone edits it. When the first run hits its page cap, the log says "older open issues are skipped", and those issues stay skipped.

### 3. Syncs have stopped

Most repos haven't synced since May or June. Every `repo-sync` job fails with `GitHub rejected the credentials for bucket "server"` because `GITHUB_API_TOKEN` is invalid (HTTP 401). Nothing in the UI shows this. Issues closed on GitHub since then still show as open, which is why tailwindcss has 63 in DevQuest and 40 on GitHub.

### 4. Two different "open issues" numbers

- `repos.open_issues_count` comes from GitHub and **includes PRs**: 1,708 for react/react.
- The repo page and repo cards count rows in our `issues` table: 272.

Neither number matches GitHub's Issues tab (909).

### 5. Almost nothing is scored Easy

In [scoringService.ts](../../packages/backend/src/services/scoringService.ts) the lowest possible score for a normal issue is about 30: complexity 10, plus default churn 10, plus type 8, plus length 2. Easy ends at 25. A "good first issue" with a body over 800 characters still scores 30 (Medium). Today **0 of 511** open issues are Easy, so the Easy filter and the "+10 pts" tier never appear.

### 6. The sort order looks wrong next to GitHub

The repo page sorts by `difficulty_score ASC`. Since almost every issue is Medium, that floats 2019 issues with short bodies to the top. GitHub's default is newest first.

## The fix

```mermaid
flowchart TB
  subgraph sync["repo-sync job (per repo)"]
    a["1. Beginner pass<br/>GraphQL issues(labels: beginner labels)<br/>always complete"] --> b["2. Backfill pass<br/>GraphQL issues(states: OPEN)<br/>resumable cursor, N pages per run"]
    b --> c["3. Incremental pass<br/>GraphQL issues(filterBy: since)<br/>state changes, edits, new issues"]
    c --> d["4. Reconcile<br/>after a full backfill, close rows<br/>GitHub no longer lists as open"]
  end
  d --> e[("issues table<br/>+ repos.github_open_issues<br/>+ repos.issues_backfill_cursor")]
  e --> f["UI shows: imported X of Y,<br/>last synced, sync errors"]
```

### Step 1: read issues only, with an exact total (fixes causes 1 and 4)

Switch issue listing from REST to GraphQL `repository.issues(states: OPEN, first: 100, after: $cursor, orderBy: {field: CREATED_AT, direction: DESC})`:

- It returns **issues only**, so no page is spent on PRs. react/react needs 10 pages instead of 18 or more.
- `totalCount` gives GitHub's exact open-issue count in the first response. Store it in a new `repos.github_open_issues` column and show it everywhere instead of `open_issues_count`.
- Each query of 100 issues with labels and assignees costs about 1 point of GraphQL's 5,000-point hourly budget, so a full backfill of react/react costs about 10.

Migration `017_issue_sync_state.sql`:

```sql
ALTER TABLE repos
  ADD COLUMN github_open_issues      INT,          -- GraphQL totalCount, issues only
  ADD COLUMN issues_backfill_cursor  TEXT,         -- NULL = backfill complete
  ADD COLUMN issues_backfill_started TIMESTAMPTZ,  -- start of the current full pass
  ADD COLUMN issues_last_error       TEXT,         -- last sync failure, shown in the UI
  ADD COLUMN issues_last_error_at    TIMESTAMPTZ;
ALTER TABLE issues ADD COLUMN last_seen_open_at TIMESTAMPTZ;  -- for the reconcile step
```

### Step 2: fetch beginner issues first (fixes the empty Good first issues section)

Before the backfill, each run does one GraphQL query filtered by labels (`filterBy: {labels: [...]}`). It uses the beginner label names the repo actually has, found once through `repository.labels(query: "good first")`, plus `first-timers-only`, `beginner`, `easy` and `starter`. There are rarely more than 100 of these per repo, so this pass always finishes. A newly added repo then shows all its good first issues on the first sync, even before the backfill reaches them.

### Step 3: resumable backfill (fixes cause 2)

Each run reads up to `MAX_BACKFILL_PAGES_PER_RUN` pages (for example 5) from `issues_backfill_cursor` and saves the new cursor. When `hasNextPage` is false, it sets the cursor to NULL. A 1,155-issue repo is complete after 3 runs, which is under an hour at the current 15-minute schedule. Each issue it sees gets `last_seen_open_at = now()`.

### Step 4: reconcile (fixes cause 3's stale open issues)

When a full backfill pass finishes, any row still marked `state = 'open'` with `last_seen_open_at < issues_backfill_started` was closed or deleted on GitHub while we weren't looking. Mark those rows closed. A full pass restarts every 24 hours, so drift is bounded to one day even if webhooks and incremental runs miss something.

### Step 5: keep incremental, and make failures visible (fixes cause 3)

- Keep the `since` watermark run (GraphQL `filterBy: {since}`, `states: [OPEN, CLOSED]`) for minute-level freshness between full passes.
- When a job fails with an auth or rate-limit error, write `issues_last_error` and `issues_last_error_at`.
- Add `repoSync.failingRepos` to `/api/health` so a bad `GITHUB_API_TOKEN` shows up as `degraded` instead of silently freezing the catalog.
- On the repo page, show "Last synced 3h ago" and "Showing 909 of 909 open issues", or "Importing… 400 of 909" while the backfill runs.

### Step 6: recalibrate difficulty (fixes cause 5)

- A beginner label sets the issue to Easy: `difficulty_score = min(score, 20)`.
- Drop the floor so that an issue with no labels and a short body scores in the low 20s:
  - complexity with no labels: 10 → 5;
  - default churn when no file is mentioned: 10 → 5.
- Bump `scoring_version` and re-score open issues in a one-off job. Contributions already paid keep their bonus (`FROZEN` statuses are untouched).

Check the new distribution on real data before shipping. Aim for roughly 15% Easy, 50% Medium, 30% Hard and 5% Expert.

### Step 7: sort like GitHub by default (fixes cause 6)

The repo page uses the same sorts as the new home page browser:
- Recommended (default): beginner first, then difficulty tier, then newest.
- Newest.
- Easiest.
- Most discussed.

The backend already supports these through `GET /api/issues?repo=owner/name&sort=...`. The repo page can switch to that endpoint.

## Order of work

| # | Change | Size | Depends on |
|---|---|---|---|
| 0 | Replace `GITHUB_API_TOKEN` (the operational fix) | minutes | none |
| 1 | Migration 017 and `githubService.listOpenIssuesGraphQL` | M | none |
| 2 | Beginner pass | S | 1 |
| 3 | Resumable backfill and `github_open_issues` in the API and UI | M | 1 |
| 4 | Reconcile step | S | 3 |
| 5 | Sync error surfacing (health, repo page) | S | 1 |
| 6 | Difficulty recalibration and re-score job | M | none |
| 7 | Repo page uses the shared sorts | S | none |

## How to check it worked

- For every catalog repo, `repos.github_open_issues` equals GitHub's Issues-tab count, and `COUNT(*) WHERE state = 'open'` matches it within 1% after one full pass.
- `GET /api/issues/facets` → `totals.beginner` matches GitHub's `is:issue is:open label:"good first issue"` count summed over the catalog repos.
- Revoke the server token: `/api/health` turns `degraded` within one fanout cycle and the repo page shows the error.
- Close an issue on GitHub with webhooks disabled: it disappears from DevQuest within 24 hours.
