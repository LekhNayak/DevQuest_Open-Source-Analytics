import { pool } from '../db/client';
import { githubService, MappedRepo } from './githubService';
import { syncRepoIssues } from './issueService';

// ─── Repo upsert ─────────────────────────────────────────────────────────────

export async function upsertRepo(data: MappedRepo): Promise<{ id: string }> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO repos (
       github_id, owner, name, full_name, description, language,
       stars, forks, watchers, open_issues_count, license, topics,
       default_branch, homepage, github_url
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT (full_name) DO UPDATE SET
       github_id         = EXCLUDED.github_id,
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
       updated_at        = NOW()
     RETURNING id`,
    [
      data.github_id, data.owner, data.name, data.full_name,
      data.description, data.language, data.stars, data.forks,
      data.watchers, data.open_issues_count, data.license,
      data.topics, data.default_branch, data.homepage, data.github_url,
    ],
  );
  return rows[0];
}

// ─── Languages ───────────────────────────────────────────────────────────────

async function syncLanguages(repoId: string, owner: string, repo: string): Promise<void> {
  const languages = await githubService.getRepoLanguages(owner, repo);

  await pool.query('DELETE FROM repo_languages WHERE repo_id = $1', [repoId]);

  if (languages.length === 0) return;

  const values = languages
    .map((_, i) => `($${i * 4 + 1}, $${i * 4 + 2}, $${i * 4 + 3}, $${i * 4 + 4})`)
    .join(', ');

  const params = languages.flatMap(({ language, bytes, percentage }) => [
    repoId, language, bytes, percentage,
  ]);

  await pool.query(
    `INSERT INTO repo_languages (repo_id, language, bytes, percentage) VALUES ${values}`,
    params,
  );
}

// ─── Contributors ─────────────────────────────────────────────────────────────

export async function syncContributors(repoId: string, owner: string, repo: string): Promise<void> {
  const contributors = await githubService.getRepoContributors(owner, repo);

  await pool.query('DELETE FROM repo_contributors WHERE repo_id = $1', [repoId]);

  if (contributors.length === 0) return;

  const values = contributors
    .map((_, i) => `($${i * 4 + 1}, $${i * 4 + 2}, $${i * 4 + 3}, $${i * 4 + 4})`)
    .join(', ');

  const params = contributors.flatMap(({ login, avatar_url, contributions }) => [
    repoId, login, avatar_url, contributions,
  ]);

  await pool.query(
    `INSERT INTO repo_contributors (repo_id, github_username, github_avatar_url, contributions)
     VALUES ${values}`,
    params,
  );
}

// ─── README ───────────────────────────────────────────────────────────────────

async function syncReadme(repoId: string, owner: string, repo: string): Promise<void> {
  try {
    const readme = await githubService.getRepoReadme(owner, repo);
    await pool.query('UPDATE repos SET readme_content = $1 WHERE id = $2', [readme, repoId]);
  } catch {
    // README is optional — 404 is common, just skip
  }
}

// ─── Full sync ────────────────────────────────────────────────────────────────

export async function syncRepo(owner: string, repo: string): Promise<string> {
  const repoData = await githubService.getRepo(owner, repo);
  const { id: repoId } = await upsertRepo(repoData);

  await Promise.all([
    syncLanguages(repoId, owner, repo),
    syncContributors(repoId, owner, repo),
    syncReadme(repoId, owner, repo),
    syncRepoIssues(repoId, owner, repo),
  ]);

  return repoId;
}
