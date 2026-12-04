import { Router, Request, Response, RequestHandler } from 'express';
import { body, validationResult } from 'express-validator';
import { scryptSync, randomBytes, timingSafeEqual } from 'crypto';
import { pool } from '../db/client';
import { authenticateJWT } from '../auth/middleware';
import { signJwt, buildPayload, signOAuthState, verifyOAuthState } from '../auth/jwt';
import { getRedis } from '../lib/redis';
import { log } from '../lib/logger';
import { ok, fail, asyncHandler } from '../lib/http';
import { authLimiter, oauthLimiter } from '../middleware/rateLimiter';
import {
  OAuthError,
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchProfile,
  connectAccount,
  findOrCreateUserForLogin,
  disconnect,
} from '../services/githubOAuthService';
import { getMeUser, touchLastSeen, MeUser } from '../services/userService';

const router = Router();

const PG_UNIQUE_VIOLATION = '23505';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, storedHash] = stored.split(':');
  if (!salt || !storedHash) return false;
  const hash = scryptSync(password, salt, 64);
  return timingSafeEqual(Buffer.from(storedHash, 'hex'), hash);
}

/** Wraps a handler so any thrown error becomes a logged 500 envelope (the app has no global error handler). */
function route(label: string, fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      log.error(label, err instanceof Error ? err.message : String(err));
      if (!res.headersSent) fail(res, 500, 'Internal server error');
    }
  });
}

function clientUrl(): string {
  return (process.env.CLIENT_URL ?? 'http://localhost:5173').replace(/\/$/, '');
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Issues the app session JWT for a user, exactly as /login does. */
function issueSession(user: MeUser): string {
  return signJwt(buildPayload(user));
}

// ─── Email / password ────────────────────────────────────────────────────────

// POST /auth/register
router.post(
  '/register',
  authLimiter,
  body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
  body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  route('AUTH', async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      fail(res, 400, String(errors.array()[0]?.msg));
      return;
    }

    const { email, password } = req.body as { email: string; password: string };

    const { rows: existing } = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.length > 0) {
      fail(res, 409, 'An account with this email already exists');
      return;
    }

    let userId: string;
    try {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, profile_complete)
         VALUES ($1, $2, FALSE)
         RETURNING id`,
        [email, hashPassword(password)],
      );
      userId = rows[0]!.id;
    } catch (err) {
      if ((err as { code?: string }).code === PG_UNIQUE_VIOLATION) {
        fail(res, 409, 'An account with this email already exists');
        return;
      }
      throw err;
    }

    const user = await getMeUser(userId);
    if (!user) {
      fail(res, 500, 'Internal server error');
      return;
    }
    ok(res, { token: issueSession(user), user, profileComplete: user.profile_complete }, 201);
  }),
);

// POST /auth/login
router.post(
  '/login',
  authLimiter,
  body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
  body('password').notEmpty().withMessage('Password required'),
  route('AUTH', async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      fail(res, 400, String(errors.array()[0]?.msg));
      return;
    }

    const { email, password } = req.body as { email: string; password: string };

    // The only place password_hash is read: to verify the login.
    const { rows } = await pool.query<{ id: string; password_hash: string | null }>(
      'SELECT id, password_hash FROM users WHERE email = $1',
      [email],
    );
    const row = rows[0];
    if (!row || !row.password_hash || !verifyPassword(password, row.password_hash)) {
      fail(res, 401, 'Invalid email or password');
      return;
    }

    const user = await getMeUser(row.id);
    if (!user) {
      fail(res, 401, 'Invalid email or password');
      return;
    }
    ok(res, { token: issueSession(user), user, profileComplete: user.profile_complete });
  }),
);

// GET /auth/me
router.get(
  '/me',
  authenticateJWT,
  route('AUTH', async (req, res) => {
    const userId = req.user!.userId;
    const user = await getMeUser(userId);
    if (!user) {
      fail(res, 404, 'User not found');
      return;
    }
    void touchLastSeen(userId); // throttled to one write / 5 min; never blocks or fails the response
    ok(res, user);
  }),
);

// POST /auth/logout — stateless JWT; client discards the token
router.post('/logout', (_req: Request, res: Response) => {
  ok(res, { message: 'Logged out' });
});

// ─── GitHub OAuth ────────────────────────────────────────────────────────────

const LOGIN_NONCE_COOKIE = 'dq_oauth_nonce';
const LOGIN_CODE_TTL_SEC = 60;
const loginCodeKey = (code: string): string => `oauth:code:${code}`;

function nonceCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const, // still sent on the top-level GET redirect back from github.com
    secure: (process.env.API_URL ?? '').startsWith('https://'),
    path: '/api/auth/github',
  };
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// POST /auth/github/connect (JWT): link GitHub to the signed-in account. Returns the GitHub authorize URL.
router.post(
  '/github/connect',
  oauthLimiter,
  authenticateJWT,
  route('OAUTH', async (req, res) => {
    let url: string;
    try {
      const state = signOAuthState({ uid: req.user!.userId, purpose: 'connect', nonce: randomBytes(16).toString('hex') });
      url = buildAuthorizeUrl(state);
    } catch (err) {
      if (err instanceof OAuthError) {
        fail(res, 503, 'GitHub sign-in is not configured', err.code);
        return;
      }
      throw err;
    }
    ok(res, { url });
  }),
);

// GET /auth/github/login: "Sign in with GitHub". Browser navigation, answers with a 302 to GitHub.
router.get(
  '/github/login',
  oauthLimiter,
  route('OAUTH', async (_req, res) => {
    const nonce = randomBytes(16).toString('hex');
    let url: string;
    try {
      url = buildAuthorizeUrl(signOAuthState({ purpose: 'login', nonce }));
    } catch (err) {
      const reason = err instanceof OAuthError ? err.code : 'server_error';
      res.redirect(`${clientUrl()}/login?github=error&reason=${encodeURIComponent(reason)}`);
      return;
    }
    // Binds the flow to this browser so a login callback URL can't be replayed in someone else's session.
    res.cookie(LOGIN_NONCE_COOKIE, nonce, { ...nonceCookieOptions(), maxAge: 10 * 60 * 1000 });
    res.redirect(302, url);
  }),
);

// GET /auth/github/callback: GitHub redirects here after the user authorizes (or declines).
router.get(
  '/github/callback',
  route('OAUTH', async (req, res) => {
    const base = clientUrl();
    const state = str(req.query.state) ? verifyOAuthState(str(req.query.state)!) : null;
    const nonceCookie = readCookie(req, LOGIN_NONCE_COOKIE);
    res.clearCookie(LOGIN_NONCE_COOKIE, nonceCookieOptions());

    const errorUrl = (purpose: 'connect' | 'login', reason: string): string =>
      `${base}/${purpose === 'connect' ? 'dashboard' : 'login'}?github=error&reason=${encodeURIComponent(reason)}`;

    if (!state || (state.purpose === 'login' && (!nonceCookie || nonceCookie !== state.nonce))) {
      res.redirect(errorUrl('login', 'invalid_state'));
      return;
    }
    const purpose = state.purpose;

    const ghError = str(req.query.error);
    if (ghError) {
      res.redirect(errorUrl(purpose, ghError === 'access_denied' ? 'access_denied' : 'github_error'));
      return;
    }

    const code = str(req.query.code);
    if (!code) {
      res.redirect(errorUrl(purpose, 'missing_code'));
      return;
    }

    try {
      const { accessToken, scopes } = await exchangeCodeForToken(code);
      const profile = await fetchProfile(accessToken);

      if (purpose === 'connect') {
        await connectAccount(state.uid!, accessToken, profile, scopes);
        res.redirect(`${base}/dashboard?github=connected`);
        return;
      }

      const { userId } = await findOrCreateUserForLogin(profile, accessToken, scopes);
      // The app JWT never travels in a URL: hand the SPA a one-time code it trades via POST /github/exchange.
      const oneTime = randomBytes(32).toString('hex');
      const redis = await getRedis();
      await redis.set(loginCodeKey(oneTime), userId, { EX: LOGIN_CODE_TTL_SEC });
      res.redirect(`${base}/auth/callback?code=${oneTime}`);
    } catch (err) {
      if (err instanceof OAuthError) {
        log.warn('OAUTH', `${purpose} failed: ${err.code}`);
        res.redirect(errorUrl(purpose, err.code));
        return;
      }
      log.error('OAUTH', `${purpose} callback error: ${err instanceof Error ? err.message : String(err)}`);
      res.redirect(errorUrl(purpose, 'server_error'));
    }
  }),
);

// POST /auth/github/exchange { code }: trade the one-time login code for an app JWT.
router.post(
  '/github/exchange',
  authLimiter,
  body('code').isString().matches(/^[a-f0-9]{64}$/).withMessage('Invalid code'),
  route('OAUTH', async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      fail(res, 400, 'Invalid or expired code', 'invalid_code');
      return;
    }

    const { code } = req.body as { code: string };
    const key = loginCodeKey(code);
    const redis = await getRedis();
    // GET + DEL in one MULTI: atomic single use, and works on Redis < 6.2 (no GETDEL).
    const replies = await redis.multi().get(key).del(key).exec();
    const userId = typeof replies[0] === 'string' ? replies[0] : null;
    if (!userId) {
      fail(res, 400, 'Invalid or expired code', 'invalid_code');
      return;
    }

    const user = await getMeUser(userId);
    if (!user) {
      fail(res, 400, 'Invalid or expired code', 'invalid_code');
      return;
    }
    ok(res, { token: issueSession(user), user });
  }),
);

// DELETE /auth/github (JWT): unlink GitHub from the signed-in account.
router.delete(
  '/github',
  authenticateJWT,
  route('OAUTH', async (req, res) => {
    await disconnect(req.user!.userId); // idempotent: nothing linked is not an error
    ok(res, { disconnected: true });
  }),
);

export default router;
