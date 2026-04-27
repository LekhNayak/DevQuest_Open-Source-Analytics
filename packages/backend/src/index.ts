import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import passport from 'passport';

import { log } from './lib/logger';
import { configurePassport } from './auth/passport';
import authRouter        from './routes/auth';
import onboardingRouter  from './routes/onboarding';
import reposRouter       from './routes/repos';
import issuesRouter      from './routes/issues';
import hintsRouter       from './routes/hints';
import leaderboardRouter from './routes/leaderboard';
import webhooksRouter    from './routes/webhooks';

const app = express();
const PORT = process.env.PORT ?? 3000;

// Middleware
app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_URL }));
morgan.token('colored-status', (_req, res) => {
  const s = res.statusCode;
  const c = s >= 500 ? '\x1b[31m' : s >= 400 ? '\x1b[33m' : s >= 300 ? '\x1b[36m' : '\x1b[32m';
  return `${c}${s}\x1b[0m`;
});
morgan.token('colored-method', (req) => {
  const m = req.method ?? '';
  const c = m === 'GET' ? '\x1b[34m' : m === 'POST' ? '\x1b[32m' : m === 'DELETE' ? '\x1b[31m' : '\x1b[33m';
  return `${c}${m.padEnd(6)}\x1b[0m`;
});
morgan.token('short-time', () => new Date().toTimeString().slice(0, 8));
app.use(morgan('\x1b[2m:short-time\x1b[0m \x1b[34m[HTTP]\x1b[0m :colored-method :url :colored-status \x1b[2m:response-time ms\x1b[0m'));
app.use(express.json());

// Passport (no sessions — JWT only)
configurePassport();
app.use(passport.initialize());

// Routes
app.use('/api/auth',        authRouter);
app.use('/api/onboarding',  onboardingRouter);
app.use('/api/repos',       reposRouter);
app.use('/api/issues',      issuesRouter);
app.use('/api/hints',       hintsRouter);
app.use('/api/leaderboard', leaderboardRouter);
app.use('/api/webhooks',   webhooksRouter);

app.get('/api/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok', college: process.env.COLLEGE_NAME } });
});

app.listen(PORT, () => {
  log.server(`Listening on http://localhost:${PORT}`);
  log.server(`Environment: ${process.env.NODE_ENV ?? 'development'}`);
  log.redis(`Connecting to ${process.env.REDIS_URL ?? 'redis://localhost:6379'}`);
  log.db(`Connected to Neon PostgreSQL`);
});
