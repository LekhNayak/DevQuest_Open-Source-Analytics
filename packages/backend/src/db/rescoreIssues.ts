/* eslint-disable no-console -- command-line tool: its output is the report */
/**
 * One-off job: re-score every open GitHub issue with the current scoringService, without any GitHub call.
 *
 * From packages/backend:
 *   npm run rescore:issues                     dry run (default): reads, prints the before/after distribution,
 *                                              writes nothing
 *   npm run rescore:issues -- --apply          writes the new scores
 *   npm run rescore:issues -- --apply --batch-size 100
 *
 * - Churn is not looked up: a stored churn_score is reused when the issue body still names a file, otherwise the
 *   scorer's default applies (see scoringService.scoreIssueOffline).
 * - Updates difficulty_score, difficulty_label, complexity_score, churn_score and loc_affected, one transaction per
 *   batch, only for rows whose values actually change. Safe to re-run.
 * - Never touches `contributions`: a bonus that was already awarded keeps the difficulty it was paid for.
 * - issues.updated_at is rewritten to NOW() on every UPDATE by the issues_updated_at trigger (the sync's own upserts
 *   do the same), so changed rows get a fresh updated_at.
 */
import path from 'path';
import dotenv from 'dotenv';
import type { Pool } from 'pg';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

import { IssueData, ScoredIssue, scoreIssueOffline } from '../services/scoringService';

const TIERS = ['easy', 'medium', 'hard', 'expert'] as const;
type Tier = (typeof TIERS)[number];

const DEFAULT_BATCH_SIZE = 200;

interface IssueRow {
  id: string;
  repo: string;
  labels: IssueData['labels'];
  body: string | null;
  churn_score: number | string | null;
  difficulty_score: number | string | null;
  difficulty_label: Tier | null;
  complexity_score: number | string | null;
  loc_affected: number | null;
}

interface Rescored {
  row: IssueRow;
  next: ScoredIssue;
  changed: boolean;
}

interface Options {
  apply: boolean;
  batchSize: number;
}

function parseArgs(argv: string[]): Options {
  let apply = false;
  let dryRun = false;
  let batchSize = DEFAULT_BATCH_SIZE;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') apply = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--batch-size' || arg.startsWith('--batch-size=')) {
      const raw = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[(i += 1)];
      const n = Number.parseInt(raw ?? '', 10);
      if (!Number.isInteger(n) || n < 1 || n > 5000) throw new Error(`--batch-size must be 1-5000, got "${raw}"`);
      batchSize = n;
    } else {
      throw new Error(`Unknown argument "${arg}". Usage: rescoreIssues [--dry-run | --apply] [--batch-size N]`);
    }
  }

  if (apply && dryRun) throw new Error('--apply and --dry-run are mutually exclusive');
  return { apply, batchSize };
}

function toNumber(value: number | string | null): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// ─── Reporting ───────────────────────────────────────────────────────────────

function tally(labels: Array<Tier | null>): Record<Tier | 'none', number> {
  const counts: Record<Tier | 'none', number> = { easy: 0, medium: 0, hard: 0, expert: 0, none: 0 };
  for (const label of labels) counts[label ?? 'none'] += 1;
  return counts;
}

function formatDistribution(labels: Array<Tier | null>): string {
  const counts = tally(labels);
  const total = Math.max(1, labels.length);
  const parts = TIERS.map((t) => `${t} ${String(counts[t]).padStart(3)} (${String(Math.round((100 * counts[t]) / total)).padStart(2)}%)`);
  if (counts.none > 0) parts.push(`unscored ${counts.none}`);
  return parts.join('  ');
}

function printReport(rescored: Rescored[]): void {
  console.log(`\nOverall (${rescored.length} open GitHub issues)`);
  console.log(`  before  ${formatDistribution(rescored.map((r) => r.row.difficulty_label))}`);
  console.log(`  after   ${formatDistribution(rescored.map((r) => r.next.difficulty_label))}`);

  const repos = [...new Set(rescored.map((r) => r.row.repo))].sort();
  for (const repo of repos) {
    const list = rescored.filter((r) => r.row.repo === repo);
    console.log(`\n${repo} (${list.length})`);
    console.log(`  before  ${formatDistribution(list.map((r) => r.row.difficulty_label))}`);
    console.log(`  after   ${formatDistribution(list.map((r) => r.next.difficulty_label))}`);
  }

  const moved = rescored.filter((r) => r.row.difficulty_label !== r.next.difficulty_label).length;
  const changed = rescored.filter((r) => r.changed).length;
  console.log(`\n${changed} of ${rescored.length} rows change (${moved} change tier).`);
}

// ─── Work ────────────────────────────────────────────────────────────────────

async function loadIssues(pool: Pool): Promise<IssueRow[]> {
  const { rows } = await pool.query<IssueRow>(
    `SELECT i.id, r.full_name AS repo, i.labels, i.body, i.churn_score,
            i.difficulty_score, i.difficulty_label, i.complexity_score, i.loc_affected
       FROM issues i
       JOIN repos  r ON r.id = i.repo_id
      WHERE i.state = 'open' AND i.source = 'github'
      ORDER BY i.id`,
  );
  return rows;
}

function rescore(rows: IssueRow[]): Rescored[] {
  return rows.map((row) => {
    const next = scoreIssueOffline(
      { source: 'github', labels: Array.isArray(row.labels) ? row.labels : [], body: row.body },
      toNumber(row.churn_score),
    );
    const changed =
      toNumber(row.difficulty_score) !== next.difficulty_score ||
      row.difficulty_label !== next.difficulty_label ||
      toNumber(row.complexity_score) !== next.complexity_score ||
      toNumber(row.churn_score) !== next.churn_score ||
      row.loc_affected !== next.loc_affected;
    return { row, next, changed };
  });
}

async function applyBatch(pool: Pool, batch: Rescored[]): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rowCount } = await client.query(
      `UPDATE issues i
          SET difficulty_score = v.difficulty_score,
              difficulty_label = v.difficulty_label::difficulty_label_enum,
              complexity_score = v.complexity_score,
              churn_score      = v.churn_score,
              loc_affected     = v.loc_affected
         FROM unnest($1::uuid[], $2::numeric[], $3::text[], $4::numeric[], $5::numeric[], $6::int[])
              AS v(id, difficulty_score, difficulty_label, complexity_score, churn_score, loc_affected)
        WHERE i.id = v.id AND i.state = 'open' AND i.source = 'github'`,
      [
        batch.map((b) => b.row.id),
        batch.map((b) => b.next.difficulty_score),
        batch.map((b) => b.next.difficulty_label),
        batch.map((b) => b.next.complexity_score),
        batch.map((b) => b.next.churn_score),
        batch.map((b) => b.next.loc_affected),
      ],
    );
    await client.query('COMMIT');
    return rowCount ?? 0;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('ROLLBACK failed:', rollbackErr instanceof Error ? rollbackErr.message : rollbackErr);
    }
    throw err;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));

  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set (expected in the repo-root .env, like db/migrate.ts).');
  }
  // Loaded after the env check: db/client.ts reads DATABASE_URL as soon as it is imported
  const { pool } = await import('./client');

  try {
    const rows = await loadIssues(pool);
    const rescored = rescore(rows);
    console.log(options.apply ? 'Mode: APPLY (writing)' : 'Mode: dry run (nothing is written; pass --apply to write)');
    printReport(rescored);

    if (!options.apply) return;

    const todo = rescored.filter((r) => r.changed);
    let updated = 0;
    for (let i = 0; i < todo.length; i += options.batchSize) {
      const batch = todo.slice(i, i + options.batchSize);
      updated += await applyBatch(pool, batch);
      console.log(`  updated ${updated}/${todo.length}`);
    }
    console.log(`\nDone: ${updated} issue(s) updated, ${rescored.length - todo.length} already up to date.`);

    const { rows: after } = await pool.query<{ difficulty_label: Tier | null; n: number }>(
      `SELECT difficulty_label, COUNT(*)::int AS n
         FROM issues WHERE state = 'open' AND source = 'github' GROUP BY difficulty_label`,
    );
    const labels = after.flatMap((r) => Array<Tier | null>(r.n).fill(r.difficulty_label));
    console.log(`In the database now: ${formatDistribution(labels)}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(`\nRe-score FAILED:\n  ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
