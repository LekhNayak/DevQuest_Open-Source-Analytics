import { pool } from '../db/client';

/** Mirrors SyncInfo['state'] in the HTTP contract. */
export type MeSyncState = 'pending' | 'syncing' | 'ok' | 'error' | 'not_connected';

/** The shape returned by GET /api/auth/me and embedded in login / register / exchange / onboarding responses. */
export interface MeUser {
  id: string;
  email: string | null;
  full_name: string | null;
  uid: string | null;
  branch: 'CE' | 'CSE' | 'EXTC' | null;
  year: 'FE' | 'SE' | 'TE' | 'BE' | null;
  profile_complete: boolean;
  github_username: string | null;
  github_avatar_url: string | null;
  github: {
    connected: boolean;
    login: string | null;
    tokenStatus: 'active' | 'invalid' | null;
    syncState: MeSyncState;
    lastSyncedAt: string | null;
  };
  /** GitHub connected (college groups additionally require profile_complete). */
  competing: boolean;
}

interface MeRow {
  id: string;
  email: string | null;
  full_name: string | null;
  uid: string | null;
  branch: MeUser['branch'];
  year: MeUser['year'];
  profile_complete: boolean;
  github_username: string | null;
  github_avatar_url: string | null;
  gh_user_id: string | null;
  gh_login: string | null;
  gh_token_status: 'active' | 'invalid' | null;
  gh_sync_state: Exclude<MeSyncState, 'not_connected'> | null;
  gh_last_synced_at: Date | null;
}

/**
 * Loads the caller-facing user shape. Explicit columns only: never password_hash, never the
 * encrypted GitHub token. Returns null if the user does not exist.
 */
export async function getMeUser(userId: string): Promise<MeUser | null> {
  const { rows } = await pool.query<MeRow>(
    `SELECT u.id, u.email, u.full_name, u.uid, u.branch, u.year, u.profile_complete,
            u.github_username, u.github_avatar_url,
            ga.user_id          AS gh_user_id,
            ga.login            AS gh_login,
            ga.token_status     AS gh_token_status,
            ga.sync_state       AS gh_sync_state,
            ga.last_synced_at   AS gh_last_synced_at
     FROM users u
     LEFT JOIN github_accounts ga ON ga.user_id = u.id
     WHERE u.id = $1`,
    [userId],
  );

  const r = rows[0];
  if (!r) return null;

  const connected = r.gh_user_id !== null;
  return {
    id: r.id,
    email: r.email,
    full_name: r.full_name,
    uid: r.uid,
    branch: r.branch,
    year: r.year,
    profile_complete: r.profile_complete,
    github_username: r.github_username,
    github_avatar_url: r.github_avatar_url,
    github: {
      connected,
      login: connected ? r.gh_login : null,
      tokenStatus: connected ? r.gh_token_status : null,
      syncState: connected ? (r.gh_sync_state ?? 'pending') : 'not_connected',
      lastSyncedAt: r.gh_last_synced_at ? new Date(r.gh_last_synced_at).toISOString() : null,
    },
    competing: connected,
  };
}

/** Throttled presence stamp: writes at most once per 5 minutes per user. Never throws. */
export async function touchLastSeen(userId: string): Promise<void> {
  try {
    await pool.query(
      `UPDATE users SET last_seen_at = NOW()
       WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < NOW() - interval '5 minutes')`,
      [userId],
    );
  } catch {
    // best effort
  }
}
