import { pool } from '../db/client';
import { githubService, MappedIssue } from './githubService';
import { ChurnBudget, IssueData, ScoredIssue, scoreBatch } from './scoringService';
import { log } from '../lib/logger';

// ─── Tunables ────────────────────────────────────────────────────────────────

/** Open-issue pages (100 each) one run's backfill pass may read; the saved cursor carries on next run. */
const DEFAULT_MAX_BACKFILL_PAGES_PER_RUN = 5;
/** A new full open-issue pass starts once the previous one finished this long ago. */
const DEFAULT_ISSUE_FULL_PASS_HOURS = 24;
/** Pages (100 each) the beginner pass may read. A repo rarely has more than one page of them. */
const BEGINNER_MAX_PAGES = 5;
/** GitHub churn lookups (one API call each) a single sync run may spend while scoring. */
const DEFAULT_MAX_CHURN_LOOKUPS_PER_RUN = 25;
/** Pages fetched by an incremental (since=watermark) pass. */
const INCREMENTAL_MAX_PAGES = 20;
/** GitHub's `since` is by updated_at and the clocks are not ours: re-read a little before the watermark. */
const SINCE_OVERLAP_MS = 5 * 60_000;
/** 21 params per row; keeps each statement far below Postgres' 65535-parameter limit. */
const UPSERT_CHUNK_SIZE = 100;
/**
 * Reconcile safety guard: it refuses to close more than this many rows AND more than this share of the
 * repo's open rows in one go. A genuinely stale catalog is closed by the incremental pass long before;
 * a mass closure here points at a bad pass, and the DB may be shared.
 */
const RECONCILE_GUARD_MIN_ROWS = 20;
const RECONCILE_GUARD_MAX_SHARE = 0.5;

function envInt(name: string, fallback: number, min: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

// ─── Types ───────────────────────────────────────────────────────────────────

type UpsertRow = MappedIssue & Partial<ScoredIssue>;

export interface UpsertedIssue {
  id: string;
  external_id: string;
  difficulty_label: ScoredIssue['difficulty_label'] | null;
}

interface ExistingIssue {
  external_id: string;
  body: string | null;
  labels: unknown;
  difficulty_score: number | null;
}

export interface IssueSyncResult {
  /** Issues returned by GitHub over all passes (pull requests never appear; an issue read twice counts twice). */
  fetched: number;
  /** Rows written (after de-duplication within each pass). */
  upserted: number;
  /** Rows that were (re)scored this run. */
  scored: number;
  /** A pass had more pages than this run was allowed to read (the next run resumes). */
  truncated: boolean;
  /** True when this was the repo's first issue sync (no watermark yet: no incremental pass). */
  initial: boolean;
  /** Open beginner-labelled issues read by the beginner pass. */
  beginner: number;
  /** Open-issue pages the backfill pass read this run (0 when no full pass was due). */
  backfillPages: number;
  /** Issues read by the backfill pass this run. */
  backfillFetched: number;
  /** The backfill reached the last page: a full pass finished (and was reconciled) in this run. */
  backfillComplete: boolean;
  /** Issues (open or closed) read by the incremental pass; 0 on the first run. */
  incremental: number;
  /** Open rows closed because GitHub no longer lists them as open (see reconcile). */
  reconciled: number;
  /** GitHub's exact open-issue count as of the last backfill page read, null when none was read this run. */
  githubOpenIssues: number | null;
}

/** What one fetch-and-upsert pass did. */
interface PassCounts {
  fetched: number;
  upserted: number;
  scored: number;
}

/** The repo's sync bookkeeping columns (migration 017 plus the original watermark). */
interface SyncState {
  github_issues_synced_at: Date | null;
  issues_backfill_cursor: string | null;
  issues_backfill_started: Date | null;
  issues_backfill_completed_at: Date | null;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Postgres text cannot hold NUL bytes; one stray byte would fail a whole batch. */
function clean(value: string | null): string | null {
  return value === null ? null : value.replaceAll('\u0000', '');
}

function labelKey(labels: unknown): string {
  if (!Array.isArray(labels)) return '';
  return labels
    .map((l) => String((l as { name?: unknown } | null)?.name ?? '').toLowerCase())
    .sort()
    .join('\u0001');
}

function byIssueNumber(a: { external_id: string }, b: { external_id: string }): number {
  return Number(a.external_id) - Number(b.external_id);
}

// ─── Batch upsert ────────────────────────────────────────────────────────────

/**
 * Multi-row upsert. Rows without scores leave the stored difficulty untouched (COALESCE), so a closed
 * or unchanged issue keeps whatever difficulty it already had (NULL when it is new).
 * An open issue is stamped `last_seen_open_at` (the reconcile step relies on it); a closed one leaves
 * the stored value alone.
 */
async function upsertIssueChunk(repoId: string, rows: UpsertRow[]): Promise<UpsertedIssue[]> {
  const params: unknown[] = [];
  // One app-side clock for every stamp: reconcile compares it with `issues_backfill_started`, which is
  // also taken here, so clock skew against the database cannot make a fresh row look stale.
  const seenAt = new Date();

  const tuples = rows.map((r) => {
    const n = params.length;
    params.push(
      repoId, r.source, r.external_id, clean(r.title), clean(r.body), r.state,
      JSON.stringify(r.labels), JSON.stringify(r.assignees),
      r.author_username, r.author_avatar_url, r.github_url, r.comment_count,
      r.created_at, r.updated_at, r.closed_at,
      r.difficulty_score ?? null, r.difficulty_label ?? null,
      r.complexity_score ?? null, r.churn_score ?? null, r.loc_affected ?? null,
      r.state === 'open' ? seenAt : null,
    );
    return (
      `($${n + 1}::uuid, $${n + 2}::issue_source_enum, $${n + 3}, $${n + 4}, $${n + 5}, ` +
      `$${n + 6}::issue_state_enum, $${n + 7}::jsonb, $${n + 8}::jsonb, $${n + 9}, $${n + 10}, ` +
      `$${n + 11}, $${n + 12}::int, $${n + 13}::timestamptz, $${n + 14}::timestamptz, ` +
      `$${n + 15}::timestamptz, $${n + 16}::numeric, $${n + 17}::difficulty_label_enum, ` +
      `$${n + 18}::numeric, $${n + 19}::numeric, $${n + 20}::int, $${n + 21}::timestamptz)`
    );
  });

  const { rows: written } = await pool.query<UpsertedIssue>(
    `INSERT INTO issues (
       repo_id, source, external_id, title, body, state,
       labels, assignees, author_username, author_avatar_url,
       github_url, comment_count, created_at, updated_at, closed_at,
       difficulty_score, difficulty_label, complexity_score, churn_score, loc_affected,
       last_seen_open_at
     ) VALUES ${tuples.join(', ')}
     ON CONFLICT (repo_id, source, external_id) DO UPDATE SET
       title            = EXCLUDED.title,
       body             = EXCLUDED.body,
       state            = EXCLUDED.state,
       labels           = EXCLUDED.labels,
       assignees        = EXCLUDED.assignees,
       comment_count    = EXCLUDED.comment_count,
       updated_at       = EXCLUDED.updated_at,
       closed_at        = EXCLUDED.closed_at,
       difficulty_score = COALESCE(EXCLUDED.difficulty_score, issues.difficulty_score),
       difficulty_label = COALESCE(EXCLUDED.difficulty_label, issues.difficulty_label),
       complexity_score = COALESCE(EXCLUDED.complexity_score, issues.complexity_score),
       churn_score      = COALESCE(EXCLUDED.churn_score,      issues.churn_score),
       loc_affected     = COALESCE(EXCLUDED.loc_affected,     issues.loc_affected),
       last_seen_open_at = COALESCE(EXCLUDED.last_seen_open_at, issues.last_seen_open_at)
     RETURNING id, external_id, difficulty_label`,
    params,
  );
  return written;
}

async function loadExisting(repoId: string, externalIds: string[]): Promise<Map<string, ExistingIssue>> {
  const found = new Map<string, ExistingIssue>();
  if (externalIds.length === 0) return found;

  const { rows } = await pool.query<ExistingIssue>(
    `SELECT external_id, body, labels, difficulty_score
       FROM issues
      WHERE repo_id = $1 AND source = 'github' AND external_id = ANY($2::varchar[])`,
    [repoId, externalIds],
  );
  for (const row of rows) found.set(row.external_id, row);
  return found;
}

/** Only open issues are scored, and only when new, never scored, or their labels/body changed. */
function needsScoring(issue: MappedIssue, existing: ExistingIssue | undefined, scoreClosed: boolean): boolean {
  if (issue.state !== 'open' && !scoreClosed) return false;
  if (!existing) return true;
  if (existing.difficulty_score === null) return true;
  if ((existing.body ?? null) !== clean(issue.body)) return true;
  return labelKey(existing.labels) !== labelKey(issue.labels);
}

/**
 * De-duplicates, scores what needs scoring (bounded churn lookups) and batch-upserts.
 * `scoreClosed` is for callers that need a difficulty on a closed issue (e.g. the PR that closed it).
 */
async function upsertIssues(
  repoId: string,
  owner: string,
  name: string,
  issues: MappedIssue[],
  opts: { churnBudget: ChurnBudget; scoreClosed?: boolean },
): Promise<{ upserted: UpsertedIssue[]; scored: number }> {
  // A single INSERT may not touch the same row twice; pagination drift can repeat an issue (last wins).
  const unique = [...new Map(issues.map((i) => [i.external_id, i])).values()].sort(byIssueNumber);
  if (unique.length === 0) return { upserted: [], scored: 0 };

  const existing = await loadExisting(repoId, unique.map((i) => i.external_id));
  const toScore = unique.filter((i) => needsScoring(i, existing.get(i.external_id), opts.scoreClosed ?? false));

  const scoreById = new Map<string, ScoredIssue>();
  if (toScore.length > 0) {
    const scored = await scoreBatch(toScore as (MappedIssue & IssueData)[], owner, name, {
      allowChurnLookup: opts.churnBudget,
    });
    for (const s of scored) {
      scoreById.set(s.external_id, {
        difficulty_score: s.difficulty_score,
        difficulty_label: s.difficulty_label,
        complexity_score: s.complexity_score,
        churn_score:      s.churn_score,
        loc_affected:     s.loc_affected,
      });
    }
  }

  const rows: UpsertRow[] = unique.map((i) => ({ ...i, ...scoreById.get(i.external_id) }));
  const upserted: UpsertedIssue[] = [];
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK_SIZE) {
    upserted.push(...(await upsertIssueChunk(repoId, rows.slice(i, i + UPSERT_CHUNK_SIZE))));
  }
  return { upserted, scored: scoreById.size };
}

// ─── Sync passes (used by the repo-sync worker) ──────────────────────────────

async function loadSyncState(repoId: string): Promise<SyncState> {
  const { rows } = await pool.query<SyncState>(
    `SELECT github_issues_synced_at, issues_backfill_cursor,
            issues_backfill_started, issues_backfill_completed_at
       FROM repos WHERE id = $1`,
    [repoId],
  );
  if (!rows[0]) throw new Error(`Repo ${repoId} not found`);
  return rows[0];
}

/**
 * Pass 1: every open issue carrying a beginner label. A repo has few of them (one query per 100), so
 * unlike the backfill this always completes, and a newly added repo shows its good first issues at once.
 */
async function runBeginnerPass(
  repoId: string,
  owner: string,
  name: string,
  churnBudget: ChurnBudget,
): Promise<PassCounts & { truncated: boolean }> {
  const { issues, truncated } = await githubService.listOpenBeginnerIssues(owner, name, BEGINNER_MAX_PAGES);
  const { upserted, scored } = await upsertIssues(repoId, owner, name, issues, { churnBudget });
  if (truncated) {
    log.warn('GITHUB', `${owner}/${name} — more than ${BEGINNER_MAX_PAGES * 100} open beginner-labelled issues; the rest comes with the backfill`);
  }
  return { fetched: issues.length, upserted: upserted.length, scored, truncated };
}

interface BackfillOutcome extends PassCounts {
  /** Open-issue pages read this run (0 when no full pass was due). */
  pages: number;
  /** The last page was read: the pass is complete once finishBackfill has reconciled it. */
  reachedEnd: boolean;
  /** Start of the pass in progress; what the reconcile step compares `last_seen_open_at` against. */
  passStarted: Date | null;
  /** GitHub's exact open-issue count from the last page read. */
  githubOpenIssues: number | null;
}

/**
 * Pass 2: a resumable walk over ALL open issues (newest first), at most MAX_BACKFILL_PAGES_PER_RUN pages
 * per run. The GraphQL cursor is saved after each page, so a big repo is read over several runs. A new
 * full pass starts when none is in progress and the last one finished more than ISSUE_FULL_PASS_HOURS ago.
 *
 * On the last page the saved cursor is deliberately left pointing at that page: the pass only becomes
 * "complete" in finishBackfill, after the other passes. A run that dies in between re-reads one page
 * next time instead of leaving a finished-but-never-reconciled pass behind.
 */
async function runBackfillPass(
  repoId: string,
  owner: string,
  name: string,
  state: SyncState,
  churnBudget: ChurnBudget,
): Promise<BackfillOutcome> {
  const out: BackfillOutcome = {
    fetched: 0, upserted: 0, scored: 0, pages: 0, reachedEnd: false, passStarted: null, githubOpenIssues: null,
  };

  let cursor: string | null;
  let passStarted: Date;
  if (state.issues_backfill_cursor !== null && state.issues_backfill_started !== null) {
    cursor = state.issues_backfill_cursor;
    passStarted = new Date(state.issues_backfill_started);
  } else {
    // No pass in progress. (A cursor without a start time is unusable, because the rows before it could
    // not be told from stale ones afterwards: that case also starts over.)
    const lastDone = state.issues_backfill_completed_at ? new Date(state.issues_backfill_completed_at).getTime() : null;
    const intervalMs = envInt('ISSUE_FULL_PASS_HOURS', DEFAULT_ISSUE_FULL_PASS_HOURS, 1) * 3_600_000;
    if (state.issues_backfill_cursor === null && lastDone !== null && Date.now() - lastDone < intervalMs) return out;

    cursor = null;
    passStarted = new Date();
    await pool.query(
      'UPDATE repos SET issues_backfill_started = $2, issues_backfill_cursor = NULL WHERE id = $1',
      [repoId, passStarted],
    );
  }
  out.passStarted = passStarted;

  const maxPages = envInt('MAX_BACKFILL_PAGES_PER_RUN', DEFAULT_MAX_BACKFILL_PAGES_PER_RUN, 1);
  while (out.pages < maxPages) {
    const page = await githubService.getOpenIssuesPage(owner, name, cursor);
    const { upserted, scored } = await upsertIssues(repoId, owner, name, page.issues, { churnBudget });

    out.pages++;
    out.fetched += page.issues.length;
    out.upserted += upserted.length;
    out.scored += scored;
    out.githubOpenIssues = page.totalCount;

    if (!page.hasNextPage) {
      await pool.query('UPDATE repos SET github_open_issues = $2 WHERE id = $1', [repoId, page.totalCount]);
      out.reachedEnd = true;
      break;
    }
    cursor = page.endCursor;
    await pool.query(
      'UPDATE repos SET github_open_issues = $2, issues_backfill_cursor = $3 WHERE id = $1',
      [repoId, page.totalCount, cursor],
    );
  }
  return out;
}

/**
 * Pass 3 (only once the repo has a watermark): issues, open or closed, updated since the watermark,
 * oldest-updated first. Catches edits, new issues and state changes between full passes.
 */
async function runIncrementalPass(
  repoId: string,
  owner: string,
  name: string,
  watermark: Date,
  churnBudget: ChurnBudget,
): Promise<PassCounts & { truncated: boolean; lastUpdatedAt: string | null }> {
  const { issues, truncated } = await githubService.listIssuesUpdatedSince(
    owner,
    name,
    new Date(watermark.getTime() - SINCE_OVERLAP_MS).toISOString(),
    INCREMENTAL_MAX_PAGES,
  );
  const { upserted, scored } = await upsertIssues(repoId, owner, name, issues, { churnBudget });
  return {
    fetched: issues.length,
    upserted: upserted.length,
    scored,
    truncated,
    lastUpdatedAt: issues.length > 0 ? issues[issues.length - 1].updated_at : null,
  };
}

/**
 * Pass 4: closes open rows that the full pass that started at `passStarted` never saw on GitHub (closed
 * or deleted while we were not looking), then marks that pass complete. Returns the number of rows closed.
 * Refuses (and warns) when that would close more than RECONCILE_GUARD_MIN_ROWS rows AND more than
 * RECONCILE_GUARD_MAX_SHARE of the repo's open rows: that looks like a bad pass, not a stale catalog.
 */
async function finishBackfill(repoId: string, fullName: string, passStarted: Date): Promise<number> {
  const { rows } = await pool.query<{ stale: number; open: number }>(
    `SELECT COUNT(*) FILTER (WHERE last_seen_open_at IS NULL OR last_seen_open_at < $2)::int AS stale,
            COUNT(*)::int AS open
       FROM issues
      WHERE repo_id = $1 AND source = 'github' AND state = 'open'`,
    [repoId, passStarted],
  );
  const { stale, open } = rows[0];

  let reconciled = 0;
  if (stale > RECONCILE_GUARD_MIN_ROWS && stale > open * RECONCILE_GUARD_MAX_SHARE) {
    log.warn('GITHUB', `${fullName} — reconcile skipped: ${stale} of ${open} open rows were not seen by the full pass, which looks wrong; nothing was closed`);
  } else if (stale > 0) {
    const res = await pool.query(
      `UPDATE issues
          SET state = 'closed', closed_at = COALESCE(closed_at, NOW())
        WHERE repo_id = $1 AND source = 'github' AND state = 'open'
          AND (last_seen_open_at IS NULL OR last_seen_open_at < $2)`,
      [repoId, passStarted],
    );
    reconciled = res.rowCount ?? 0;
  }

  await pool.query(
    'UPDATE repos SET issues_backfill_cursor = NULL, issues_backfill_completed_at = NOW() WHERE id = $1',
    [repoId],
  );
  return reconciled;
}

/**
 * Brings a repo's issues in line with GitHub. Every run does, in order:
 *  1. beginner pass: all open beginner-labelled issues (always complete);
 *  2. backfill pass: up to MAX_BACKFILL_PAGES_PER_RUN pages of ALL open issues from the saved cursor, a new
 *     full pass every ISSUE_FULL_PASS_HOURS; stores GitHub's exact open count in repos.github_open_issues;
 *  3. incremental pass (once a watermark exists): issues updated since the watermark, open and closed;
 *  4. reconcile, right after a full pass finished: open rows it did not see are closed.
 * Scoring is lazy (new / changed open issues) and at most MAX_CHURN_LOOKUPS_PER_RUN GitHub churn lookups
 * are made per run, shared by all passes; the rest is scored with the default churn value.
 * The watermark (repos.github_issues_synced_at) is the time the run *started*. If the incremental pass is
 * cut off by its page limit it only advances to the last issue it saw, so the next run resumes there.
 * Errors propagate (the pages already upserted and the cursor are kept, so the retry continues).
 */
export async function syncIssuesIncremental(
  repoId: string,
  owner: string,
  name: string,
): Promise<IssueSyncResult> {
  const state = await loadSyncState(repoId);
  const fullName = `${owner}/${name}`;

  const started = new Date(); // captured before fetching: anything updated meanwhile is re-read next run
  const watermark = state.github_issues_synced_at ? new Date(state.github_issues_synced_at) : null;
  const initial = watermark === null;
  const churnBudget: ChurnBudget = {
    remaining: envInt('MAX_CHURN_LOOKUPS_PER_RUN', DEFAULT_MAX_CHURN_LOOKUPS_PER_RUN, 0),
  };

  const beginner = await runBeginnerPass(repoId, owner, name, churnBudget);
  const backfill = await runBackfillPass(repoId, owner, name, state, churnBudget);
  const incremental = watermark
    ? await runIncrementalPass(repoId, owner, name, watermark, churnBudget)
    : { fetched: 0, upserted: 0, scored: 0, truncated: false, lastUpdatedAt: null };

  let reconciled = 0;
  if (backfill.reachedEnd && backfill.passStarted) {
    reconciled = await finishBackfill(repoId, fullName, backfill.passStarted);
  }

  // A truncated incremental pass read the oldest changes first (updated asc): resume from the last one.
  // The overlap is added back because the next run subtracts it from the stored watermark.
  let nextWatermark = started;
  if (incremental.truncated && incremental.lastUpdatedAt) {
    const lastUpdated = new Date(incremental.lastUpdatedAt).getTime();
    nextWatermark = new Date(Math.min(started.getTime(), lastUpdated + SINCE_OVERLAP_MS));
  }
  await pool.query('UPDATE repos SET github_issues_synced_at = $2 WHERE id = $1', [repoId, nextWatermark]);

  const backfillMore = backfill.pages > 0 && !backfill.reachedEnd;
  if (incremental.truncated) {
    log.warn('GITHUB', `${fullName} — incremental issue pass hit its page limit; resuming next run`);
  }

  const result: IssueSyncResult = {
    fetched:          beginner.fetched + backfill.fetched + incremental.fetched,
    upserted:         beginner.upserted + backfill.upserted + incremental.upserted,
    scored:           beginner.scored + backfill.scored + incremental.scored,
    truncated:        beginner.truncated || backfillMore || incremental.truncated,
    initial,
    beginner:         beginner.fetched,
    backfillPages:    backfill.pages,
    backfillFetched:  backfill.fetched,
    backfillComplete: backfill.reachedEnd,
    incremental:      incremental.fetched,
    reconciled,
    githubOpenIssues: backfill.githubOpenIssues,
  };

  log.github(
    `${fullName} — issue sync: beginner ${result.beginner}, ` +
    `backfill ${backfill.pages} page(s)/${backfill.fetched} issues of ${backfill.githubOpenIssues ?? 'n/a'} open` +
    `${backfill.reachedEnd ? ' (pass complete)' : backfillMore ? ' (continues next run)' : ''}, ` +
    `incremental ${initial ? 'n/a (first run)' : result.incremental}${incremental.truncated ? ' (truncated)' : ''}, ` +
    `reconciled ${reconciled}; ${result.upserted} upserted, ${result.scored} scored`,
  );

  return result;
}

// ─── Single-issue paths ──────────────────────────────────────────────────────

/**
 * Makes sure one GitHub issue is in the catalog, scored (a difficulty is needed even if it is already
 * closed), and returns its row. Null when the issue does not exist or is a pull request.
 * Costs one issue fetch plus at most one churn lookup.
 */
export async function ensureCatalogIssue(
  repoId: string,
  owner: string,
  name: string,
  number: number,
): Promise<{ id: string; difficulty_label: ScoredIssue['difficulty_label'] | null } | null> {
  const issue = await githubService.getIssue(owner, name, number);
  if (!issue) return null;

  const { upserted } = await upsertIssues(repoId, owner, name, [issue], {
    churnBudget: { remaining: 1 },
    scoreClosed: true,
  });
  const row = upserted[0];
  return row ? { id: row.id, difficulty_label: row.difficulty_label } : null;
}

// ─── Single-issue upsert — for webhook events ─────────────────────────────────

export async function upsertWebhookIssue(
  repoId: string,
  owner: string,
  name: string,
  rawIssue: MappedIssue,
): Promise<void> {
  await upsertIssues(repoId, owner, name, [rawIssue], { churnBudget: { remaining: 1 } });
}

// ─── Legacy entry points ─────────────────────────────────────────────────────
// Kept so existing callers (routes/repos.ts, the old worker) keep compiling. All of them now run the
// incremental pipeline, which decides by itself between the initial and the since-watermark path.

/** @deprecated use syncIssuesIncremental */
export async function syncRepoIssuesFirstPages(repoId: string, owner: string, name: string): Promise<void> {
  await syncIssuesIncremental(repoId, owner, name);
}

/** @deprecated use syncIssuesIncremental */
export async function syncRepoIssuesRemaining(repoId: string, owner: string, name: string): Promise<void> {
  await syncIssuesIncremental(repoId, owner, name);
}

/** @deprecated use syncIssuesIncremental */
export async function syncRepoIssues(repoId: string, owner: string, name: string): Promise<void> {
  await syncIssuesIncremental(repoId, owner, name);
}

/** @deprecated use syncIssuesIncremental; the watermark is read from the repo row, `since` is ignored. */
export async function syncRepoIssuesSince(
  repoId: string,
  owner: string,
  name: string,
  _since?: string,
): Promise<void> {
  await syncIssuesIncremental(repoId, owner, name);
}

// ─── Public: query issues for a repo with optional filters ───────────────────

export interface IssueFilters {
  label?:      string;
  difficulty?: string;
  source?:     string;
  page?:       number;
  limit?:      number;
}

export interface PaginatedIssues {
  issues:     Record<string, unknown>[];
  pagination: { page: number; limit: number; total: number; pages: number };
}

export async function getIssuesForRepo(
  repoId: string,
  filters: IssueFilters = {},
): Promise<PaginatedIssues> {
  const { label, difficulty, source, page = 1, limit = 20 } = filters;
  const offset = (page - 1) * limit;

  const { rows } = await pool.query(
    `SELECT
       id, external_id, source, title, body, state,
       labels, author_username, author_avatar_url, github_url,
       difficulty_score, difficulty_label, complexity_score, churn_score, loc_affected,
       comment_count, created_at, closed_at,
       COUNT(*) OVER() AS total_count
     FROM issues
     WHERE repo_id = $1
       AND state = 'open'
       AND ($2::varchar IS NULL OR difficulty_label::text = $2)
       AND ($3::varchar IS NULL OR source::text           = $3)
       AND ($4::varchar IS NULL OR labels::text ILIKE '%' || $4 || '%')
     ORDER BY difficulty_score ASC NULLS LAST, created_at DESC
     LIMIT $5 OFFSET $6`,
    [repoId, difficulty ?? null, source ?? null, label ?? null, limit, offset],
  );

  const total = rows[0] ? parseInt(rows[0].total_count as string, 10) : 0;

  return {
    issues:     rows.map(({ total_count: _, ...row }) => row),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
}
