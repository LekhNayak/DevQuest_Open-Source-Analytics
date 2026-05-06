import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

import { Queue, Worker, Job } from 'bullmq';
import { pool } from '../db/client';
import { syncRepoIssues, syncRepoIssuesRemaining } from '../services/issueService';
import { syncContributors } from '../services/repoService';
import { log } from '../lib/logger';

// ─── Redis connection (ioredis-compatible options required by BullMQ) ─────────

const _url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');

const connection = {
  host:                 _url.hostname,
  port:                 parseInt(_url.port || '6379', 10),
  password:             _url.password || undefined,
  username:             _url.username || undefined,
  maxRetriesPerRequest: null as null,
  enableOfflineQueue:   false,
  retryStrategy:        (times: number) => Math.min(times * 100, 3000),
  ...((_url.protocol === 'rediss:') && { tls: {} }),
};

// ─── Job data shapes ──────────────────────────────────────────────────────────

export interface SyncIssuesData {
  repoId: string;
  owner:  string;
  name:   string;
}

export interface SyncRemainingData {
  repoId: string;
  owner:  string;
  name:   string;
}

export interface SyncContributorsData {
  repoId: string;
  owner:  string;
  name:   string;
}

export interface InvalidateSonarqubeData {
  repoId:   string;
  fullName: string;
}

type RepoSyncJobData = SyncIssuesData | SyncRemainingData | SyncContributorsData | InvalidateSonarqubeData;

// ─── Queue ────────────────────────────────────────────────────────────────────

export const repoSyncQueue = new Queue<RepoSyncJobData>('repo-sync', {
  connection,
  defaultJobOptions: {
    removeOnComplete: { count: 10 },
    removeOnFail:     { count: 20 },
  },
});

// ─── Worker ───────────────────────────────────────────────────────────────────

const worker = new Worker<RepoSyncJobData>(
  'repo-sync',
  async (job: Job<RepoSyncJobData>) => {
    switch (job.name) {
      case 'sync-issues': {
        const { repoId, owner, name } = job.data as SyncIssuesData;
        await syncRepoIssues(repoId, owner, name);
        log.queue(`${owner}/${name} — full issues sync complete`);
        break;
      }

      case 'sync-github-remaining': {
        const { repoId, owner, name } = job.data as SyncRemainingData;
        await syncRepoIssuesRemaining(repoId, owner, name);
        log.queue(`${owner}/${name} — remaining GitHub issues sync complete`);
        break;
      }

      case 'sync-contributors': {
        const { repoId, owner, name } = job.data as SyncContributorsData;
        await syncContributors(repoId, owner, name);
        log.queue(`${owner}/${name} — contributors sync complete`);
        break;
      }

      case 'invalidate-sonarqube': {
        const { repoId, fullName } = job.data as InvalidateSonarqubeData;
        await pool.query(
          'UPDATE repos SET sonarqube_cache_valid = FALSE WHERE id = $1',
          [repoId],
        );
        log.queue(`SonarQube cache invalidated for ${fullName}`);
        break;
      }
    }
  },
  { connection, concurrency: 2 },
);

worker.on('failed', (job, err) => {
  log.error('QUEUE', `job '${job?.name}' failed: ${err.message}`);
});

worker.on('error', (err) => {
  log.error('QUEUE', `worker error: ${err.message}`);
});
