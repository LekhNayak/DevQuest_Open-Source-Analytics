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

Each open GitHub issue in a catalog repo gets a score from 0 to 100, the sum of four parts (code: `services/scoringService.ts`):

| Part | Range | From |
|---|---|---|
| Complexity | 5 to 40 | Sum over distinct label kinds: security 25, bug, crash or regression 20, feature, enhancement or performance 15, help wanted 5, beginner 5, other topic labels 2 each (at most 6). Triage, status, component, area, priority and version labels (`Status: Unconfirmed`, `Component: DOM`, `p2-edge-case`, `6.x`) add nothing. Never below 5. |
| Churn | 5 to 30 | Commits to the first file path named in the issue body: up to 5 commits 5, up to 20 15, up to 50 22, more 30. No file named: 5. A file named but not measured (lookup budget spent or rate limited): 10. |
| Type | 3 to 20 | Security 20, bug 14, feature or performance 10, other 8, beginner 5, docs 3 |
| Size | 2 to 10 | Length of the body on a log scale: 500 characters or fewer 2, rising to 10 at 6,000 or more |

| Score | Label |
|---|---|
| 0 to 22 | Easy |
| 23 to 32 | Medium |
| 33 to 48 | Hard |
| 49 to 100 | Expert |

Two overrides:

- **Beginner labels**: an issue with a `good first issue`-style label (see `lib/beginnerLabels.ts`) is capped at 20, so it is always Easy. The maintainers have said it is approachable.
- **Undescribed issues**: an issue whose body has fewer than 40 characters of real text (after removing template comments, headings and checkboxes) is never below Medium. Nobody can tell what to fix.

The cut-offs were calibrated on the 511 open issues in the catalog in December 2026, which gave about 13% Easy, 56% Medium, 28% Hard and 3% Expert. To re-score stored issues after changing the weights, run `npm run rescore:issues --workspace=packages/backend` (a dry run that prints the before and after distribution), then add `-- --apply` to write. It does not change bonuses already paid.

Churn lookups cost one GitHub request each, so a repo sync makes at most `MAX_CHURN_LOOKUPS_PER_RUN` of them (default 25) and stops early after a rate limit.
