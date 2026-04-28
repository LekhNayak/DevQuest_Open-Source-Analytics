import rateLimit from 'express-rate-limit';

export const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, error: 'Too many requests, please try again later.' },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, error: 'Too many auth requests, please slow down.' },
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
