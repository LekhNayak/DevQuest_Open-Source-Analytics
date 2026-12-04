import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

import { pool } from './client';
import { githubService } from '../services/githubService';
import { upsertRepo } from '../services/repoService';
import { enqueueRepoSync, repoSyncQueue } from '../queues/queues';

// Identity only: stars, forks, issue counts, topics etc. come from GitHub (fetched
// below and then kept fresh by the repo-sync worker), never from hardcoded numbers.
const SEED_REPOS: { owner: string; name: string }[] = [
  { owner: 'facebook',     name: 'react' },
  { owner: 'expressjs',    name: 'express' },
  { owner: 'vercel',       name: 'next.js' },
  { owner: 'vitejs',       name: 'vite' },
  { owner: 'tailwindlabs', name: 'tailwindcss' },
  { owner: 'the404packet', name: 'beetle' },
];

async function seed(): Promise<number> {
  let failures = 0;

  console.log('Seeding repos…');

  for (const { owner, name } of SEED_REPOS) {
    const fullName = `${owner}/${name}`;

    try {
      // repos.github_id is NOT NULL UNIQUE, so the real id has to come from GitHub.
      const meta = await githubService.getRepo(owner, name);
      const { id: repoId } = await upsertRepo(meta);

      // Featured repos are refreshed hourly by the scheduler even when nobody watches them.
      await pool.query('UPDATE repos SET is_featured = TRUE WHERE id = $1', [repoId]);

      const { queued } = await enqueueRepoSync({ repoId, owner, name, reason: 'seed' });
      console.log(`  seeded  ${fullName}  (sync ${queued ? 'queued' : 'not queued'})`);
    } catch (err) {
      failures += 1;
      console.error(`  FAILED  ${fullName}:`, err instanceof Error ? err.message : err);
    }
  }

  return failures;
}

async function main(): Promise<void> {
  let exitCode = 0;

  try {
    const failures = await seed();
    if (failures > 0) {
      console.error(`\nSeed finished with ${failures} failure(s).`);
      exitCode = 1;
    } else {
      console.log('\nSeed complete.');
    }
  } catch (err) {
    console.error('Seed failed:', err);
    exitCode = 1;
  } finally {
    try { await repoSyncQueue.close(); } catch { /* ignore */ }
    try { await pool.end(); } catch { /* ignore */ }
    // The queue/redis connections are shared module singletons that would keep the event
    // loop alive, so exit explicitly.
    process.exit(exitCode);
  }
}

void main();
