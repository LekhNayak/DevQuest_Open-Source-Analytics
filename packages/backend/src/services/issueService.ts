import { pool } from '../db/client';
import { githubService, MappedIssue } from './githubService';
import { ChurnBudget, IssueData, ScoredIssue, scoreBatch } from './scoringService';
import { log } from '../lib/logger';

// ─── Tunables ────────────────────────────────────────────────────────────────

/** Open-issue pages (100 each) fetched by a repo's very first sync. */
const DEFAULT_MAX_ISSUE_PAGES_INITIAL = 10;
/** GitHub churn lookups (one API call each) a single sync run may spend while scoring. */
const DEFAULT_MAX_CHURN_LOOKUPS_PER_RUN = 25;
/** Pages fetched by an incremental (since=watermark) run. */
const INCREMENTAL_MAX_PAGES = 20;
/** GitHub's `since` is by updated_at and the clocks are not ours: re-read a little before the watermark. */
const SINCE_OVERLAP_MS = 5 * 60_000;
/** 20 params per row; keeps each statement far below Postgres' 65535-parameter limit. */
const UPSERT_CHUNK_SIZE = 100;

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
  /** Issues returned by GitHub (pull requests excluded). */
  fetched: number;
  /** Rows written (after de-duplication). */
  upserted: number;
  /** Rows that were (re)scored this run. */
  scored: number;
  /** GitHub had more pages than this run was allowed to read. */
  truncated: boolean;
  /** True when this was the repo's first issue sync (open issues only). */
  initial: boolean;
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
 */
async function upsertIssueChunk(repoId: string, rows: UpsertRow[]): Promise<UpsertedIssue[]> {
  const params: unknown[] = [];

  const tuples = rows.map((r) => {
    const n = params.length;
    params.push(
      repoId, r.source, r.external_id, clean(r.title), clean(r.body), r.state,
      JSON.stringify(r.labels), JSON.stringify(r.assignees),
      r.author_username, r.author_avatar_url, r.github_url, r.comment_count,
      r.created_at, r.updated_at, r.closed_at,
      r.difficulty_score ?? null, r.difficulty_label ?? null,
      r.complexity_score ?? null, r.churn_score ?? null, r.loc_affected ?? null,
    );
    return (
      `($${n + 1}::uuid, $${n + 2}::issue_source_enum, $${n + 3}, $${n + 4}, $${n + 5}, ` +
      `$${n + 6}::issue_state_enum, $${n + 7}::jsonb, $${n + 8}::jsonb, $${n + 9}, $${n + 10}, ` +
      `$${n + 11}, $${n + 12}::int, $${n + 13}::timestamptz, $${n + 14}::timestamptz, ` +
      `$${n + 15}::timestamptz, $${n + 16}::numeric, $${n + 17}::difficulty_label_enum, ` +
      `$${n + 18}::numeric, $${n + 19}::numeric, $${n + 20}::int)`
    );
  });

  const { rows: written } = await pool.query<UpsertedIssue>(
    `INSERT INTO issues (
       repo_id, source, external_id, title, body, state,
       labels, assignees, author_username, author_avatar_url,
       github_url, comment_count, created_at, updated_at, closed_at,
       difficulty_score, difficulty_label, complexity_score, churn_score, loc_affected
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
       loc_affected     = COALESCE(EXCLUDED.loc_affected,     issues.loc_affected)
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

// ─── Incremental sync (used by the repo-sync worker) ─────────────────────────

/**
 * Brings a repo's issues up to date.
 *  - First run (no watermark): open issues only, at most MAX_ISSUE_PAGES_INITIAL pages.
 *  - Later runs: `state=all&since=<watermark - 5 min>`, at most 20 pages, so closures are recorded.
 * Scoring is lazy (new / changed open issues) and at most MAX_CHURN_LOOKUPS_PER_RUN GitHub churn
 * lookups are made; the rest is scored with the default churn value.
 * The watermark (repos.github_issues_synced_at) is the time the run *started*. If a run is cut off by
 * the page limit it only advances to the last issue it saw, so the next run resumes there.
 */
export async function syncIssuesIncremental(
  repoId: string,
  owner: string,
  name: string,
): Promise<IssueSyncResult> {
  const { rows } = await pool.query<{ github_issues_synced_at: Date | null }>(
    'SELECT github_issues_synced_at FROM repos WHERE id = $1',
    [repoId],
  );
  if (!rows[0]) throw new Error(`Repo ${repoId} not found`);

  const started = new Date(); // captured before fetching: anything updated meanwhile is re-read next run
  const watermark = rows[0].github_issues_synced_at ? new Date(rows[0].github_issues_synced_at) : null;
  const initial = watermark === null;

  const { issues, truncated } = initial
    ? await githubService.listIssues(owner, name, {
        state: 'open',
        maxPages: envInt('MAX_ISSUE_PAGES_INITIAL', DEFAULT_MAX_ISSUE_PAGES_INITIAL, 1),
      })
    : await githubService.listIssues(owner, name, {
        state: 'all',
        since: new Date(watermark.getTime() - SINCE_OVERLAP_MS).toISOString(),
        maxPages: INCREMENTAL_MAX_PAGES,
      });

  const { upserted, scored } = await upsertIssues(repoId, owner, name, issues, {
    churnBudget: { remaining: envInt('MAX_CHURN_LOOKUPS_PER_RUN', DEFAULT_MAX_CHURN_LOOKUPS_PER_RUN, 0) },
  });

  // A truncated incremental run read the oldest changes first (updated asc): resume from the last one.
  // The overlap is added back because the next run subtracts it from the stored watermark.
  let nextWatermark = started;
  if (truncated && !initial && issues.length > 0) {
    const lastUpdated = new Date(issues[issues.length - 1].updated_at).getTime();
    nextWatermark = new Date(Math.min(started.getTime(), lastUpdated + SINCE_OVERLAP_MS));
  }

  await pool.query('UPDATE repos SET github_issues_synced_at = $2 WHERE id = $1', [repoId, nextWatermark]);

  if (truncated) {
    log.warn('GITHUB', `${owner}/${name} — ${initial ? 'initial' : 'incremental'} issue sync hit its page limit; ${initial ? 'older open issues are skipped' : 'resuming next run'}`);
  }
  log.github(
    `${owner}/${name} — ${initial ? 'initial' : 'incremental'} issue sync: ${issues.length} fetched, ${upserted.length} upserted, ${scored} scored`,
  );

  return { fetched: issues.length, upserted: upserted.length, scored, truncated, initial };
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
