# Scoring

[Back to README](../README.md)

Two separate scores exist: **points** for each merged pull request, which drive the leaderboards, and a **difficulty** for each catalog issue, which decides the bonus for closing it. The rules live in `packages/backend/src/services/contributionScoring.ts`, `packages/backend/src/config/scoring.ts` and `packages/backend/src/services/scoringService.ts`. `GET /api/meta` returns the live point table and thresholds.

## Points for a merged PR

Every merged PR authored by a connected GitHub account is stored in `contributions`, whether it earns points or not.

### 1. Exclusions

The first matching rule excludes the PR (status `excluded`, 0 points):

| Reason | Rule |
|---|---|
| `own_repo` | The repo owner is the PR author, or GitHub reports the author as `OWNER` |
| `fork_repo` | The repo is a fork |
| `low_stars` | The repo has fewer than `SCORING_MIN_REPO_STARS` stars (default 10) |
| `self_merged` | The author merged their own PR, in a repo with fewer than 100 stars |

### 2. Base points

Base points are the size tier times the star multiplier, rounded. With the default tables a PR earns 3 to 30.

| Lines changed (additions + deletions) | Size points |
|---|---|
| under 10 | 3 |
| 10 to 99 | 6 |
| 100 to 499 | 10 |
| 500 or more | 15 |

| Repository stars | Multiplier |
|---|---|
| under 100 | 1 |
| 100 to 999 | 1.25 |
| 1,000 to 9,999 | 1.5 |
| 10,000 or more | 2 |

### 3. Catalog bonus

If the PR closes an issue in the DevQuest catalog (GitHub's `closingIssuesReferences`, filled in when the PR description says `Closes #123`), it also earns that issue's difficulty bonus:

| Difficulty | Bonus |
|---|---|
| Easy | 10 |
| Medium | 25 |
| Hard | 50 |
| Expert | 100 |

When a PR closes several catalog issues, only the most valuable one pays. Each issue pays its bonus once, to the earliest merged PR that closes it.

### 4. Daily caps

Per UTC day, a user's counted PRs are limited to 5 in total and 2 per repository. PRs over the cap get status `capped` and 0 points. Caps are recalculated for every day a sync touches, so a cap can be released if an earlier PR is later excluded.

### Statuses

| Status | Points | Meaning |
|---|---|---|
| `counted` | base + bonus | Earns points |
| `excluded` | 0 | Matched an exclusion rule |
| `capped` | 0 | Over a daily cap |
| `revoked` | 0 | A legacy manual claim that the first GitHub sync could not verify |
| `superseded` | 0 | A duplicate legacy claim for an issue someone else claimed first |

### Changing the rules

Edit the tables, then bump `SCORING.version` in `config/scoring.ts` and queue the `recompute-scores` maintenance job. It re-scores stored rows from their saved PR facts without calling GitHub.

## Issue difficulty

Each open GitHub issue in a catalog repo gets a score from 0 to 100, the sum of four parts:

| Part | Range | From |
|---|---|---|
| Complexity | 0 to 40 | Sum over labels, capped at 40: `good first issue` 5, `help wanted` 10, `enhancement` 15, `bug` 20, any other label 10 (no labels counts as 10) |
| Churn | 0 to 30 | Number of commits to the first file path mentioned in the issue body (default 10 when there is none, or when the lookup budget is spent) |
| Type | 0 to 20 | Security or vulnerability 20, bug or crash 14, feature or enhancement 10, good first issue 5, otherwise 8 |
| Size | 0 to 10 | Length of the issue body: under 200 characters 2, under 800 characters 5, otherwise 10 |

| Score | Label |
|---|---|
| 0 to 25 | Easy |
| 26 to 50 | Medium |
| 51 to 75 | Hard |
| 76 to 100 | Expert |

Churn lookups cost one GitHub request each, so a repo sync makes at most `MAX_CHURN_LOOKUPS_PER_RUN` of them (default 25) and stops early after a rate limit.
