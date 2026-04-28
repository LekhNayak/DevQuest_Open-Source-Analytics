import { pool } from '../db/client';
import { githubService, MappedIssue } from './githubService';
import { IssueData, ScoredIssue, scoreBatch } from './scoringService';
import { log } from '../lib/logger';

type ScoredMappedIssue = MappedIssue & ScoredIssue;

const PER_PAGE = 100;

// ─── Upsert a single scored issue ────────────────────────────────────────────

async function upsertScoredIssue(repoId: string, issue: ScoredMappedIssue): Promise<void> {
  await pool.query(
    `INSERT INTO issues (
       repo_id, source, external_id, title, body, state,
       labels, assignees, author_username, author_avatar_url,
       github_url, comment_count, created_at, updated_at, closed_at,
       difficulty_score, difficulty_label, complexity_score, churn_score, loc_affected
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
     ON CONFLICT (repo_id, source, external_id) DO UPDATE SET
       title            = EXCLUDED.title,
       body             = EXCLUDED.body,
       state            = EXCLUDED.state,
       labels           = EXCLUDED.labels,
       assignees        = EXCLUDED.assignees,
       comment_count    = EXCLUDED.comment_count,
       updated_at       = EXCLUDED.updated_at,
       closed_at        = EXCLUDED.closed_at,
       difficulty_score = EXCLUDED.difficulty_score,
       difficulty_label = EXCLUDED.difficulty_label,
       complexity_score = EXCLUDED.complexity_score,
       churn_score      = EXCLUDED.churn_score,
       loc_affected     = EXCLUDED.loc_affected`,
    [
      repoId,
      issue.source,
      issue.external_id,
      issue.title,
      issue.body,
      issue.state,
      JSON.stringify(issue.labels),
      JSON.stringify(issue.assignees),
      issue.author_username,
      issue.author_avatar_url,
      issue.github_url,
      issue.comment_count,
      issue.created_at,
      issue.updated_at,
      issue.closed_at,
      issue.difficulty_score,
      issue.difficulty_label,
      issue.complexity_score,
      issue.churn_score,
      issue.loc_affected,
    ],
  );
}

// ─── Fetch all pages from GitHub until empty, optionally from a given page ───

async function fetchAndStoreAllPages(
  repoId: string,
  owner: string,
  name: string,
  startPage: number,
  since?: string,
): Promise<number> {
  let stored = 0;
  for (let page = startPage; ; page++) {
    const batch = await githubService.getRepoIssues(owner, name, page, PER_PAGE, since);
    if (batch.length === 0) break;
    const scored = await scoreBatch(batch as (MappedIssue & IssueData)[], owner, name);
    await Promise.all(scored.map((issue) => upsertScoredIssue(repoId, issue)));
    stored += scored.length;
    if (batch.length < PER_PAGE) break;
  }
  return stored;
}

// ─── Full initial sync — pages 1-2 inline, rest in background ────────────────

export async function syncRepoIssuesFirstPages(
  repoId: string,
  owner: string,
  name: string,
): Promise<void> {
  for (let page = 1; page <= 2; page++) {
    const batch = await githubService.getRepoIssues(owner, name, page, PER_PAGE);
    if (batch.length === 0) break;
    const scored = await scoreBatch(batch as (MappedIssue & IssueData)[], owner, name);
    await Promise.all(scored.map((issue) => upsertScoredIssue(repoId, issue)));
    if (batch.length < PER_PAGE) break;
  }
}

export async function syncRepoIssuesRemaining(
  repoId: string,
  owner: string,
  name: string,
): Promise<void> {
  const stored = await fetchAndStoreAllPages(repoId, owner, name, 3);
  // Mark repo as fully synced after background pages complete
  await pool.query(
    'UPDATE repos SET github_issues_synced_at = NOW() WHERE id = $1',
    [repoId],
  );
  log.github(`${owner}/${name} — background sync complete (${stored} additional issues stored)`);
}

// ─── Full sync (no page cap) — used by BullMQ worker ─────────────────────────

export async function syncRepoIssues(
  repoId: string,
  owner: string,
  name: string,
): Promise<void> {
  const stored = await fetchAndStoreAllPages(repoId, owner, name, 1);
  await pool.query(
    'UPDATE repos SET github_issues_synced_at = NOW() WHERE id = $1',
    [repoId],
  );
  log.github(`${owner}/${name} — full sync complete (${stored} issues stored)`);
}

// ─── Incremental sync — only issues updated since last sync ──────────────────

export async function syncRepoIssuesSince(
  repoId: string,
  owner: string,
  name: string,
  since: string,
): Promise<void> {
  const stored = await fetchAndStoreAllPages(repoId, owner, name, 1, since);
  await pool.query(
    'UPDATE repos SET github_issues_synced_at = NOW() WHERE id = $1',
    [repoId],
  );
  if (stored > 0) {
    log.github(`${owner}/${name} — incremental sync: ${stored} issues updated`);
  }
}

// ─── Single-issue upsert — for webhook events ─────────────────────────────────

export async function upsertWebhookIssue(
  repoId: string,
  owner: string,
  name: string,
  rawIssue: MappedIssue,
): Promise<void> {
  const [scored] = await scoreBatch([rawIssue as MappedIssue & IssueData], owner, name);
  if (scored) await upsertScoredIssue(repoId, scored);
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
