# Troubleshooting

[Back to README](../README.md)

| Symptom | Cause and fix |
|---|---|
| `The server does not support SSL connections` on migrate or start | The database client always requests SSL. Use a Neon database, or enable SSL on your local Postgres (`ssl = on` with a certificate). |
| `It is highly recommended to use a minimum Redis version of 6.2.0` | Printed by BullMQ for older Redis. Upgrade Redis, for example with `docker run -p 6379:6379 redis:7-alpine`. |
| GitHub sign-in sends you to `/login?github=error&reason=oauth_not_configured` | `GITHUB_CLIENT_ID` or `GITHUB_CLIENT_SECRET` is missing. |
| GitHub redirects to `http://localhost/api/auth/github/callback` and fails | `API_URL` is still `http://localhost` from `.env.example`. Set it to `http://localhost:3000` and use that callback in the OAuth app. |
| `reason=invalid_state` after authorizing | The OAuth `state` expired (10 minutes) or the nonce cookie was lost, for example because the flow started on a different host than the callback. Start again from the same origin. |
| Connecting GitHub fails with a `TOKEN_ENCRYPTION_KEY` error | The key is missing or is not base64 of exactly 32 bytes. Generate one with `openssl rand -base64 32`. |
| `/api/health` shows `worker: "stale"` | No worker is running. Set `RUN_INLINE_WORKER=true` in development or start `npm run dev:worker --workspace=packages/backend`. |
| `/api/health` shows `status: degraded` with `repoSync.failing` | The listed repos' issue sync is failing. Each entry's `error` says why, most often an invalid or expired `GITHUB_API_TOKEN` (HTTP 401) or GitHub rate limiting. Fix the token and restart. The next sync clears the error. |
| Repos show no issues after seeding | Issue sync runs in the worker. Check that a worker is running and that `GITHUB_API_TOKEN` is set; unauthenticated GitHub requests are limited to 60 an hour. |
| A merged PR has no points yet | GitHub's search index can lag. Press **Sync now** (once every 2 minutes) or wait for the scheduled sync. Also check the PR's status on your profile: it may be `excluded` or `capped` ([scoring rules](scoring.md)). |
| A student is missing from the leaderboard | Only users with GitHub connected and at least one counted PR are ranked. Tick **Show members with 0 points** to see the rest. |
| Hints return an error | `GROQ_API_KEY` is missing or invalid, or the user hit 30 hint requests in an hour. |
| Webhook deliveries return `401 Invalid signature` or `500` | The secret in GitHub does not match `GITHUB_WEBHOOK_SECRET`, or the variable is unset. |
