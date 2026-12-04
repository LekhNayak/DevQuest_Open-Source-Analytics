import type { PoolClient } from 'pg';
import { pool } from '../db/client';
import { githubService, MappedRepo, RateLimitError, GithubNotFoundError } from './githubService';
import { syncIssuesIncremental } from './issueService';
import { bumpStatsVersion } from '../lib/statsCache';
import { log } from '../lib/logger';

const CONTRIBUTOR_MAX_PAGES = 5;
/** repo_languages.bytes is a 32-bit INT. */
const INT_MAX = 2_147_483_647;
const MAX_ERROR_LENGTH = 500;
/** repos.issues_last_error is shown in the UI and /api/health: keep it to one short line. */
const MAX_ISSUES_ERROR_LENGTH = 300;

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

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ─── Repo upsert ─────────────────────────────────────────────────────────────

// full_name is UNIQUE too. When the repo (matched by github_id) was renamed to a name another row
// already holds, keep the old owner/name/full_name instead of failing the whole upsert.
const NAME_IS_FREE =
  'NOT EXISTS (SELECT 1 FROM repos o WHERE o.full_name = EXCLUDED.full_name AND o.id <> repos.id)';

function isFullNameConflict(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string } | null;
  return e?.code === '23505' && e.constraint === 'repos_full_name_key';
}

/**
 * Inserts or updates a repo by its GitHub id, so renames and transfers update the row in place.
 * Sets meta_synced_at. Returns the row id.
 */
export async function upsertRepo(data: MappedRepo): Promise<{ id: string }> {
  const params = [
    data.github_id, data.owner, data.name, data.full_name,
    data.description, data.language, data.stars, data.forks,
    data.watchers, data.open_issues_count, data.license,
    data.topics, data.default_branch, data.homepage, data.github_url,
  ];

  try {
    const { rows } = await pool.query<{ id: string; full_name: string }>(
      `INSERT INTO repos (
         github_id, owner, name, full_name, description, language,
         stars, forks, watchers, open_issues_count, license, topics,
         default_branch, homepage, github_url, meta_synced_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, NOW())
       ON CONFLICT (github_id) DO UPDATE SET
         owner             = CASE WHEN ${NAME_IS_FREE} THEN EXCLUDED.owner     ELSE repos.owner     END,
         name              = CASE WHEN ${NAME_IS_FREE} THEN EXCLUDED.name      ELSE repos.name      END,
         full_name         = CASE WHEN ${NAME_IS_FREE} THEN EXCLUDED.full_name ELSE repos.full_name END,
         description       = EXCLUDED.description,
         language          = EXCLUDED.language,
         stars             = EXCLUDED.stars,
         forks             = EXCLUDED.forks,
         watchers          = EXCLUDED.watchers,
         open_issues_count = EXCLUDED.open_issues_count,
         license           = EXCLUDED.license,
         topics            = EXCLUDED.topics,
         default_branch    = EXCLUDED.default_branch,
         homepage          = EXCLUDED.homepage,
         github_url        = EXCLUDED.github_url,
         meta_synced_at    = NOW(),
         updated_at        = NOW()
       RETURNING id, full_name`,
      params,
    );
    if (rows[0].full_name !== data.full_name) {
      log.warn('REPO', `${rows[0].full_name} is now ${data.full_name} on GitHub, but that name is already used by another row; rename skipped`);
    }
    return { id: rows[0].id };
  } catch (err) {
    if (!isFullNameConflict(err)) throw err;

    // A row with this full_name exists under a different github_id (seeded with a placeholder id, or
    // the name was reused). Adopt the real GitHub id for it.
    const { rows } = await pool.query<{ id: string }>(
      `UPDATE repos SET
         github_id = $1, owner = $2, name = $3,
         description = $5, language = $6, stars = $7, forks = $8, watchers = $9,
         open_issues_count = $10, license = $11, topics = $12, default_branch = $13,
         homepage = $14, github_url = $15, meta_synced_at = NOW(), updated_at = NOW()
       WHERE full_name = $4
       RETURNING id`,
      params,
    );
    if (!rows[0]) throw err; // deleted in between: surface the original conflict
    log.warn('REPO', `${data.full_name}: existing row ${rows[0].id} adopted GitHub id ${data.github_id}`);
    return { id: rows[0].id };
  }
}

// ─── Languages ───────────────────────────────────────────────────────────────

async function syncLanguages(repoId: string, owner: string, repo: string): Promise<void> {
  const languages = await githubService.getRepoLanguages(owner, repo, { fresh: true });

  await withTransaction(async (client) => {
    await client.query('DELETE FROM repo_languages WHERE repo_id = $1', [repoId]);

    if (languages.length > 0) {
      const values = languages
        .map((_, i) => `($${i * 4 + 1}, $${i * 4 + 2}, $${i * 4 + 3}, $${i * 4 + 4})`)
        .join(', ');
      const params = languages.flatMap(({ language, bytes, percentage }) => [
        repoId, language, Math.min(bytes, INT_MAX), percentage,
      ]);
      await client.query(
        `INSERT INTO repo_languages (repo_id, language, bytes, percentage) VALUES ${values}`,
        params,
      );
    }

    await client.query('UPDATE repos SET languages_synced_at = NOW() WHERE id = $1', [repoId]);
  });
}

// ─── Contributors ─────────────────────────────────────────────────────────────

export async function syncContributors(repoId: string, owner: string, repo: string): Promise<void> {
  const fetched = await githubService.getAllContributors(owner, repo, CONTRIBUTOR_MAX_PAGES);
  const contributors = [...new Map(fetched.map((c) => [c.login, c])).values()];

  await withTransaction(async (client) => {
    await client.query('DELETE FROM repo_contributors WHERE repo_id = $1', [repoId]);

    if (contributors.length > 0) {
      const values = contributors
        .map((_, i) => `($${i * 4 + 1}, $${i * 4 + 2}, $${i * 4 + 3}, $${i * 4 + 4})`)
        .join(', ');
      const params = contributors.flatMap(({ login, avatar_url, contributions }) => [
        repoId, login, avatar_url, contributions,
      ]);
      await client.query(
        `INSERT INTO repo_contributors (repo_id, github_username, github_avatar_url, contributions)
         VALUES ${values}`,
        params,
      );
    }

    await client.query('UPDATE repos SET contributors_synced_at = NOW() WHERE id = $1', [repoId]);
  });
}

// ─── README ───────────────────────────────────────────────────────────────────

async function syncReadme(repoId: string, owner: string, repo: string): Promise<void> {
  const readme = await githubService.getRepoReadme(owner, repo, { fresh: true });
  await pool.query('UPDATE repos SET readme_content = $1 WHERE id = $2', [readme.replaceAll('\u0000', ''), repoId]);
}

// ─── Full sync ────────────────────────────────────────────────────────────────

/**
 * Runs one non-essential step. A failure is logged and swallowed (the next sync retries it), except
 * for rate limiting, which must reach the worker so it can pause and retry the whole job.
 */
async function optionalStep(label: string, fullName: string, step: () => Promise<void>): Promise<void> {
  try {
    await step();
  } catch (err) {
    if (err instanceof RateLimitError) throw err;
    if (err instanceof GithubNotFoundError) return; // e.g. a repo without a README
    log.warn('REPO', `${fullName}: ${label} sync failed (continuing): ${errorMessage(err)}`);
  }
}

async function setRepoState(repoId: string, state: string, error: string | null | undefined): Promise<void> {
  try {
    if (error === undefined) {
      await pool.query('UPDATE repos SET sync_state = $2 WHERE id = $1', [repoId, state]);
    } else {
      await pool.query('UPDATE repos SET sync_state = $2, sync_error = $3 WHERE id = $1', [repoId, state, error]);
    }
  } catch (dbErr) {
    // Never let bookkeeping hide the error that is being handled
    log.error('REPO', `could not record sync state "${state}" for ${repoId}: ${errorMessage(dbErr)}`);
  }
}

/** Defence in depth: nothing that looks like a credential may end up in a column the UI displays. */
function redactSecrets(text: string): string {
  return text
    .replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '[token]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+:[^\s/@]+@\S+/gi, '[url]');
}

/** "BadCredentialsError: GitHub rejected the credentials for bucket "server"" — class and message, one line. */
function describeSyncError(err: unknown): string {
  const kind = err instanceof Error ? err.name : 'Error';
  return redactSecrets(`${kind}: ${errorMessage(err)}`).replace(/\s+/g, ' ').trim().slice(0, MAX_ISSUES_ERROR_LENGTH);
}

/**
 * Remembers why a repo's last sync failed (cleared by the next successful one), so a bad GitHub token or
 * a rate limit is visible in the UI and /api/health instead of silently freezing the catalog.
 */
async function recordIssueSyncError(repoId: string, err: unknown): Promise<void> {
  try {
    await pool.query(
      'UPDATE repos SET issues_last_error = $2, issues_last_error_at = NOW() WHERE id = $1',
      [repoId, describeSyncError(err)],
    );
  } catch (dbErr) {
    // Never let bookkeeping hide the error that is being handled
    log.error('REPO', `could not record the sync error for ${repoId}: ${errorMessage(dbErr)}`);
  }
}

/**
 * Full refresh of one catalog repo: metadata (upserted by github_id), languages, contributors,
 * README and issues. Metadata and issue failures are fatal (state 'error', error rethrown so BullMQ
 * retries and workers/errorHandling.ts can react to rate limits); languages, contributors and README
 * failures are logged and skipped. A fatal failure of any kind (credentials and rate limits included)
 * is also written to issues_last_error / issues_last_error_at, which a successful sync clears.
 * Bumps the stats cache version when done.
 */
export async function syncRepoFull(repoId: string, owner: string, name: string): Promise<void> {
  const { rows: previous } = await pool.query<{ prev: string }>(
    `UPDATE repos r SET sync_state = 'syncing'
       FROM (SELECT id, sync_state AS prev FROM repos WHERE id = $1) o
      WHERE r.id = o.id
      RETURNING o.prev`,
    [repoId],
  );
  if (!previous[0]) {
    log.warn('REPO', `${owner}/${name}: repo ${repoId} no longer exists, skipping sync`);
    return;
  }
  const previousState = previous[0].prev;

  let targetId = repoId;
  try {
    // 1. Metadata (fatal)
    const meta = await githubService.getRepo(owner, name, { fresh: true });
    const { id } = await upsertRepo(meta);

    if (id !== repoId) {
      // GitHub resolved the job's owner/name to a repo we already track under another row
      log.warn('REPO', `${owner}/${name}: row ${repoId} resolves to ${meta.full_name} (row ${id}); syncing that one`);
      await setRepoState(repoId, 'error', `Duplicate of ${meta.full_name}`);
      await setRepoState(id, 'syncing', undefined);
      targetId = id;
    }

    // From here on use GitHub's canonical owner/name (the job may carry a pre-rename one)
    const { owner: o, name: n, full_name: fullName } = meta;

    // 2-4. Languages, contributors, README (best effort)
    await optionalStep('languages', fullName, () => syncLanguages(targetId, o, n));
    await optionalStep('contributors', fullName, () => syncContributors(targetId, o, n));
    await optionalStep('readme', fullName, () => syncReadme(targetId, o, n));

    // 5. Issues (fatal)
    await syncIssuesIncremental(targetId, o, n);

    await pool.query(
      `UPDATE repos
          SET sync_state = 'ready', sync_error = NULL,
              issues_last_error = NULL, issues_last_error_at = NULL
        WHERE id = $1`,
      [targetId],
    );
    await bumpStatsVersion();
  } catch (err) {
    await recordIssueSyncError(targetId, err);
    if (err instanceof RateLimitError) {
      // The job is retried when the window reopens: don't show an error meanwhile
      await setRepoState(targetId, previousState === 'syncing' ? 'pending' : previousState, undefined);
    } else {
      await setRepoState(targetId, 'error', errorMessage(err).slice(0, MAX_ERROR_LENGTH));
    }
    throw err;
  }
}

/** Looks a repo up on GitHub, stores it and runs a full sync. Returns the repo id. */
export async function syncRepo(owner: string, repo: string): Promise<string> {
  const repoData = await githubService.getRepo(owner, repo);
  const { id } = await upsertRepo(repoData);
  await syncRepoFull(id, repoData.owner, repoData.name);
  return id;
}
