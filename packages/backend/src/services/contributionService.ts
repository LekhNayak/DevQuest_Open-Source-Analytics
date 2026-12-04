import type { PoolClient } from 'pg';
import { pool } from '../db/client';
import { log } from '../lib/logger';
import { decryptToken } from '../lib/crypto';
import { bumpStatsVersion } from '../lib/statsCache';
import { enqueueUserSync, UserSyncReason } from '../queues/queues';
import { POINTS, SCORING, type Difficulty } from '../config/scoring';
import {
  BadCredentialsError,
  GithubClient,
  GithubHttpError,
  GithubNotFoundError,
  MergedPR,
  RateLimitError,
  createGithubClient,
  getViewer,
  githubService,
  searchMergedPullRequests,
  serverClient,
} from './githubService';
import { ensureCatalogIssue } from './issueService';
import { BonusCandidate, BonusPick, ScoreResult, pickBonus, scoreContribution } from './contributionScoring';
import {
  CAP_PASS_SQL,
  FIND_BONUS_HOLDER_SQL,
  LEGACY_TO_VERIFY_SQL,
  RECOMPUTE_FETCH_SQL,
  RECOMPUTE_UPDATE_SQL,
  REVOKE_LEGACY_SQL,
  SUPERSEDE_LEGACY_SQL,
  UPSERT_CONTRIBUTION_SQL,
} from './contributionSql';

// ─── Tunables ────────────────────────────────────────────────────────────────

const MS_DAY = 86_400_000;
/** Longest span of one GitHub search (smaller windows keep each result set well under the 1000 cap). */
const WINDOW_DAYS = 30;
/** Incremental syncs re-read this much before the watermark so PRs GitHub's search indexed late are caught. */
const OVERLAP_DAYS = 3;
/** Reconcile always re-scans at least this far back. */
const RECONCILE_DAYS = 30;
/** GitHub search returns at most 1000 results per query. */
const SEARCH_RESULT_CAP = 1000;
/** 1000 results / 50 per page = 20; a little slack. */
const MAX_PAGES_PER_WINDOW = 25;

const ACTIVE_USER_WINDOW_MS = 7 * MS_DAY;
const ACTIVE_SYNC_INTERVAL_MS = 20 * 60_000;
const IDLE_SYNC_INTERVAL_MS = 6 * 60 * 60_000;
const SYNC_JITTER = 0.1;
const FAILURE_RETRY_MS = 30 * 60_000;

const RECONCILE_SPREAD_MS = 2_000;
const RECONCILE_MAX_DELAY_MS = 2 * 60 * 60_000;
const ENQUEUE_BATCH = 20;

const PG_UNIQUE_VIOLATION = '23505';
const BONUS_INDEX = 'uq_contributions_issue_bonus';

// ─── Small helpers ───────────────────────────────────────────────────────────

/** Control-flow signal: the account was disconnected or re-linked mid-run. Not an error, nothing to record. */
class SyncStopped extends Error {}

function pgCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
}

function pgConstraint(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null ? (err as { constraint?: string }).constraint : undefined;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(POINTS, value);
}

async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Run `fn` over `items` a few at a time. */
async function inBatches<T>(items: T[], fn: (item: T, index: number) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < items.length; i += ENQUEUE_BATCH) {
    await Promise.all(items.slice(i, i + ENQUEUE_BATCH).map((item, j) => fn(item, i + j)));
  }
}

function utcDay(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

// ─── Types ───────────────────────────────────────────────────────────────────

interface AccountRow {
  github_id: number;
  login: string;
  access_token_enc: string;
  token_status: string;
  contrib_synced_through: Date | null;
  backfill_done: boolean;
  last_seen_at: Date | null;
}

interface RunState {
  userId: string;
  githubId: number;
  /** The login searched and scored with: the current one for this GitHub id, not necessarily the stored one. */
  login: string;
  client: GithubClient;
  usingUserToken: boolean;
  tokenEnc: string;
  /** Node ids written this run (to undo them if the account turns out to have been re-linked meanwhile). */
  touched: Set<string>;
}

interface SyncSummary {
  windows: number;
  prsSeen: number;
  inserted: number;
  updated: number;
  excluded: number;
  bonuses: number;
  newlyCapped: number;
  releasedFromCap: number;
  truncatedWindows: number;
  legacyChecked: number;
  legacyRevoked: number;
}

interface CatalogRepo { id: string; owner: string; name: string }
interface CatalogIssue { id: string; difficulty: Difficulty | null }

// ─── Account, client, identity ───────────────────────────────────────────────

async function loadAccount(userId: string): Promise<AccountRow | null> {
  const { rows } = await pool.query<AccountRow>(
    `SELECT ga.github_id, ga.login, ga.access_token_enc, ga.token_status,
            ga.contrib_synced_through, ga.backfill_done, u.last_seen_at
       FROM github_accounts ga
       JOIN users u ON u.id = ga.user_id
      WHERE ga.user_id = $1`,
    [userId],
  );
  const row = rows[0];
  return row ? { ...row, github_id: Number(row.github_id) } : null;
}

/** Marks the stored token invalid (only if it is still the token this run used) and drops to the server token. */
async function invalidateToken(run: RunState): Promise<void> {
  await pool.query(
    `UPDATE github_accounts SET token_status = 'invalid' WHERE user_id = $1 AND access_token_enc = $2`,
    [run.userId, run.tokenEnc],
  );
  run.client = serverClient;
  run.usingUserToken = false;
  log.warn('CONTRIB', `user ${run.userId}: GitHub token rejected, marked invalid; falling back to the server token`);
}

async function prepareClient(run: RunState, acct: AccountRow): Promise<void> {
  if (acct.token_status === 'active') {
    try {
      const token = decryptToken(acct.access_token_enc);
      run.client = createGithubClient({ token, bucket: `user:${run.userId}` });
      run.usingUserToken = true;
      return;
    } catch (err) {
      // A missing / malformed key is a deployment problem: surface it instead of silently using the server token.
      if (/TOKEN_ENCRYPTION_KEY/.test(errMessage(err))) throw err;
      log.warn('CONTRIB', `user ${run.userId}: stored token cannot be decrypted (${errMessage(err)})`);
      await invalidateToken(run);
      return;
    }
  }
  run.client = serverClient;
  run.usingUserToken = false;
}

/**
 * Runs a GitHub call with the run's client. If the user's own token turns out to be revoked mid-run, the token
 * is marked invalid and the call is retried once on the server token. (Not for identity checks: asking the
 * server token "who am I" would answer with the server's account.)
 */
async function githubCall<T>(run: RunState, fn: (client: GithubClient) => Promise<T>): Promise<T> {
  try {
    return await fn(run.client);
  } catch (err) {
    if (err instanceof BadCredentialsError && run.usingUserToken) {
      await invalidateToken(run);
      return fn(run.client);
    }
    throw err;
  }
}

/** Current login for the numeric GitHub id, via the server token. Falls back to the stored login on transient errors. */
async function lookupLoginById(run: RunState, storedLogin: string): Promise<string> {
  try {
    const { data } = await serverClient.get<{ login?: string }>(`/user/${run.githubId}`);
    return data.login || storedLogin;
  } catch (err) {
    // Gone from GitHub (404): never fall back to the stored login, it may belong to someone else by now.
    if (err instanceof GithubHttpError) {
      log.warn('CONTRIB', `user ${run.userId}: could not look up current GitHub login (${errMessage(err)}); using stored login`);
      return storedLogin;
    }
    throw err;
  }
}

/**
 * Settles which login this run searches by. A renamed account must not keep being searched under its old
 * login (someone else may own it now), so the user's own token is asked first and the numeric id is the
 * fallback. Persists a changed login.
 */
async function resolveIdentity(run: RunState, storedLogin: string): Promise<void> {
  let login: string | null = null;

  if (run.usingUserToken) {
    try {
      const viewer = await getViewer(run.client);
      if (viewer.databaseId === run.githubId) {
        login = viewer.login;
      } else {
        log.warn('CONTRIB', `user ${run.userId}: stored token belongs to a different GitHub account; ignoring it`);
        await invalidateToken(run);
      }
    } catch (err) {
      if (!(err instanceof BadCredentialsError)) throw err;
      await invalidateToken(run);
    }
  }

  if (login === null) login = await lookupLoginById(run, storedLogin);

  run.login = login;
  if (login !== storedLogin) await persistLogin(run, login);
}

async function persistLogin(run: RunState, newLogin: string): Promise<void> {
  try {
    await withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE github_accounts SET login = $3 WHERE user_id = $1 AND github_id = $2`,
        [run.userId, run.githubId, newLogin],
      );
      if (res.rowCount === 0) throw new SyncStopped('GitHub account was disconnected');
      // users.github_username is unique (case-insensitive): evict any other user's unverified claim first
      await client.query(
        `UPDATE users SET github_username = NULL WHERE lower(github_username) = lower($1) AND id <> $2`,
        [newLogin, run.userId],
      );
      await client.query(`UPDATE users SET github_username = $1 WHERE id = $2`, [newLogin, run.userId]);
    });
    log.queue(`user ${run.userId}: GitHub login changed, now ${newLogin}`);
  } catch (err) {
    if (err instanceof SyncStopped) throw err;
    if (pgCode(err) === PG_UNIQUE_VIOLATION) {
      // Another verified account still holds that login (renamed away, not synced yet). Searching by the
      // current login is still right; the stored one is fixed once that account catches up.
      log.warn('CONTRIB', `user ${run.userId}: login ${newLogin} is held by another GitHub account row; keeping the stored login`);
      return;
    }
    throw err;
  }
}

async function markSyncing(userId: string, githubId: number): Promise<void> {
  const res = await pool.query(
    `UPDATE github_accounts SET sync_state = 'syncing' WHERE user_id = $1 AND github_id = $2`,
    [userId, githubId],
  );
  if (res.rowCount === 0) throw new SyncStopped('GitHub account was disconnected or re-linked');
}

/** Inside a window transaction: stop quietly when the account vanished or now points at another GitHub id. */
async function assertAccountCurrent(client: PoolClient, run: RunState): Promise<void> {
  const { rows } = await client.query<{ github_id: number }>(
    `SELECT github_id FROM github_accounts WHERE user_id = $1`,
    [run.userId],
  );
  if (!rows[0]) throw new SyncStopped('GitHub account was disconnected');
  if (Number(rows[0].github_id) !== run.githubId) throw new SyncStopped('GitHub account was re-linked');
}

/**
 * After a SyncStopped: if the user re-linked a DIFFERENT GitHub account while this run was writing, rows from
 * this run belong to the old identity (the re-link already wiped the old ones; these landed afterwards).
 */
async function purgeIfRelinked(run: RunState): Promise<void> {
  if (run.touched.size === 0) return;
  const { rows } = await pool.query<{ github_id: number }>(
    `SELECT github_id FROM github_accounts WHERE user_id = $1`,
    [run.userId],
  );
  if (!rows[0] || Number(rows[0].github_id) === run.githubId) return;
  await pool.query(
    `DELETE FROM contributions WHERE user_id = $1 AND source = 'github_sync' AND pr_node_id = ANY($2::text[])`,
    [run.userId, [...run.touched]],
  );
  await bumpStatsVersion();
}

// ─── Search windows ──────────────────────────────────────────────────────────

function buildWindows(from: Date, to: Date): Array<{ from: Date; to: Date }> {
  const out: Array<{ from: Date; to: Date }> = [];
  const end = Math.floor(to.getTime() / 1000) * 1000;
  let start = Math.floor(from.getTime() / 1000) * 1000;
  while (start < end) {
    const stop = Math.min(start + WINDOW_DAYS * MS_DAY, end);
    out.push({ from: new Date(start), to: new Date(stop) });
    start = stop + 1000; // search ranges are inclusive at both ends, whole seconds
  }
  return out;
}

/**
 * Every merged PR in [from, to]. A window that matches more than 1000 results (GitHub only serves the first
 * 1000) is split in half recursively, down to windows of about a day.
 */
async function collectWindow(
  run: RunState,
  from: Date,
  to: Date,
  out: Map<string, MergedPR>,
  summary: SyncSummary,
): Promise<void> {
  const search = (after: string | null) =>
    githubCall(run, (c) => searchMergedPullRequests(c, { login: run.login, from, to, after }));

  const first = await search(null);
  const spanMs = to.getTime() - from.getTime();

  if (first.issueCount > SEARCH_RESULT_CAP && spanMs >= 2 * MS_DAY) {
    const mid = new Date(Math.floor((from.getTime() + spanMs / 2) / 1000) * 1000);
    await collectWindow(run, from, mid, out, summary);
    await collectWindow(run, new Date(mid.getTime() + 1000), to, out, summary);
    return;
  }
  if (first.issueCount > SEARCH_RESULT_CAP) {
    summary.truncatedWindows++;
    log.warn('CONTRIB', `user ${run.userId}: ${first.issueCount} merged PRs in ${from.toISOString()}..${to.toISOString()}; only the first ${SEARCH_RESULT_CAP} are visible to search`);
  }

  for (const pr of first.prs) out.set(pr.nodeId, pr);
  let page = first;
  for (let pages = 1; page.hasNextPage && page.endCursor && pages < MAX_PAGES_PER_WINDOW; pages++) {
    page = await search(page.endCursor);
    for (const pr of page.prs) out.set(pr.nodeId, pr);
  }
}

// ─── Catalog lookups (read-only, done before a window's transaction) ─────────

async function loadExistingStatuses(nodeIds: string[]): Promise<Map<string, string>> {
  const { rows } = await pool.query<{ pr_node_id: string; status: string }>(
    `SELECT pr_node_id, status FROM contributions WHERE pr_node_id = ANY($1::text[])`,
    [nodeIds],
  );
  return new Map(rows.map((r) => [r.pr_node_id, r.status]));
}

/** Catalog repos matching the PRs' repos and the repos of the issues they close, keyed by lower(full_name). */
async function loadCatalogRepos(prs: MergedPR[]): Promise<Map<string, CatalogRepo>> {
  const names = new Set<string>();
  for (const pr of prs) {
    names.add(pr.repo.nameWithOwner.toLowerCase());
    for (const ref of pr.closingIssues) names.add(ref.repoNameWithOwner.toLowerCase());
  }
  const { rows } = await pool.query<CatalogRepo & { key: string }>(
    `SELECT id, owner, name, lower(full_name) AS key FROM repos WHERE lower(full_name) = ANY($1::text[])`,
    [[...names]],
  );
  return new Map(rows.map((r) => [r.key, { id: r.id, owner: r.owner, name: r.name }]));
}

const issueKey = (repoId: string, number: number) => `${repoId}#${number}`;

/**
 * Catalog issues the PRs close, keyed `repoId#number`. Issues not yet in the catalog are fetched and scored
 * (one GitHub call each); a failure for a single issue is logged and skipped, rate limits propagate.
 */
async function resolveCatalogIssues(
  prs: MergedPR[],
  repos: Map<string, CatalogRepo>,
): Promise<Map<string, CatalogIssue>> {
  const wanted = new Map<string, { repo: CatalogRepo; number: number }>();
  for (const pr of prs) {
    for (const ref of pr.closingIssues) {
      const repo = repos.get(ref.repoNameWithOwner.toLowerCase());
      if (repo) wanted.set(issueKey(repo.id, ref.number), { repo, number: ref.number });
    }
  }
  const found = new Map<string, CatalogIssue>();
  if (wanted.size === 0) return found;

  const entries = [...wanted.values()];
  const { rows } = await pool.query<{ id: string; repo_id: string; external_id: string; difficulty: string | null }>(
    `SELECT i.id, i.repo_id, i.external_id, i.difficulty_label::text AS difficulty
       FROM issues i
       JOIN unnest($1::uuid[], $2::text[]) AS w(repo_id, external_id)
         ON i.repo_id = w.repo_id AND i.external_id = w.external_id
      WHERE i.source = 'github'`,
    [entries.map((e) => e.repo.id), entries.map((e) => String(e.number))],
  );
  for (const r of rows) {
    found.set(issueKey(r.repo_id, Number(r.external_id)), {
      id: r.id,
      difficulty: isDifficulty(r.difficulty) ? r.difficulty : null,
    });
  }

  for (const [key, w] of wanted) {
    if (found.has(key)) continue;
    try {
      const issue = await ensureCatalogIssue(w.repo.id, w.repo.owner, w.repo.name, w.number);
      if (issue) found.set(key, { id: issue.id, difficulty: isDifficulty(issue.difficulty_label) ? issue.difficulty_label : null });
    } catch (err) {
      if (err instanceof RateLimitError || err instanceof BadCredentialsError) throw err;
      log.warn('CONTRIB', `could not add ${w.repo.owner}/${w.repo.name}#${w.number} to the catalog: ${errMessage(err)}`);
    }
  }
  return found;
}

// ─── Writing one window ──────────────────────────────────────────────────────

function upsertParams(
  userId: string,
  pr: MergedPR,
  repoId: string | null,
  score: ScoreResult,
  linkedIssueId: string | null,
  bonus: BonusPick | null,
): unknown[] {
  return [
    userId, pr.nodeId, pr.number, pr.url, pr.title, pr.createdAt, pr.mergedAt,
    pr.additions, pr.deletions, pr.changedFiles, pr.authorAssociation, pr.mergedByLogin,
    pr.repo.nameWithOwner, pr.repo.owner, pr.repo.databaseId, repoId, pr.repo.stars, pr.repo.primaryLanguage, pr.repo.isFork,
    linkedIssueId, bonus ? bonus.difficulty : null, score.basePoints, bonus ? bonus.points : 0,
    score.status, score.exclusionReason, SCORING.version,
  ];
}

interface WriteOutcome { inserted: boolean; bonus: boolean }

/**
 * Upserts one PR inside the window transaction, claiming a catalog bonus when it is available:
 *  - only counted PRs on rows that are not revoked/superseded can claim;
 *  - candidates are tried from the most valuable down, skipping issues whose bonus another row already holds;
 *  - the user's own legacy manual-claim row holding it is superseded in the same step;
 *  - a unique-violation race on the bonus index rolls back to a savepoint and moves on (finally: no bonus).
 */
async function writePr(
  client: PoolClient,
  run: RunState,
  pr: MergedPR,
  repoId: string | null,
  score: ScoreResult,
  linked: CatalogIssue[],
  frozen: boolean,
): Promise<WriteOutcome> {
  const claimable: BonusCandidate[] = score.status === 'counted' && !frozen
    ? linked.flatMap((l) => (l.difficulty ? [{ issueId: l.id, difficulty: l.difficulty }] : []))
    : [];

  for (let pick = pickBonus(claimable, POINTS); pick; ) {
    const issueId = pick.issueId;
    const holder = (await client.query<{ id: string; user_id: string; source: string; pr_node_id: string | null }>(
      FIND_BONUS_HOLDER_SQL, [issueId],
    )).rows[0];

    let supersedeId: string | null = null;
    const heldByOther = holder !== undefined && holder.pr_node_id !== pr.nodeId;
    if (heldByOther) {
      if (holder.source === 'legacy_resolve' && holder.user_id === run.userId) supersedeId = holder.id;
    }

    if (!heldByOther || supersedeId) {
      await client.query('SAVEPOINT contribution_bonus');
      try {
        if (supersedeId) await client.query(SUPERSEDE_LEGACY_SQL, [supersedeId, run.userId]);
        const res = await client.query<{ inserted: boolean }>(
          UPSERT_CONTRIBUTION_SQL,
          upsertParams(run.userId, pr, repoId, score, issueId, pick),
        );
        await client.query('RELEASE SAVEPOINT contribution_bonus');
        return { inserted: res.rows[0]!.inserted, bonus: true };
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT contribution_bonus');
        await client.query('RELEASE SAVEPOINT contribution_bonus');
        if (pgCode(err) !== PG_UNIQUE_VIOLATION || pgConstraint(err) !== BONUS_INDEX) throw err;
        log.warn('CONTRIB', `bonus for issue ${issueId} was claimed concurrently; PR ${pr.url} gets no bonus for it`);
      }
    }

    const rest = claimable.filter((c) => c.issueId !== issueId);
    claimable.length = 0;
    claimable.push(...rest);
    pick = pickBonus(claimable, POINTS);
  }

  const res = await client.query<{ inserted: boolean }>(
    UPSERT_CONTRIBUTION_SQL,
    upsertParams(run.userId, pr, repoId, score, linked[0]?.id ?? null, null),
  );
  return { inserted: res.rows[0]!.inserted, bonus: false };
}

/** Scores and stores one window's PRs plus the cap pass for the days they fall on, in a single transaction. */
async function processWindow(run: RunState, prs: MergedPR[], summary: SyncSummary): Promise<void> {
  const eligible = prs
    .filter((pr) => !pr.repo.isPrivate)
    // earliest merge first: within a window the earliest PR closing a catalog issue wins its bonus
    .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt) || a.number - b.number);
  if (eligible.length === 0) return;

  const existing = await loadExistingStatuses(eligible.map((p) => p.nodeId));
  const repos = await loadCatalogRepos(eligible);
  const issues = await resolveCatalogIssues(eligible, repos);

  const days = new Set<string>();
  const outcome = { inserted: 0, updated: 0, excluded: 0, bonuses: 0, newlyCapped: 0, released: 0 };

  await withTransaction(async (client) => {
    await assertAccountCurrent(client, run);

    for (const pr of eligible) {
      const score = scoreContribution(pr, { authorLogin: run.login, minRepoStars: SCORING.minRepoStars });
      const repoId = repos.get(pr.repo.nameWithOwner.toLowerCase())?.id ?? null;

      const linked: CatalogIssue[] = [];
      for (const ref of pr.closingIssues) {
        const repo = repos.get(ref.repoNameWithOwner.toLowerCase());
        const issue = repo ? issues.get(issueKey(repo.id, ref.number)) : undefined;
        if (issue && !linked.some((l) => l.id === issue.id)) linked.push(issue);
      }

      const prev = existing.get(pr.nodeId);
      const frozen = prev === 'revoked' || prev === 'superseded';
      const written = await writePr(client, run, pr, repoId, score, linked, frozen);

      if (written.inserted) outcome.inserted++; else outcome.updated++;
      if (score.status === 'excluded') outcome.excluded++;
      if (written.bonus) outcome.bonuses++;
      days.add(utcDay(pr.mergedAt));
    }

    const capped = await client.query<{ new_status: string }>(
      CAP_PASS_SQL,
      [run.userId, [...days], SCORING.perRepoDailyCap, SCORING.dailyCap],
    );
    for (const row of capped.rows) {
      if (row.new_status === 'capped') outcome.newlyCapped++; else outcome.released++;
    }
  });

  for (const pr of eligible) run.touched.add(pr.nodeId);
  summary.inserted += outcome.inserted;
  summary.updated += outcome.updated;
  summary.excluded += outcome.excluded;
  summary.bonuses += outcome.bonuses;
  summary.newlyCapped += outcome.newlyCapped;
  summary.releasedFromCap += outcome.released;
}

// ─── First-sync legacy verification ──────────────────────────────────────────

const PR_URL_RE = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i;

/**
 * Manual "resolve" claims predate OAuth: anyone could claim any PR. Now that the identity is verified, revoke
 * the claims whose PR was not authored by this GitHub account (or was never merged). 404s, unparsable URLs and
 * API errors leave the row alone; `complete` is false when any check could not be made, so it is retried later.
 * Rate limits propagate (the job is retried after the window resets; the pass is idempotent).
 */
async function verifyLegacyClaims(run: RunState, summary: SyncSummary): Promise<{ complete: boolean }> {
  const { rows } = await pool.query<{ id: string; pr_url: string }>(LEGACY_TO_VERIFY_SQL, [run.userId]);
  let complete = true;

  for (const row of rows) {
    const m = PR_URL_RE.exec(row.pr_url);
    if (!m) continue;
    summary.legacyChecked++;
    try {
      const pr = await githubService.getPullRequestAuthor(m[1]!, m[2]!, parseInt(m[3]!, 10));
      if (pr && ((pr.login ?? '').toLowerCase() !== run.login.toLowerCase() || !pr.merged)) {
        await pool.query(REVOKE_LEGACY_SQL, [row.id]);
        summary.legacyRevoked++;
      }
    } catch (err) {
      if (err instanceof RateLimitError || err instanceof BadCredentialsError) throw err;
      if (!(err instanceof GithubNotFoundError)) complete = false;
      log.warn('CONTRIB', `user ${run.userId}: could not verify legacy claim ${row.pr_url}: ${errMessage(err)}`);
    }
  }
  return { complete };
}

// ─── The sync ────────────────────────────────────────────────────────────────

function syncFrom(acct: AccountRow, reason: string, now: Date): Date {
  if (acct.contrib_synced_through) {
    const incremental = acct.contrib_synced_through.getTime() - OVERLAP_DAYS * MS_DAY;
    const from = reason === 'reconcile' ? Math.min(incremental, now.getTime() - RECONCILE_DAYS * MS_DAY) : incremental;
    return new Date(from);
  }
  // Never synced (even a reconcile must do the full backfill, or the history would be skipped for good)
  return new Date(now.getTime() - SCORING.backfillDays * MS_DAY);
}

function nextSyncAt(lastSeenAt: Date | null): Date {
  const active = lastSeenAt !== null && Date.now() - lastSeenAt.getTime() < ACTIVE_USER_WINDOW_MS;
  const interval = active ? ACTIVE_SYNC_INTERVAL_MS : IDLE_SYNC_INTERVAL_MS;
  return new Date(Date.now() + interval * (1 + Math.random() * SYNC_JITTER));
}

async function recordFailure(userId: string, err: unknown): Promise<void> {
  try {
    if (err instanceof RateLimitError) {
      // Not a failure: the queue delays the job until the window resets. Keep the account due then, not "error".
      await pool.query(
        `UPDATE github_accounts
            SET sync_state = 'pending', last_error = NULL, next_sync_at = GREATEST(NOW(), $2::timestamptz)
          WHERE user_id = $1`,
        [userId, err.resetAt],
      );
      return;
    }
    await pool.query(
      `UPDATE github_accounts
          SET sync_state = 'error', last_error = $2, next_sync_at = NOW() + $3::int * INTERVAL '1 millisecond'
        WHERE user_id = $1`,
      [userId, errMessage(err).slice(0, 500), FAILURE_RETRY_MS],
    );
  } catch (dbErr) {
    log.warn('CONTRIB', `user ${userId}: could not record sync failure: ${errMessage(dbErr)}`);
  }
}

async function runSync(run: RunState, acct: AccountRow, reason: string): Promise<SyncSummary> {
  const summary: SyncSummary = {
    windows: 0, prsSeen: 0, inserted: 0, updated: 0, excluded: 0, bonuses: 0,
    newlyCapped: 0, releasedFromCap: 0, truncatedWindows: 0, legacyChecked: 0, legacyRevoked: 0,
  };

  await markSyncing(run.userId, run.githubId);
  await prepareClient(run, acct);
  await resolveIdentity(run, acct.login);

  // Legacy claims first: a revoked claim frees its issue bonus for the synced PR that really closed it
  let backfillDone = acct.backfill_done;
  if (!acct.backfill_done) {
    const { complete } = await verifyLegacyClaims(run, summary);
    backfillDone = complete;
  }

  const to = new Date();
  const from = syncFrom(acct, reason, to);

  for (const window of buildWindows(from, to)) {
    summary.windows++;
    const found = new Map<string, MergedPR>();
    await collectWindow(run, window.from, window.to, found, summary);
    summary.prsSeen += found.size;
    await processWindow(run, [...found.values()], summary);
  }

  const res = await pool.query(
    `UPDATE github_accounts
        SET contrib_synced_through = $3,
            backfill_done          = (backfill_done OR $4::boolean),
            last_synced_at         = NOW(),
            sync_state             = 'ok',
            last_error             = NULL,
            next_sync_at           = $5
      WHERE user_id = $1 AND github_id = $2`,
    [run.userId, run.githubId, to, backfillDone, nextSyncAt(acct.last_seen_at)],
  );
  if (res.rowCount === 0) throw new SyncStopped('GitHub account was disconnected or re-linked');

  await bumpStatsVersion();
  return summary;
}

/**
 * Pulls one user's merged PRs from GitHub into `contributions` (the single source of truth for stats):
 * score each PR, link catalog issues for the difficulty bonus, apply the daily caps, advance the watermark.
 * Idempotent: any run can be repeated or retried. Throws on failure (after recording it on the account) so
 * BullMQ can retry / delay it; returns quietly when there is no account or it vanishes mid-run.
 */
export async function syncUserContributions(userId: string, reason: UserSyncReason | string): Promise<void> {
  const acct = await loadAccount(userId);
  if (!acct) {
    log.queue(`sync-user ${userId} (${reason}): no connected GitHub account, nothing to do`);
    return;
  }

  const run: RunState = {
    userId,
    githubId: acct.github_id,
    login: acct.login,
    client: serverClient,
    usingUserToken: false,
    tokenEnc: acct.access_token_enc,
    touched: new Set(),
  };
  const startedAt = Date.now();

  try {
    const s = await runSync(run, acct, reason);
    log.queue(
      `sync-user ${userId} (${reason}${run.usingUserToken ? '' : ', server token'}): ${s.windows} windows, ${s.prsSeen} PRs seen, ` +
      `${s.inserted} inserted, ${s.updated} updated, ${s.excluded} excluded, ${s.newlyCapped} capped, ${s.bonuses} bonus` +
      `${s.legacyChecked > 0 ? `, legacy ${s.legacyRevoked}/${s.legacyChecked} revoked` : ''}` +
      `${s.truncatedWindows > 0 ? `, ${s.truncatedWindows} truncated windows` : ''} (${Date.now() - startedAt}ms)`,
    );
  } catch (err) {
    if (err instanceof SyncStopped) {
      await purgeIfRelinked(run).catch((e) => log.warn('CONTRIB', `user ${userId}: cleanup failed: ${errMessage(e)}`));
      log.queue(`sync-user ${userId} (${reason}): stopped, ${err.message}`);
      return;
    }
    await recordFailure(userId, err);
    throw err;
  }
}

// ─── Maintenance ─────────────────────────────────────────────────────────────

/**
 * Nightly reconciliation: queue a 'reconcile' sync (re-scans at least the last 30 days, which also re-runs the
 * cap pass for those days) for every connected account, spread out so GitHub is not hit all at once. Accounts
 * with an invalid token are included: they sync through the server token.
 */
export async function reconcileAll(): Promise<void> {
  const { rows } = await pool.query<{ user_id: string }>(
    `SELECT user_id FROM github_accounts ORDER BY user_id`,
  );

  let queued = 0;
  await inBatches(rows, async ({ user_id }, i) => {
    const delayMs = Math.min(i * RECONCILE_SPREAD_MS, RECONCILE_MAX_DELAY_MS);
    const res = await enqueueUserSync({ userId: user_id, reason: 'reconcile' }, { delayMs });
    if (res.queued) queued++;
  });
  log.queue(`reconcileAll: ${rows.length} accounts, ${queued} newly queued`);
}

/**
 * Re-scores every synced contribution whose scoring_version is behind SCORING.version, from the stored PR facts
 * (no GitHub calls), then re-runs the cap pass for each affected user and invalidates the stats cache.
 * Legacy manual claims are not touched; revoked/superseded rows only get the new version stamped.
 */
export async function recomputeScores(): Promise<void> {
  const { rows: users } = await pool.query<{ user_id: string; login: string }>(
    `SELECT DISTINCT c.user_id, COALESCE(ga.login, u.github_username, '') AS login
       FROM contributions c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN github_accounts ga ON ga.user_id = c.user_id
      WHERE c.source = 'github_sync' AND c.scoring_version < $1`,
    [SCORING.version],
  );

  let rowsUpdated = 0;
  let capChanges = 0;
  for (const user of users) {
    await withTransaction(async (client) => {
      const { rows } = await client.query<{
        id: string; additions: number; deletions: number; author_association: string | null; merged_by: string | null;
        repo_owner: string; repo_is_fork: boolean; repo_stars: number; status: string;
      }>(RECOMPUTE_FETCH_SQL, [user.user_id, SCORING.version]);
      if (rows.length === 0) return;

      const ids: string[] = [];
      const base: number[] = [];
      const status: string[] = [];
      const reason: Array<string | null> = [];
      for (const r of rows) {
        const score = scoreContribution(
          {
            additions: r.additions,
            deletions: r.deletions,
            authorAssociation: r.author_association,
            mergedByLogin: r.merged_by,
            repo: { owner: r.repo_owner, isFork: r.repo_is_fork, stars: r.repo_stars },
          },
          { authorLogin: user.login, minRepoStars: SCORING.minRepoStars },
        );
        ids.push(r.id);
        base.push(score.basePoints);
        // a capped PR stays capped until the cap pass below decides again
        status.push(score.status === 'excluded' ? 'excluded' : r.status === 'capped' ? 'capped' : 'counted');
        reason.push(score.exclusionReason);
      }

      await client.query(RECOMPUTE_UPDATE_SQL, [ids, base, status, reason, SCORING.version]);
      const capped = await client.query(CAP_PASS_SQL, [user.user_id, null, SCORING.perRepoDailyCap, SCORING.dailyCap]);
      rowsUpdated += rows.length;
      capChanges += capped.rowCount ?? 0;
    });
  }

  if (rowsUpdated > 0) await bumpStatsVersion();
  log.queue(`recomputeScores: ${rowsUpdated} contributions re-scored for ${users.length} users (${capChanges} cap changes) at version ${SCORING.version}`);
}
