import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

import { log } from './lib/logger';
import { pool } from './db/client';
import { getRedis } from './lib/redis';
import { generalLimiter } from './middleware/rateLimiter';
import authRouter        from './routes/auth';
import onboardingRouter  from './routes/onboarding';
import reposRouter       from './routes/repos';
import issuesRouter      from './routes/issues';
import hintsRouter       from './routes/hints';
import leaderboardRouter from './routes/leaderboard';
import webhooksRouter    from './routes/webhooks';
import usersRouter       from './routes/users';
import meRouter          from './routes/me';
import statsRouter       from './routes/stats';
import metaRouter        from './routes/meta';
import groupsRouter      from './routes/groups';
import cronRouter        from './routes/cron';
import { ensureCollegeGroups } from './services/groupService';
import { DRAIN_LAST_KEY, isDrainMode, onVercel } from './serverless/mode';
import { drainTick } from './serverless/trigger';

// Last-resort logging. An unhandled rejection (e.g. a forgotten await in a route) must not
// take the API down; an uncaught exception leaves the process in an unknown state, so log it
// and exit so the supervisor (docker restart policy / nodemon / Vercel) brings up a clean one.
process.on('unhandledRejection', (reason) => {
  log.error('PROCESS', `unhandledRejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`);
});
process.on('uncaughtException', (err) => {
  log.error('PROCESS', `uncaughtException: ${err.stack ?? err.message}`);
  process.exit(1);
});

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT ?? 3000;
const allowedOrigins = [
  process.env.CLIENT_URL,
  "https://devquest.lekh.online",
  "https://devquest.vercel.app",
  "https://open-source-analytics-platform-devo.vercel.app",
].filter((origin): origin is string => Boolean(origin));

// Security
app.use(helmet());
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);
app.use(morgan((tokens, req, res) => {
  log.http(
    tokens.method(req, res) ?? '-',
    tokens.url(req, res) ?? '-',
    parseInt(tokens.status(req, res) ?? '0', 10),
    tokens['response-time'](req, res) ?? '0',
  );
  return null;
}));

// Webhooks must be mounted BEFORE express.json(): GitHub signs the raw request bytes, so the
// router uses express.raw() itself. If the JSON parser ran first, req.body would already be an
// object and signature verification (and the handler) would blow up. Mounted ahead of the rate
// limiter too: deliveries come from GitHub's IPs in bursts and are authenticated by HMAC instead.
app.use('/api/webhooks', webhooksRouter);

app.use(express.json());

// Drain mode (Vercel): no worker is always on, so requests now and then start a queue drain in the
// background (at most one every DRAIN_TICK_SECONDS). A no-op with long-lived workers.
app.use('/api', drainTick);

// Rate limiting (the stricter authLimiter is applied per-route inside routes/auth.ts so /auth/me
// and the OAuth redirects aren't throttled at 10/15min)
app.use('/api', generalLimiter);

// Routes
app.use('/api/auth',        authRouter);
app.use('/api/onboarding',  onboardingRouter);
app.use('/api/repos',       reposRouter);
app.use('/api/issues',      issuesRouter);
app.use('/api/hints',       hintsRouter);
app.use('/api/leaderboard', leaderboardRouter);
app.use('/api/users',       usersRouter);
app.use('/api/me',          meRouter);
app.use('/api/stats',       statsRouter);
app.use('/api/meta',        metaRouter);
app.use('/api/groups',      groupsRouter);
app.use('/api/cron',        cronRouter);

// Health check — verifies DB and Redis connectivity, and reports repos whose issue sync is failing
app.get('/api/health', async (_req, res) => {
  const checks = { db: false, redis: false };
  // 'unknown' = Redis unreachable so we can't tell; 'stale' = no heartbeat in the last 90 s;
  // 'serverless' = drain mode (Vercel), where jobs run in drains instead of an always-on worker.
  let worker: 'up' | 'stale' | 'unknown' | 'serverless' = 'unknown';
  let lastDrainAt: string | null = null;
  // 'unknown' = the query failed (e.g. migration 017 not applied yet, so the columns are missing).
  // Failing repos do not fail the check: the API is still serving, so status is 'degraded' with HTTP 200.
  let repoSync: { failing: number; repos: { fullName: string; error: string | null; since: string }[] } | 'unknown' = 'unknown';

  try {
    await pool.query('SELECT 1');
    checks.db = true;
  } catch { /* remain false */ }

  if (checks.db) {
    try {
      const { rows } = await pool.query<{ full_name: string; issues_last_error: string | null; issues_last_error_at: Date; total: number }>(
        `SELECT full_name, issues_last_error, issues_last_error_at, COUNT(*) OVER()::int AS total FROM repos
         WHERE issues_last_error_at IS NOT NULL
           AND (github_issues_synced_at IS NULL OR issues_last_error_at > github_issues_synced_at)
         ORDER BY issues_last_error_at DESC
         LIMIT 10`,
      );
      repoSync = {
        failing: rows[0]?.total ?? 0, // all failing repos; `repos` lists the 10 most recent
        repos: rows.map((row) => ({
          fullName: row.full_name,
          error: row.issues_last_error ? row.issues_last_error.slice(0, 200) : null,
          since: new Date(row.issues_last_error_at).toISOString(),
        })),
      };
    } catch { /* columns missing or query failed: leave 'unknown' */ }
  }

  try {
    const redis = await getRedis();
    await redis.ping();
    checks.redis = true;
    if (isDrainMode()) {
      worker = 'serverless';
      lastDrainAt = await redis.get(DRAIN_LAST_KEY);
    } else {
      worker = (await redis.get('worker:heartbeat')) ? 'up' : 'stale';
    }
  } catch { /* remain false / unknown */ }

  const ok = checks.db && checks.redis;
  const repoSyncFailing = repoSync !== 'unknown' && repoSync.failing > 0;
  res.status(ok ? 200 : 503).json({
    success: ok,
    data: {
      status: ok && !repoSyncFailing ? 'ok' : 'degraded',
      db: checks.db ? 'connected' : 'unreachable',
      redis: checks.redis ? 'connected' : 'unreachable',
      worker,
      ...(worker === 'serverless' && { lastDrainAt }),
      repoSync,
      college: process.env.COLLEGE_NAME,
    },
    error: ok ? null : 'One or more services are unavailable',
  });
});

// Unknown /api routes (incl. removed ones like POST /api/leaderboard/resolve) get a JSON envelope
app.use('/api', (_req, res) => {
  res.status(404).json({ success: false, data: null, error: 'Not found' });
});

// Apply COLLEGE_NAME to the 'college' group (idempotent), once per process / function instance.
// Non-fatal: fails harmlessly if migrations 015+ haven't been applied yet.
ensureCollegeGroups().catch((err: unknown) => {
  log.error('DB', `ensureCollegeGroups failed (have migrations been run?): ${err instanceof Error ? err.message : String(err)}`);
});

// On Vercel the exported app is the function handler; everywhere else, listen on PORT.
export default app;

if (!onVercel()) app.listen(PORT, () => {
  log.server(`Listening on http://localhost:${PORT}`);
  log.server(`Environment: ${process.env.NODE_ENV ?? 'development'}`);
  log.redis(`Connecting to ${process.env.REDIS_URL ?? 'redis://localhost:6379'}`);
  log.db(`Connected to Neon PostgreSQL`);

  // Local dev convenience: run the queue workers inside the API process so `npm run dev`
  // is enough. Production runs them in the separate worker service (RUN_INLINE_WORKER=false).
  // In drain mode the API processes jobs itself (serverless/drain.ts), so no workers start.
  if (isDrainMode()) {
    log.queue('Drain mode: jobs run in queue drains started by enqueues, request ticks and the cron');
  } else if (process.env.RUN_INLINE_WORKER === 'true') {
    void startInlineWorkers();
  } else {
    log.queue('Inline workers off (RUN_INLINE_WORKER != true): jobs need a worker process (npm run dev:worker --workspace=packages/backend)');
  }
});

async function startInlineWorkers(): Promise<void> {
  try {
    const { startWorkers } = await import('./workers');
    const workers = await startWorkers();
    log.server('Inline queue workers running (RUN_INLINE_WORKER=true)');

    const stop = (): void => {
      setTimeout(() => process.exit(0), 10_000).unref(); // don't hang on a long in-flight job
      workers.close().catch(() => undefined).finally(() => process.exit(0));
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  } catch (err) {
    log.error('QUEUE', `Failed to start inline workers: ${err instanceof Error ? err.message : String(err)}`);
  }
}
