import { Router, Request, Response, NextFunction } from 'express';
import express from 'express';
import { pool } from '../db/client';
import { enqueueRepoSync, enqueueUserSync } from '../queues/queues';
import { verifyGithubSignature } from '../utils/webhookVerifier';
import { upsertWebhookIssue } from '../services/issueService';
import { log } from '../lib/logger';

const router = Router();

// Webhooks sync the issue/PR author's stats shortly after a merge; GitHub's search index
// can lag a few seconds behind, so give it a head start. Polling covers any remaining gap.
const USER_SYNC_DELAY_MS = 30_000;

// IMPORTANT: this router is mounted in index.ts BEFORE express.json(). GitHub signs the raw
// bytes, so we need the untouched Buffer; a global JSON parser would have consumed the stream.
// 2 MB comfortably covers real payloads while keeping unauthenticated bodies bounded.
router.use(express.raw({ type: 'application/json', limit: '2mb' }));

type Json = Record<string, unknown>;

interface RepoRow { id: string; owner: string; name: string }

async function findRepo(fullName: string | undefined): Promise<RepoRow | null> {
  if (!fullName || !fullName.includes('/')) return null;
  const { rows } = await pool.query<RepoRow>(
    'SELECT id, owner, name FROM repos WHERE lower(full_name) = lower($1)',
    [fullName],
  );
  return rows[0] ?? null;
}

router.post('/', async (req: Request, res: Response) => {
  try {
    const signature = req.headers['x-hub-signature-256'];
    const event     = req.headers['x-github-event'] as string | undefined;
    const secret    = process.env.GITHUB_WEBHOOK_SECRET;

    if (!secret) {
      log.warn('WEBHOOK', 'GITHUB_WEBHOOK_SECRET not set — rejecting all webhook requests');
      res.status(500).json({ success: false, data: null, error: 'Webhook secret not configured' });
      return;
    }

    // verifyGithubSignature returns false (never throws) for a non-Buffer body or malformed header.
    if (!verifyGithubSignature(secret, req.body, signature)) {
      res.status(401).json({ success: false, data: null, error: 'Invalid signature' });
      return;
    }

    let payload: Json;
    try {
      payload = JSON.parse((req.body as Buffer).toString('utf-8')) as Json;
    } catch {
      res.status(400).json({ success: false, data: null, error: 'Invalid JSON payload' });
      return;
    }

    if (event === 'ping') {
      log.server('GitHub webhook ping received');
      res.json({ success: true, data: { message: 'pong' }, error: null });
      return;
    }

    // Acknowledge right away: GitHub only needs a 2xx within 10 s, and nothing below can change
    // the answer. Handler work continues after this point and is fully guarded.
    res.json({ success: true, data: null, error: null });

    await handleEvent(event, payload);
  } catch (err) {
    log.error('WEBHOOK', `handler error: ${err instanceof Error ? err.message : String(err)}`);
    if (!res.headersSent) {
      res.status(500).json({ success: false, data: null, error: 'Webhook processing failed' });
    }
  }
});

// ─── Event handling (runs after the 2xx has been sent) ────────────────────────

async function handleEvent(event: string | undefined, payload: Json): Promise<void> {
  const fullName = (payload.repository as Json | undefined)?.full_name as string | undefined;

  // ── push: refresh the repo if we track it ───────────────────────────────────
  if (event === 'push') {
    const repo = await findRepo(fullName);
    if (!repo) {
      log.warn('WEBHOOK', `push for unknown repo ${fullName ?? '?'} — ignoring`);
      return;
    }
    await enqueueRepoSync({ repoId: repo.id, owner: repo.owner, name: repo.name, reason: 'webhook' });
    return;
  }

  // ── issues: upsert the single issue directly instead of re-syncing everything ─
  if (event === 'issues') {
    const action   = payload.action as string | undefined;
    const rawIssue = payload.issue   as Json | undefined;

    if (!rawIssue || !(action === 'opened' || action === 'edited' || action === 'closed' || action === 'reopened')) return;

    const repo = await findRepo(fullName);
    if (!repo) return;

    const user = rawIssue.user as { login?: string; avatar_url?: string } | null | undefined;
    const mapped = {
      external_id:       String(rawIssue.number),
      source:            'github' as const,
      title:             rawIssue.title as string,
      body:              (rawIssue.body as string | null) ?? null,
      state:             rawIssue.state === 'open' ? 'open' as const : 'closed' as const,
      labels:            ((rawIssue.labels as Array<{ name: string; color: string }>) ?? []).map(({ name, color }) => ({ name, color })),
      assignees:         ((rawIssue.assignees as Array<{ login: string; avatar_url: string }>) ?? []).map(({ login, avatar_url }) => ({ login, avatar_url })),
      author_username:   user?.login ?? 'ghost',
      author_avatar_url: user?.avatar_url ?? '',
      github_url:        rawIssue.html_url as string,
      comment_count:     (rawIssue.comments as number) ?? 0,
      created_at:        rawIssue.created_at as string,
      updated_at:        rawIssue.updated_at as string,
      closed_at:         (rawIssue.closed_at as string | null) ?? null,
    };

    await upsertWebhookIssue(repo.id, repo.owner, repo.name, mapped);
    log.github(`Webhook: ${action} issue #${mapped.external_id} in ${fullName}`);
    return;
  }

  // ── pull_request merged: sync the author's contributions (if they use DevQuest) ─
  if (event === 'pull_request') {
    const action = payload.action as string | undefined;
    const pr     = payload.pull_request as Json | undefined;
    if (action !== 'closed' || !pr || pr.merged !== true) return;

    const authorLogin = (pr.user as { login?: string } | null | undefined)?.login;
    if (authorLogin) {
      const { rows } = await pool.query<{ user_id: string }>(
        'SELECT user_id FROM github_accounts WHERE lower(login) = lower($1)',
        [authorLogin],
      );
      if (rows[0]) {
        await enqueueUserSync({ userId: rows[0].user_id, reason: 'webhook' }, { delayMs: USER_SYNC_DELAY_MS });
        log.github(`Webhook: merged PR #${String(pr.number)} in ${fullName} by ${authorLogin} — user sync queued`);
      }
    }

    const repo = await findRepo(fullName);
    if (repo) {
      await enqueueRepoSync({ repoId: repo.id, owner: repo.owner, name: repo.name, reason: 'webhook' });
    }
    return;
  }

  // Everything else is acknowledged and ignored.
}

// ─── Body-parser failures (oversized / malformed body) ────────────────────────
// Without this Express would answer with its HTML default; keep the API envelope instead.
// Declared with four params so Express recognises it as an error handler.
router.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  log.warn('WEBHOOK', `request rejected: ${err.message}`);
  if (!res.headersSent) {
    res.status(err.status && err.status >= 400 && err.status < 500 ? err.status : 400)
      .json({ success: false, data: null, error: 'Invalid webhook request' });
  }
});

export default router;
