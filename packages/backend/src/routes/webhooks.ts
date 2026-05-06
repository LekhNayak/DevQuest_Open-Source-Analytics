import { Router, Request, Response } from 'express';
import express from 'express';
import { pool } from '../db/client';
import { repoSyncQueue } from '../queues/repoSyncQueue';
import { verifyGithubSignature } from '../utils/webhookVerifier';
import { upsertWebhookIssue } from '../services/issueService';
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

  // ── issues — upsert the single issue directly instead of re-syncing everything
  if (event === 'issues') {
    const action      = payload.action as string | undefined;
    const fullName    = (payload.repository as Record<string, unknown> | undefined)?.full_name as string | undefined;
    const rawIssue    = payload.issue as Record<string, unknown> | undefined;

    if (fullName && rawIssue && (action === 'opened' || action === 'edited' || action === 'closed' || action === 'reopened')) {
      const [owner, name] = fullName.split('/');
      const { rows } = await pool.query<{ id: string }>(
        'SELECT id FROM repos WHERE full_name = $1',
        [fullName],
      );

      if (rows[0] && owner && name) {
        const mapped = {
          external_id:      String(rawIssue.number),
          source:           'github' as const,
          title:            rawIssue.title as string,
          body:             (rawIssue.body as string | null) ?? null,
          state:            rawIssue.state === 'open' ? 'open' as const : 'closed' as const,
          labels:           ((rawIssue.labels as Array<{ name: string; color: string }>) ?? []).map(({ name: n, color }) => ({ name: n, color })),
          assignees:        ((rawIssue.assignees as Array<{ login: string; avatar_url: string }>) ?? []).map(({ login, avatar_url }) => ({ login, avatar_url })),
          author_username:  (rawIssue.user as { login: string }).login,
          author_avatar_url: (rawIssue.user as { avatar_url: string }).avatar_url,
          github_url:       rawIssue.html_url as string,
          comment_count:    (rawIssue.comments as number) ?? 0,
          created_at:       rawIssue.created_at as string,
          updated_at:       rawIssue.updated_at as string,
          closed_at:        (rawIssue.closed_at as string | null) ?? null,
        };
        upsertWebhookIssue(rows[0].id, owner, name, mapped).catch(() => undefined);
        log.github(`Webhook: ${action} issue #${mapped.external_id} in ${fullName}`);
      }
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
      { jobId: `${jobName}_${fullName.replace('/', '_')}` },
    ).catch((err: Error) => log.warn('WEBHOOK', `Failed to queue ${jobName}: ${err.message}`));
  }

  log.queue(`Queued [${jobs.join(', ')}] for ${fullName}`);
}

export default router;
