import jwt from 'jsonwebtoken';
import { JwtPayload } from '../types/express';

export function signJwt(payload: JwtPayload): string {
  return jwt.sign(payload, process.env.JWT_SECRET!, { expiresIn: '7d' });
}

export function buildPayload(user: {
  id: string;
  github_username: string | null;
  profile_complete: boolean;
  branch: string | null;
  year: string | null;
}): JwtPayload {
  return {
    userId: user.id,
    githubUsername: user.github_username,
    profileComplete: user.profile_complete,
    branch: user.branch,
    year: user.year,
  };
}

// ─── OAuth state (GitHub connect / login) ────────────────────────────────────

export type OAuthStatePurpose = 'connect' | 'login';

export interface OAuthState {
  /** Present for purpose 'connect': the signed-in user who started the flow. */
  uid?: string;
  purpose: OAuthStatePurpose;
  nonce: string;
}

/** Short-lived signed `state` parameter. Carries a `purpose` claim so it can never pass as a session JWT. */
export function signOAuthState(state: OAuthState): string {
  return jwt.sign(state, process.env.JWT_SECRET!, { expiresIn: '10m' });
}

/** Returns the decoded state, or null if it is expired, forged or malformed. */
export function verifyOAuthState(token: string): OAuthState | null {
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as Partial<OAuthState> | string;
    if (typeof decoded === 'string') return null;
    if (decoded.purpose !== 'connect' && decoded.purpose !== 'login') return null;
    if (typeof decoded.nonce !== 'string' || !decoded.nonce) return null;
    if (decoded.purpose === 'connect' && (typeof decoded.uid !== 'string' || !decoded.uid)) return null;
    return { purpose: decoded.purpose, nonce: decoded.nonce, ...(decoded.uid ? { uid: decoded.uid } : {}) };
  } catch {
    return null;
  }
}
