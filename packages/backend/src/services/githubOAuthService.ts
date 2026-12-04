import axios from 'axios';
import type { PoolClient } from 'pg';
import { pool } from '../db/client';
import { log } from '../lib/logger';
import { encryptToken, decryptToken } from '../lib/crypto';
import { enqueueUserSync } from '../queues/queues';

// ─── Types & errors ──────────────────────────────────────────────────────────

export interface GithubProfile {
  /** GitHub's numeric user id (stable across renames). */
  id: number;
  login: string;
  avatarUrl: string | null;
}

export type OAuthErrorCode =
  | 'oauth_not_configured'
  | 'exchange_failed'
  | 'profile_failed'
  | 'github_already_linked'
  | 'github_login_conflict'
  | 'user_not_found';

/** Expected, user-presentable OAuth failure. `code` is what the callback puts in `?reason=`. */
export class OAuthError extends Error {
  readonly code: OAuthErrorCode;

  constructor(code: OAuthErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'OAuthError';
    this.code = code;
  }
}

// ─── Config ──────────────────────────────────────────────────────────────────

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const API_BASE = 'https://api.github.com';
const HTTP_TIMEOUT_MS = 10_000;

function clientCredentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new OAuthError('oauth_not_configured', 'GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET are not set');
  }
  return { clientId, clientSecret };
}

function redirectUri(): string {
  const base = process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
  return `${base.replace(/\/$/, '')}/api/auth/github/callback`;
}

// ─── OAuth flow ──────────────────────────────────────────────────────────────

/** URL the browser is sent to so the user can authorize the app. `state` is a signed JWT (see auth/jwt.ts). */
export function buildAuthorizeUrl(state: string): string {
  const { clientId } = clientCredentials();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    scope: 'read:user',
    state,
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

/** Trades the one-time `code` from the callback for an access token. Never logs the token. */
export async function exchangeCodeForToken(code: string): Promise<{ accessToken: string; scopes: string[] }> {
  const { clientId, clientSecret } = clientCredentials();

  let body: { access_token?: string; scope?: string; error?: string; error_description?: string };
  try {
    const res = await axios.post(
      TOKEN_URL,
      { client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri() },
      { headers: { Accept: 'application/json' }, timeout: HTTP_TIMEOUT_MS },
    );
    body = res.data ?? {};
  } catch (err) {
    log.error('OAUTH', `token exchange request failed: ${err instanceof Error ? err.message : String(err)}`);
    throw new OAuthError('exchange_failed', 'Could not reach GitHub to exchange the code');
  }

  // GitHub answers 200 with an `error` field for bad_verification_code, redirect_uri_mismatch, etc.
  if (body.error || !body.access_token) {
    log.warn('OAUTH', `token exchange rejected: ${body.error ?? 'no access_token'}`);
    throw new OAuthError('exchange_failed', body.error_description ?? body.error ?? 'GitHub did not return a token');
  }

  const scopes = (body.scope ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return { accessToken: body.access_token, scopes };
}

/** Fetches the authenticated user (GET /user) with the freshly issued token. */
export async function fetchProfile(accessToken: string): Promise<GithubProfile> {
  try {
    const res = await axios.get<{ id: number; login: string; avatar_url?: string | null }>(`${API_BASE}/user`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      timeout: HTTP_TIMEOUT_MS,
    });
    const { id, login, avatar_url } = res.data;
    if (typeof id !== 'number' || !login) throw new Error('unexpected /user payload');
    return { id, login, avatarUrl: avatar_url ?? null };
  } catch (err) {
    log.error('OAUTH', `profile fetch failed: ${err instanceof Error ? err.message : String(err)}`);
    throw new OAuthError('profile_failed', 'Could not load your GitHub profile');
  }
}

// ─── Account linking ─────────────────────────────────────────────────────────

const PG_UNIQUE_VIOLATION = '23505';
const PG_FK_VIOLATION = '23503';

function pgCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
}

function pgConstraint(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null ? (err as { constraint?: string }).constraint : undefined;
}

async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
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

/** Runs inside a transaction. Links `profile` to `userId`; see connectAccount for the rules. */
async function linkAccount(
  client: PoolClient,
  userId: string,
  accessToken: string,
  profile: GithubProfile,
  scopes: string[],
): Promise<void> {
  const githubIdText = String(profile.id);

  // 1. Verified conflicts (github_accounts is the source of truth for verified identity).
  const { rows: verified } = await client.query<{ user_id: string; github_id: number }>(
    `SELECT user_id, github_id FROM github_accounts
     WHERE (github_id = $1 OR lower(login) = lower($2)) AND user_id <> $3`,
    [profile.id, profile.login, userId],
  );
  // Same GitHub id on someone else's account: that identity is taken.
  // Same login, different id: a stale (renamed) row we cannot safely evict; the unique index forbids it.
  if (verified.some((row) => Number(row.github_id) === profile.id)) throw new OAuthError('github_already_linked');
  if (verified.length > 0) throw new OAuthError('github_login_conflict');

  // 2. Unverified claims on users.github_id (the legacy self-typed username flow stored one).
  //    A passwordless, email-less user is a legacy GitHub-OAuth user: that identity is real and theirs.
  const { rows: holders } = await client.query<{ id: string; email: string | null }>(
    `SELECT id, email FROM users WHERE github_id = $1 AND id <> $2`,
    [githubIdText, userId],
  );
  if (holders.some((h) => h.email === null)) {
    throw new OAuthError('github_already_linked');
  }
  // 3. Clear everyone else's unverified claim on this id / login so the unique indexes on users don't trip.
  //    updated_at is left to the trigger.
  await client.query(
    `UPDATE users
     SET github_id = CASE WHEN github_id = $1 THEN NULL ELSE github_id END,
         github_username = CASE WHEN lower(github_username) = lower($2) THEN NULL ELSE github_username END
     WHERE id <> $3 AND (github_id = $1 OR lower(github_username) = lower($2))`,
    [githubIdText, profile.login, userId],
  );

  // 4. Switching to a different GitHub account: the previous identity's synced PRs no longer belong here.
  const { rows: existing } = await client.query<{ github_id: number }>(
    `SELECT github_id FROM github_accounts WHERE user_id = $1`,
    [userId],
  );
  const switching = existing[0] !== undefined && Number(existing[0].github_id) !== profile.id;
  if (switching) {
    await client.query(`DELETE FROM contributions WHERE user_id = $1 AND source = 'github_sync'`, [userId]);
  }

  // 5. Upsert the encrypted token + reset sync state so the worker picks the account up immediately.
  await client.query(
    `INSERT INTO github_accounts
       (user_id, github_id, login, avatar_url, access_token_enc, scopes, token_status,
        connected_at, next_sync_at, sync_state, last_error)
     VALUES ($1, $2, $3, $4, $5, $6, 'active', NOW(), NOW(), 'pending', NULL)
     ON CONFLICT (user_id) DO UPDATE SET
       github_id              = EXCLUDED.github_id,
       login                  = EXCLUDED.login,
       avatar_url             = EXCLUDED.avatar_url,
       access_token_enc       = EXCLUDED.access_token_enc,
       scopes                 = EXCLUDED.scopes,
       token_status           = 'active',
       connected_at           = NOW(),
       next_sync_at           = NOW(),
       sync_state             = CASE WHEN github_accounts.github_id <> EXCLUDED.github_id
                                       OR github_accounts.sync_state = 'error'
                                     THEN 'pending' ELSE github_accounts.sync_state END,
       last_error             = NULL,
       contrib_synced_through = CASE WHEN github_accounts.github_id = EXCLUDED.github_id
                                     THEN github_accounts.contrib_synced_through ELSE NULL END,
       backfill_done          = CASE WHEN github_accounts.github_id = EXCLUDED.github_id
                                     THEN github_accounts.backfill_done ELSE FALSE END,
       last_synced_at         = CASE WHEN github_accounts.github_id = EXCLUDED.github_id
                                     THEN github_accounts.last_synced_at ELSE NULL END`,
    [userId, profile.id, profile.login, profile.avatarUrl, encryptToken(accessToken), scopes],
  );

  // 6. Mirror the verified identity onto the user row (github_id is a VARCHAR column).
  await client.query(
    `UPDATE users
     SET github_id = $2, github_username = $3, github_avatar_url = $4
     WHERE id = $1`,
    [userId, githubIdText, profile.login, profile.avatarUrl],
  );
}

function mapLinkError(err: unknown): never {
  if (err instanceof OAuthError) throw err;
  const code = pgCode(err);
  if (code === PG_FK_VIOLATION) throw new OAuthError('user_not_found');
  if (code === PG_UNIQUE_VIOLATION) {
    const constraint = pgConstraint(err) ?? '';
    if (constraint.includes('login')) throw new OAuthError('github_login_conflict');
    throw new OAuthError('github_already_linked');
  }
  throw err;
}

/**
 * Links a verified GitHub account to `userId` and queues their first contribution sync.
 *
 * Rules (all in one transaction):
 *  - `github_already_linked` if this GitHub id is already linked to a different user.
 *  - Other users' unverified claims (users.github_id / github_username) are cleared.
 *  - The token is stored encrypted; the account starts `active` / `pending` with next_sync_at = NOW().
 *  - users.github_id / github_username / github_avatar_url are set from the verified profile.
 */
export async function connectAccount(
  userId: string,
  accessToken: string,
  profile: GithubProfile,
  scopes: string[],
): Promise<void> {
  try {
    await inTransaction((client) => linkAccount(client, userId, accessToken, profile, scopes));
  } catch (err) {
    mapLinkError(err);
  }
  await enqueueUserSync({ userId, reason: 'connect' }, { priority: 1 });
}

async function findExistingUserId(profile: GithubProfile): Promise<string | null> {
  const viaAccount = await pool.query<{ user_id: string }>(
    `SELECT user_id FROM github_accounts WHERE github_id = $1`,
    [profile.id],
  );
  if (viaAccount.rows[0]) return viaAccount.rows[0].user_id;

  // Legacy GitHub-OAuth users (no email) hold a verified users.github_id. An email user's github_id is a
  // self-typed claim from the old onboarding flow, so it must never let someone else sign in as them.
  const viaUser = await pool.query<{ id: string }>(
    `SELECT id FROM users WHERE github_id = $1 AND email IS NULL`,
    [String(profile.id)],
  );
  return viaUser.rows[0]?.id ?? null;
}

/**
 * "Sign in with GitHub": resolves (or creates) the user for a verified GitHub profile and stores the
 * fresh token. Lookup order: github_accounts.github_id, then users.github_id of legacy email-less users, else
 * a new passwordless user (email / password_hash stay NULL).
 */
export async function findOrCreateUserForLogin(
  profile: GithubProfile,
  accessToken: string,
  scopes: string[] = [],
): Promise<{ userId: string; created: boolean }> {
  const existingId = await findExistingUserId(profile);
  if (existingId) {
    await connectAccount(existingId, accessToken, profile, scopes);
    return { userId: existingId, created: false };
  }

  try {
    // New user + account link atomically so a failed link never leaves an orphan user behind.
    const userId = await inTransaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO users (profile_complete) VALUES (FALSE) RETURNING id`,
      );
      const id = rows[0]!.id;
      await linkAccount(client, id, accessToken, profile, scopes);
      return id;
    });
    await enqueueUserSync({ userId, reason: 'connect' }, { priority: 1 });
    return { userId, created: true };
  } catch (err) {
    // Two concurrent callbacks for the same new GitHub user: the loser finds the winner's row.
    if (pgCode(err) === PG_UNIQUE_VIOLATION) {
      const raced = await findExistingUserId(profile);
      if (raced) {
        await connectAccount(raced, accessToken, profile, scopes);
        return { userId: raced, created: false };
      }
    }
    mapLinkError(err);
  }
}

/**
 * Unlinks GitHub: deletes the github_accounts row (and with it the encrypted token and sync state).
 * users.github_username stays as is. The grant is also revoked at GitHub on a best-effort basis.
 * Returns false when there was nothing to disconnect.
 */
export async function disconnect(userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ access_token_enc: string }>(
    `DELETE FROM github_accounts WHERE user_id = $1 RETURNING access_token_enc`,
    [userId],
  );
  const row = rows[0];
  if (!row) return false;

  await revokeGrant(row.access_token_enc);
  return true;
}

async function revokeGrant(encryptedToken: string): Promise<void> {
  try {
    const { clientId, clientSecret } = clientCredentials();
    const accessToken = decryptToken(encryptedToken);
    await axios.delete(`${API_BASE}/applications/${encodeURIComponent(clientId)}/grant`, {
      auth: { username: clientId, password: clientSecret },
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      data: { access_token: accessToken },
      timeout: HTTP_TIMEOUT_MS,
    });
  } catch (err) {
    // Best effort: the local token is already gone, so a failed revoke is not worth failing the request.
    log.warn('OAUTH', `grant revoke failed (ignored): ${err instanceof Error ? err.message : String(err)}`);
  }
}
