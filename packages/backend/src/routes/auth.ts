import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { scryptSync, randomBytes, timingSafeEqual } from 'crypto';
import { pool } from '../db/client';
import { authenticateJWT } from '../auth/middleware';
import { signJwt, buildPayload } from '../auth/jwt';
import { log } from '../lib/logger';
import { DbUser } from '../types/db';

const router = Router();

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

function sanitize(user: DbUser) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { password_hash, ...safe } = user;
  return safe;
}

// POST /auth/register
router.post(
  '/register',
  body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
  body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, data: null, error: errors.array()[0]?.msg });
      return;
    }

    const { email, password } = req.body as { email: string; password: string };

    try {
      const { rows: existing } = await pool.query(
        'SELECT id FROM users WHERE email = $1',
        [email],
      );
      if (existing.length > 0) {
        res.status(409).json({ success: false, data: null, error: 'An account with this email already exists' });
        return;
      }

      const password_hash = hashPassword(password);
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, profile_complete)
         VALUES ($1, $2, FALSE)
         RETURNING *`,
        [email, password_hash],
      );

      const user = rows[0] as DbUser;
      const token = signJwt(buildPayload(user));
      res.status(201).json({
        success: true,
        data: { token, user: sanitize(user), profileComplete: false },
        error: null,
      });
    } catch (err) {
      log.error('AUTH', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, data: null, error: 'Internal server error' });
    }
  },
);

// POST /auth/login
router.post(
  '/login',
  body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
  body('password').notEmpty().withMessage('Password required'),
  async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, data: null, error: errors.array()[0]?.msg });
      return;
    }

    const { email, password } = req.body as { email: string; password: string };

    try {
      const { rows } = await pool.query(
        'SELECT * FROM users WHERE email = $1',
        [email],
      );

      const user = rows[0] as DbUser | undefined;
      if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
        res.status(401).json({ success: false, data: null, error: 'Invalid email or password' });
        return;
      }

      const token = signJwt(buildPayload(user));
      res.json({
        success: true,
        data: { token, user: sanitize(user), profileComplete: user.profile_complete },
        error: null,
      });
    } catch (err) {
      log.error('AUTH', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, data: null, error: 'Internal server error' });
    }
  },
);

// GET /auth/me
router.get('/me', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, github_username, github_avatar_url, email,
              full_name, uid, branch, year, profile_complete, created_at
       FROM users WHERE id = $1`,
      [req.user!.userId],
    );

    if (!rows[0]) {
      res.status(404).json({ success: false, data: null, error: 'User not found' });
      return;
    }

    res.json({ success: true, data: rows[0], error: null });
  } catch (err) {
    log.error('AUTH', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

// POST /auth/logout — stateless JWT; client discards the token
router.post('/logout', (_req: Request, res: Response) => {
  res.json({ success: true, data: { message: 'Logged out' }, error: null });
});

export default router;
