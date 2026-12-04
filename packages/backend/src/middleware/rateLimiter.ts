import rateLimit from 'express-rate-limit';

export const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, error: 'Too many requests, please try again later.' },
});

// Applied per route inside routes/auth.ts (POST /login, /register, /github/exchange) rather than
// mounted on the whole /api/auth prefix, so GET /me and the OAuth redirects are not throttled by it.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, error: 'Too many auth requests, please slow down.' },
});

// Endpoints that kick off or complete a GitHub OAuth round trip (each one calls out to github.com).
export const oauthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, error: 'Too many GitHub sign-in attempts, please slow down.' },
});

export const hintLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    // req.user is populated by authenticateJWT which runs before this middleware
    const user = req.user as { userId?: string } | undefined;
    return user?.userId ?? req.ip ?? 'unknown';
  },
  message: { success: false, data: null, error: 'Hint rate limit exceeded. Try again in an hour.' },
});
