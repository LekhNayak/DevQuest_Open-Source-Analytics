import passport from 'passport';
import { Strategy as GitHubStrategy, Profile } from 'passport-github2';
import { VerifyCallback } from 'passport-oauth2';
import { pool } from '../db/client';

export function configurePassport(): void {
  passport.use(
    new GitHubStrategy(
      {
        clientID: process.env.GITHUB_CLIENT_ID!,
        clientSecret: process.env.GITHUB_CLIENT_SECRET!,
        callbackURL: `${process.env.API_URL ?? `http://54.204.223.65:${process.env.PORT ?? 3000}`}/api/auth/github/callback`,
      },
      async (_accessToken: string, _refreshToken: string, profile: Profile, done: VerifyCallback) => {
        try {
          const { rows } = await pool.query(
            `INSERT INTO users (github_id, github_username, github_avatar_url)
             VALUES ($1, $2, $3)
             ON CONFLICT (github_id) DO UPDATE SET
               github_username   = EXCLUDED.github_username,
               github_avatar_url = EXCLUDED.github_avatar_url,
               updated_at        = NOW()
             RETURNING *`,
            [
              profile.id,
              profile.username,
              profile.photos?.[0]?.value ?? null,
            ],
          );
          done(null, rows[0]);
        } catch (err) {
          done(err as Error);
        }
      },
    ),
  );
}
