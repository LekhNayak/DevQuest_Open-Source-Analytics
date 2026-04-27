import { Router, Request, Response } from 'express';
import express from 'express';
import { pool } from '../db/client';
import { repoSyncQueue } from '../queues/repoSyncQueue';
import { verifyGithubSignature } from '../utils/webhookVerifier';
import { log } from '../lib/logger';

const router = Router();

// express.raw() scoped to this router only — all other routes use express.json()
router.use(express.raw({ type: 'application/json' }));

router.post('/', async (req: Request, res: Response) => {
  const signature = req.headers['x-hub-signature-256'] as string | undefined;
  const event     = req.headers['x-github-event']      as string | undefined;
  const secret    = process.env.GITHUB_WEBHOOK_SECRET;

  if (!secret) {
    log.warn('WEBHOOK', 'GITHUB_WEBHOOK_SECRET not set — rejecting all webhook requests');
    res.status(500).json({ success: false, error: 'Webhook secret not configured' });
    return;
  }

  if (!signature || !verifyGithubSignature(secret, req.body as Buffer, signature)) {
    res.status(401).json({ success: false, error: 'Invalid signature' });
    return;
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse((req.body as Buffer).toString('utf-8')) as Record<string, unknown>;
  } catch {
    res.status(400).json({ success: false, error: 'Invalid JSON payload' });
    return;
  }

  // ── ping ─────────────────────────────────────────────────────────────────────
  if (event === 'ping') {
    log.server('GitHub webhook ping received');
    res.json({ success: true, data: { message: 'pong' } });
    return;
  }

  // ── push ──────────────────────────────────────────────────────────────────────
  if (event === 'push') {
    const fullName = (payload.repository as Record<string, unknown> | undefined)?.full_name as string | undefined;
    if (fullName) await queueRepoJobs(fullName, ['sync-issues', 'invalidate-sonarqube']);
    res.json({ success: true, data: null });
    return;
  }

  // ── issues ────────────────────────────────────────────────────────────────────
  if (event === 'issues') {
    const action   = payload.action as string | undefined;
    const fullName = (payload.repository as Record<string, unknown> | undefined)?.full_name as string | undefined;
    if (fullName && (action === 'opened' || action === 'edited' || action === 'closed')) {
      await queueRepoJobs(fullName, ['sync-issues']);
    }
    res.json({ success: true, data: null });
    return;
  }

  // ── everything else — acknowledge and ignore ──────────────────────────────────
  res.json({ success: true, data: null });
});

async function queueRepoJobs(
  fullName: string,
  jobs: Array<'sync-issues' | 'invalidate-sonarqube'>,
): Promise<void> {
  const [owner, name] = fullName.split('/');
  if (!owner || !name) return;

  const { rows } = await pool.query(
    'SELECT id FROM repos WHERE owner = $1 AND name = $2',
    [owner, name],
  );
  if (!rows[0]) {
    log.warn('WEBHOOK', `Received event for unknown repo ${fullName} — ignoring`);
    return;
  }

  const repoId = rows[0].id as string;

  for (const jobName of jobs) {
    repoSyncQueue.add(
      jobName,
      jobName === 'sync-issues'
        ? { repoId, owner, name }
        : { repoId, fullName },
      { jobId: `${jobName}:${fullName}` },
    ).catch((err: Error) => log.warn('WEBHOOK', `Failed to queue ${jobName}: ${err.message}`));
  }

  log.queue(`Queued [${jobs.join(', ')}] for ${fullName}`);
}

export default router;
