import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import passport from 'passport';

import { configurePassport } from './auth/passport';
import authRouter        from './routes/auth';
import onboardingRouter  from './routes/onboarding';
import reposRouter       from './routes/repos';
import issuesRouter      from './routes/issues';
import hintsRouter       from './routes/hints';

const app = express();
const PORT = process.env.PORT ?? 3000;

// Middleware
app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_URL }));
app.use(morgan('dev'));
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

app.get('/api/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok', college: process.env.COLLEGE_NAME } });
});

app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
});
