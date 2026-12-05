# Local setup

[Back to README](../README.md)

## Requirements

| Tool | Version | Notes |
|---|---|---|
| Node.js | 18 or newer | `engines` in `package.json`; the Docker images use Node 18 |
| npm | 9 or newer | npm workspaces |
| PostgreSQL | 13 or newer, with SSL | The pool in `packages/backend/src/db/client.ts` always connects with SSL. Neon works as is. A local server needs `ssl = on` and a certificate. |
| Redis | 6.2 or newer recommended | BullMQ prints a warning on older versions |
| GitHub personal access token | classic or fine-grained, public read access | Server token for repo sync and as a fallback for user syncs |

## Install and run

```bash
git clone https://github.com/LekhNayak/open-source-analytics-platform-devops.git
cd open-source-analytics-platform-devops
npm install
cp .env.example .env
```

In Windows PowerShell, replace the last line with `Copy-Item .env.example .env`. Edit `.env` (see the table below), then:

```bash
npm run migrate --workspace=packages/backend
npm run seed --workspace=packages/backend
npm run dev
```

- `migrate` applies every `.sql` file in `packages/backend/src/db/migrations` that is not yet recorded in the `_migrations` table.
- `seed` looks up six public repositories on GitHub (`facebook/react`, `expressjs/express`, `vercel/next.js`, `vitejs/vite`, `tailwindlabs/tailwindcss`, `the404packet/beetle`), marks them as featured and queues a sync for each. It is optional; any repository a user opens is added to the catalog.
- `dev` starts the API with nodemon on port 3000 and Vite on port 5173. Vite proxies `/api` to the API, so leave `VITE_API_URL` unset in development.

### Workers

With `RUN_INLINE_WORKER=true` (the value in `.env.example`) the API process also runs the three BullMQ workers and registers the scheduled jobs. To run them separately, as production does:

```bash
npm run dev:worker --workspace=packages/backend
```

and set `RUN_INLINE_WORKER=false`. `GET /api/health` reports `worker: "up"` once a worker has written its heartbeat in the last 90 seconds.

## Environment variables

All variables live in the repository root `.env`. The API, worker, migration runner and seed script all load that file.

| Variable | Required | Read by | Purpose |
|---|---|---|---|
| `DATABASE_URL` | yes | `db/client.ts` | PostgreSQL connection string. `sslmode` and `channel_binding` parameters are stripped and SSL is forced. |
| `REDIS_URL` | yes | `lib/redis.ts`, `queues/connection.ts` | Redis for queues, caches, OAuth one-time codes and throttles. `rediss://` enables TLS. Default `redis://localhost:6379`. |
| `JWT_SECRET` | yes | `auth/jwt.ts` | Signs 7-day session tokens and 10-minute OAuth `state` tokens. |
| `TOKEN_ENCRYPTION_KEY` | yes, to connect GitHub | `lib/crypto.ts` | Base64 of exactly 32 bytes. Encrypts stored GitHub tokens with AES-256-GCM. Generate with `openssl rand -base64 32`. |
| `TOKEN_ENCRYPTION_KEY_PREV` | no | `lib/crypto.ts` | Previous key, tried when decrypting, so the key can be rotated. |
| `GITHUB_API_TOKEN` | strongly recommended | `services/githubService.ts` | Server token. Without it GitHub allows 60 requests an hour. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | yes, for GitHub sign-in | `services/githubOAuthService.ts` | OAuth app credentials. Without them, GitHub buttons return `oauth_not_configured`. |
| `GITHUB_WEBHOOK_SECRET` | yes, for webhooks | `routes/webhooks.ts` | Verifies `X-Hub-Signature-256`. If unset, every delivery is rejected. |
| `GROQ_API_KEY` | yes, for hints | `lib/groq.ts` | Groq API key for hint generation. |
| `GROQ_API_KEY_2`, `GROQ_API_KEY_3`, … | no | `lib/groq.ts` | Fallback Groq keys, used in number order. A key that answers 429 (tokens or requests used up) is skipped for as long as Groq's `retry-after` says, a rejected key (401/403) for an hour; the skip is shared through Redis. When every key is skipped, hint requests return `503` with a retry time. |
| `GROQ_MODEL` | no | `services/hintService.ts` | Groq chat model for hints. Default `llama-3.1-8b-instant`. `gpt-oss` models get low reasoning effort, hidden reasoning and a 1024-token limit so answers are not cut off. |
| `API_URL` | yes, for GitHub sign-in | `services/githubOAuthService.ts`, `routes/auth.ts` | Public base URL of the API. The OAuth callback is `${API_URL}/api/auth/github/callback`; an `https://` value also marks the nonce cookie `Secure`. Defaults to `http://localhost:${PORT}`. Use `http://localhost:3000` in development. |
| `CLIENT_URL` | yes | `index.ts`, `routes/auth.ts` | Frontend origin. Added to the CORS allow list and used for redirects after sign-in. Default `http://localhost:5173`. |
| `PORT` | no | `index.ts` | API port, default 3000. |
| `NODE_ENV` | no | `index.ts` | Only logged. |
| `COLLEGE_NAME` | no | `services/groupService.ts`, `routes/meta.ts` | Display name of the top-level `college` group. Applied on every API start. |
| `RUN_INLINE_WORKER` | no | `index.ts` | `true` runs workers inside the API. Use `false` in production. Ignored in drain mode. |
| `QUEUE_MODE` | no | `serverless/mode.ts` | `drain`: no workers; the API processes the queues in bounded drains (Vercel). `worker`: long-lived workers. Default `drain` when `VERCEL=1`, else `worker`. See [Deployment](deployment.md#how-jobs-run-without-a-worker). |
| `CRON_SECRET` | yes, on Vercel | `routes/cron.ts` | Bearer token Vercel's cron sends to `GET /api/cron/drain`. Without it the route always answers `401`. |
| `DRAIN_BUDGET_MS` | no | `serverless/drain.ts` | How long a drain keeps starting jobs. Default 200000 (the function limit is 300 s). |
| `DRAIN_TICK_SECONDS` | no | `serverless/trigger.ts` | Minimum gap between request-triggered drains. Default 600. |
| `SCORING_MIN_REPO_STARS` | no | `config/scoring.ts` | PRs to repos with fewer stars earn nothing. Default 10. |
| `BACKFILL_DAYS` | no | `config/scoring.ts` | How far back the first sync looks. Default 365. |
| `MAX_BACKFILL_PAGES_PER_RUN` | no | `services/issueService.ts` | Pages of 100 open issues the full pass reads per repo sync; the next sync continues from a saved cursor. Default 5. |
| `ISSUE_FULL_PASS_HOURS` | no | `services/issueService.ts` | Hours between full open-issue passes. Each finished pass closes issues GitHub no longer lists as open. Default 24. |
| `MAX_CHURN_LOOKUPS_PER_RUN` | no | `services/issueService.ts` | GitHub commit-history lookups per repo sync for difficulty scoring. `0` disables. Default 25. |
| `VITE_API_URL` | no | `packages/frontend/src/api/client.ts` | Build-time API base for the frontend. Default `/api`. |

`.env.example` also lists `SONARQUBE_URL` and `SONARQUBE_TOKEN`. No code reads them.

## GitHub OAuth app

Students prove their GitHub identity through OAuth; nothing is credited until they connect.

1. On GitHub, open **Settings > Developer settings > OAuth Apps > New OAuth App**.
2. Set **Homepage URL** to `http://localhost:5173` and **Authorization callback URL** to `http://localhost:3000/api/auth/github/callback`.
3. Copy the client ID and a new client secret into `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.
4. Make sure `API_URL=http://localhost:3000` and `TOKEN_ENCRYPTION_KEY` are set, then restart `npm run dev`.

The app asks only for the `read:user` scope.

## GitHub webhooks (optional)

Webhooks make points appear faster; without them, scheduled syncs still pick up every merge. For a repository in the catalog, add a webhook with:

- **Payload URL**: `${API_URL}/api/webhooks` (it must be reachable from the internet, for example through a tunnel in development)
- **Content type**: `application/json`
- **Secret**: the value of `GITHUB_WEBHOOK_SECRET`
- **Events**: Pushes, Issues and Pull requests

What each event does is described in [architecture.md](architecture.md#webhooks).

## Lint

```bash
npm run lint
```

Runs ESLint and `tsc --noEmit` in both packages. This is the only check in CI; there are no automated tests.
