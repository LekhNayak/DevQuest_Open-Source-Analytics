import { pool } from '../db/client';
import { githubService, MappedIssue } from './githubService';
import { IssueData, ScoredIssue, scoreBatch } from './scoringService';

type ScoredMappedIssue = MappedIssue & ScoredIssue;

// ─── Upsert with scoring fields ───────────────────────────────────────────────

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

// ─── Public: sync + score GitHub issues for a repo ───────────────────────────

export async function syncRepoIssues(
  repoId: string,
  owner: string,
  name: string,
): Promise<ScoredMappedIssue[]> {
  const raw = await githubService.getRepoIssues(owner, name);

  const scored = await scoreBatch(raw as (MappedIssue & IssueData)[], owner, name);

  await Promise.all(scored.map((issue) => upsertScoredIssue(repoId, issue)));

  return scored;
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
