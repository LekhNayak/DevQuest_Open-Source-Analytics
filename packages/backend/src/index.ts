import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import passport from 'passport';

import { log } from './lib/logger';
import { pool } from './db/client';
import { getRedis } from './lib/redis';
import { configurePassport } from './auth/passport';
import { generalLimiter, authLimiter } from './middleware/rateLimiter';
import authRouter        from './routes/auth';
import onboardingRouter  from './routes/onboarding';
import reposRouter       from './routes/repos';
import issuesRouter      from './routes/issues';
import hintsRouter       from './routes/hints';
import leaderboardRouter from './routes/leaderboard';
import webhooksRouter    from './routes/webhooks';

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT ?? 3000;
const allowedOrigins = [
  process.env.CLIENT_URL,
  "https://devquest.lekh.online",
  "https://devquest.vercel.app",
].filter((origin): origin is string => Boolean(origin));

// Security
app.use(helmet());
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);
app.use(morgan((tokens, req, res) => {
  log.http(
    tokens.method(req, res) ?? '-',
    tokens.url(req, res) ?? '-',
    parseInt(tokens.status(req, res) ?? '0', 10),
    tokens['response-time'](req, res) ?? '0',
  );
  return null;
}));
app.use(express.json());

// Passport (no sessions — JWT only)
configurePassport();
app.use(passport.initialize());

// Rate limiting
app.use('/api', generalLimiter);
app.use('/api/auth', authLimiter);

// Routes
app.use('/api/auth',        authRouter);
app.use('/api/onboarding',  onboardingRouter);
app.use('/api/repos',       reposRouter);
app.use('/api/issues',      issuesRouter);
app.use('/api/hints',       hintsRouter);
app.use('/api/leaderboard', leaderboardRouter);
app.use('/api/webhooks',   webhooksRouter);

// Health check — verifies DB and Redis connectivity
app.get('/api/health', async (_req, res) => {
  const checks = { db: false, redis: false };

  try {
    await pool.query('SELECT 1');
    checks.db = true;
  } catch { /* remain false */ }

  try {
    const redis = await getRedis();
    await redis.ping();
    checks.redis = true;
  } catch { /* remain false */ }

  const ok = checks.db && checks.redis;
  res.status(ok ? 200 : 503).json({
    success: ok,
    data: {
      status: ok ? 'ok' : 'degraded',
      db: checks.db ? 'connected' : 'unreachable',
      redis: checks.redis ? 'connected' : 'unreachable',
      college: process.env.COLLEGE_NAME,
    },
    error: ok ? null : 'One or more services are unavailable',
  });
});

app.listen(PORT, () => {
  log.server(`Listening on http://localhost:${PORT}`);
  log.server(`Environment: ${process.env.NODE_ENV ?? 'development'}`);
  log.redis(`Connecting to ${process.env.REDIS_URL ?? 'redis://localhost:6379'}`);
  log.db(`Connected to Neon PostgreSQL`);
});
